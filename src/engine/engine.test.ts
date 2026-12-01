import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FIXTURE_JOBS,
  DEFAULT_SERVICE_REQUIREMENTS,
  createPresetResources,
} from './fixtures';
import { compareScenarioAlternatives, solveOptimizedAlternative } from './solver';
import { verifyScheduleAndDispatch } from './checker';
import { exportJobsToCsv, parseAndValidateJobsCsv } from './csv';
import { estimateJobDuration, getTrainedDurationModel } from './ml';

test('Scenario A nominal reference timetable equals 62 kWh, 14 kW peak, 620 BDT, and passes checker', () => {
  const resources = createPresetResources('A');
  const result = compareScenarioAlternatives({
    scenarioName: 'Scenario A Normal',
    presetKey: 'A',
    jobs: DEFAULT_FIXTURE_JOBS,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
    durationMode: 'nominal',
  });

  const ref = result.candidates.reference;
  assert.equal(ref.status, 'optimal');
  assert.equal(ref.metrics.scheduleFeasibilityPass, true);
  assert.equal(ref.metrics.completedOperationsCount, 8);
  assert.equal(ref.metrics.completedFinalLotsCount, 2);
  assert.equal(ref.metrics.gridEnergyKwh, 62);
  assert.equal(ref.metrics.peakGridDemandKw, 14);
  assert.equal(ref.metrics.modeledOperatingCostBdt, 620);
  assert.equal(ref.metrics.unservedElectricityKwh, 0);
  assert.equal(ref.metrics.deadlineViolationsCount, 0);
});

test('Scenario B shows unserved load in reference timetable while optimized plans have 0 unserved load and satisfy min service', () => {
  const resources = createPresetResources('B');
  const result = compareScenarioAlternatives({
    scenarioName: 'Scenario B Restricted',
    presetKey: 'B',
    jobs: DEFAULT_FIXTURE_JOBS,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
    durationMode: 'nominal',
  });

  const ref = result.candidates.reference;
  assert.ok(ref.metrics.unservedElectricityKwh > 0, 'Reference timetable must show unserved kWh deficit');
  assert.equal(ref.metrics.scheduleFeasibilityPass, false);

  for (const key of ['cost', 'deadline', 'production'] as const) {
    const cand = result.candidates[key];
    assert.equal(cand.status, 'optimal', `${key} should find optimal plan`);
    assert.equal(cand.metrics.scheduleFeasibilityPass, true, `${key} must pass independent checker`);
    assert.equal(cand.metrics.unservedElectricityKwh, 0);
    assert.ok(cand.metrics.completedOperationsCount >= 4, `${key} must not return zero-work success`);
    assert.equal(cand.jobOutcomes.find((j) => j.jobId === 'J1')?.admitted, true);
    assert.equal(cand.jobOutcomes.find((j) => j.jobId === 'J2')?.admitted, true);
  }
});

test('Scenario C (solar + generator, battery off) passes all checks within 25s budget and zero battery flows', () => {
  const resources = createPresetResources('C', { batteryEnabled: false });
  const result = compareScenarioAlternatives({
    scenarioName: 'Scenario C Alternatives',
    presetKey: 'C',
    jobs: DEFAULT_FIXTURE_JOBS,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
    durationMode: 'nominal',
  });

  assert.ok(result.totalSolveTimeMs < 25000, `Solve time ${result.totalSolveTimeMs}ms exceeded 25s budget`);

  for (const key of ['baseline', 'cost', 'deadline', 'production'] as const) {
    const cand = result.candidates[key];
    assert.equal(cand.metrics.scheduleFeasibilityPass, true, `${key} must pass checker`);
    assert.equal(cand.metrics.batteryChargedKwh, 0);
    assert.equal(cand.metrics.batteryDischargedKwh, 0);
    assert.ok(cand.metrics.generatorFuelLiters <= 20);
  }
});

test('Scenario C with Battery enabled enforces SoC bounds [0.5, 4.0], terminal >= 2.0, and efficiency', () => {
  const resources = createPresetResources('C', { batteryEnabled: true });
  const result = compareScenarioAlternatives({
    scenarioName: 'Scenario C Battery',
    presetKey: 'C',
    jobs: DEFAULT_FIXTURE_JOBS,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
    durationMode: 'nominal',
  });

  for (const key of ['cost', 'deadline', 'production'] as const) {
    const cand = result.candidates[key];
    assert.equal(cand.metrics.scheduleFeasibilityPass, true, `${key} with battery must pass independent checker`);
    const lastSlot = cand.slots[cand.slots.length - 1];
    assert.ok(lastSlot.batterySocEndKwh >= 2.0 - 1e-3, 'Terminal battery SoC must be >= 2.0 kWh');
    for (const s of cand.slots) {
      assert.equal(s.batteryChargeKw > 1e-6 && s.batteryDischargeKw > 1e-6, false);
    }
  }
});

test('FR-04: 25% capacity reduction alters kW caps without silently creating a kWh quota', () => {
  const res = createPresetResources('A', { gridCapMultiplier: 0.75 });
  assert.equal(res.gridCapacityKw[0], 12);
  assert.equal(res.gridBudgetKwh, null);
});

test('FR-10 & FR-11: Independent checker rejects machine overlap, interrupted non-interruptible job, and precedence violation', () => {
  const resources = createPresetResources('A');
  const durMap = Object.fromEntries(DEFAULT_FIXTURE_JOBS.map((j) => [j.id, Math.ceil(j.nominalHours * 2)]));
  const baseResult = compareScenarioAlternatives({
    scenarioName: 'Valid Base',
    presetKey: 'A',
    jobs: DEFAULT_FIXTURE_JOBS,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
    durationMode: 'nominal',
  });
  const validSlots = baseResult.candidates.reference.slots;

  // 1. Machine overlap: J1 and J2 both on M1 at slots [0,1]
  const overlapMap: Record<string, number[]> = {
    J1: [0, 1],
    J2: [0, 1],
    J3: [2, 3, 4, 5],
    J4: [6, 7, 8, 9],
    J5: [6, 7],
    J6: [10, 11],
    J7: [8, 9],
    J8: [12, 13],
  };
  const overlapCheck = verifyScheduleAndDispatch({
    jobs: DEFAULT_FIXTURE_JOBS,
    jobSlotMap: overlapMap,
    durationSlotsByJob: durMap,
    slots: validSlots,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
  });
  assert.equal(overlapCheck.pass, false);

  // 2. Non-interruptible J1 split across [0, 2]
  const splitMap: Record<string, number[]> = {
    ...overlapMap,
    J1: [0, 2],
    J2: [3, 4],
    J3: [3, 4, 5, 6],
  };
  const splitCheck = verifyScheduleAndDispatch({
    jobs: DEFAULT_FIXTURE_JOBS,
    jobSlotMap: splitMap,
    durationSlotsByJob: durMap,
    slots: validSlots,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
  });
  assert.equal(splitCheck.pass, false);

  // 3. Precedence violation: J3 starts at slot 1 while J1 runs [0,1]
  const precMap: Record<string, number[]> = {
    ...overlapMap,
    J1: [0, 1],
    J2: [2, 3],
    J3: [1, 2, 3, 4],
  };
  const precCheck = verifyScheduleAndDispatch({
    jobs: DEFAULT_FIXTURE_JOBS,
    jobSlotMap: precMap,
    durationSlotsByJob: durMap,
    slots: validSlots,
    resources,
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
  });
  assert.equal(precCheck.pass, false);
});

test('FR-12: Solver distinguishes infeasible, unknown (timeout), and invalid states', () => {
  const resources = createPresetResources('B', { gridBudgetKwh: 5 });
  const durMap = Object.fromEntries(DEFAULT_FIXTURE_JOBS.map((j) => [j.id, Math.ceil(j.nominalHours * 2)]));

  const infeasiblePlan = solveOptimizedAlternative({
    key: 'cost',
    jobs: DEFAULT_FIXTURE_JOBS,
    resources,
    serviceReq: { mandatoryJobIds: ['J1', 'J2'], minCompletedJobs: 6 },
    durationSlotsByJob: durMap,
  });
  assert.equal(infeasiblePlan.status, 'infeasible');

  const unknownPlan = solveOptimizedAlternative({
    key: 'cost',
    jobs: DEFAULT_FIXTURE_JOBS,
    resources: createPresetResources('C'),
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
    durationSlotsByJob: durMap,
    timeoutMs: 0,
  });
  assert.equal(unknownPlan.status, 'unknown');

  const cyclicJobs = DEFAULT_FIXTURE_JOBS.map((j) =>
    j.id === 'J1' ? { ...j, predecessorId: 'J7' } : j
  );
  const invalidPlan = solveOptimizedAlternative({
    key: 'cost',
    jobs: cyclicJobs,
    resources: createPresetResources('A'),
    serviceReq: DEFAULT_SERVICE_REQUIREMENTS,
    durationSlotsByJob: durMap,
  });
  assert.equal(invalidPlan.status, 'invalid');
});

test('FR-03: CSV validator accepts exported fixture and rejects duplicates, bad machine, negative hours, and cycles', () => {
  const validCsv = exportJobsToCsv(DEFAULT_FIXTURE_JOBS);
  const parsed = parseAndValidateJobsCsv(validCsv);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.jobs.length, 8);

  const badCsv = [
    'id,name,processType,machine,powerKw,nominalHours,predecessorId,dueTime,priority,interruptible',
    'J1,Cut A,cutting,M1,5,1,J2,10:00,3,false',
    'J1,Cut Dup,cutting,M9,-2,0,J1,10:00,3,false',
  ].join('\n');
  const badParsed = parseAndValidateJobsCsv(badCsv);
  assert.equal(badParsed.valid, false);
  assert.ok(badParsed.errors.length >= 4);
});

test('FR-07 & FR-08: Random Forest model evaluates 1600 shift-disjoint records + stress set and triggers out-of-range fallback', () => {
  const model = getTrainedDurationModel();
  assert.equal(model.evaluation.totalRecords, 1600);
  assert.equal(model.evaluation.splitCounts.trainRecords, 960);
  assert.equal(model.evaluation.splitCounts.valRecords, 320);
  assert.equal(model.evaluation.splitCounts.testRecords, 320);
  assert.equal(model.evaluation.splitCounts.stressRecords, 160);
  assert.ok(model.evaluation.validationResidualBuffer90Min >= 0);
  assert.ok(model.evaluation.rfMetrics.testMaeMin < model.evaluation.medianBaselineMetrics.testMaeMin);

  const outOfRangeJob = { ...DEFAULT_FIXTURE_JOBS[0], complexityFactor: 1.9, manualOverrideHours: 1.5 };
  const est = estimateJobDuration(outOfRangeJob, 'ai_buffered');
  assert.equal(est.outOfRangeWarning, true);
  assert.ok(est.fallbackReason !== null);
  assert.equal(est.appliedMinutes, 90);
  assert.equal(est.appliedSlots, 3);
});
