import type {
  JobSpec,
  ResourceConfig,
  ServiceRequirements,
  SlotDispatch,
  VerificationCheckItem,
  VerificationReport,
} from '../types/powerflex';
import { SLOT_COUNT, SLOT_DURATION_HOURS } from './fixtures';

const EPS = 1e-5;

/**
 * Independent constraint verification checker (FR-10, FR-11).
 * Validates machine exclusivity, complete-job processing, precedence, contiguity,
 * interval power balance, cumulative energy/fuel budgets, battery bounds & efficiency,
 * and minimum-service constraints without relying on solver metadata.
 */
export function verifyScheduleAndDispatch(params: {
  jobs: JobSpec[];
  jobSlotMap: Record<string, number[]>;
  durationSlotsByJob: Record<string, number>;
  slots: SlotDispatch[];
  resources: ResourceConfig;
  serviceReq: ServiceRequirements;
  checkMinimumService?: boolean;
}): VerificationReport {
  const {
    jobs,
    jobSlotMap,
    durationSlotsByJob,
    slots,
    resources,
    serviceReq,
    checkMinimumService = true,
  } = params;

  const checks: VerificationCheckItem[] = [];
  const violations: string[] = [];

  const jobMap = new Map<string, JobSpec>(jobs.map((j) => [j.id, j]));

  // 1. Complete-job processing & valid slot range
  let completeOk = true;
  const completeDetails: string[] = [];
  const admittedJobs = new Set<string>();

  for (const job of jobs) {
    const assigned = jobSlotMap[job.id] ?? [];
    const reqSlots = durationSlotsByJob[job.id] ?? Math.ceil(job.nominalHours * 2);
    const uniqueSlots = new Set(assigned);
    if (uniqueSlots.size !== assigned.length) {
      completeOk = false;
      completeDetails.push(`${job.id} has duplicate slots`);
    }
    for (const s of assigned) {
      if (!Number.isInteger(s) || s < 0 || s >= SLOT_COUNT) {
        completeOk = false;
        completeDetails.push(`${job.id} has out-of-range slot ${s}`);
      }
    }
    if (assigned.length === reqSlots && reqSlots > 0) {
      admittedJobs.add(job.id);
    } else if (assigned.length !== 0) {
      completeOk = false;
      completeDetails.push(`${job.id} has partial slots (${assigned.length}/${reqSlots})`);
    }
  }
  if (!completeOk) violations.push(...completeDetails);
  checks.push({
    name: 'Complete-Job Processing',
    passed: completeOk,
    detail: completeOk
      ? `${admittedJobs.size}/${jobs.length} admitted jobs occupy full required slot counts`
      : completeDetails.join('; '),
  });

  // 2. Machine exclusivity
  let machineOk = true;
  const machineViolations: string[] = [];
  for (let t = 0; t < SLOT_COUNT; t++) {
    const usedMachines = new Map<string, string>();
    for (const job of jobs) {
      const assigned = jobSlotMap[job.id] ?? [];
      if (assigned.includes(t)) {
        const prev = usedMachines.get(job.machine);
        if (prev) {
          machineOk = false;
          machineViolations.push(`Slot ${t}: ${job.machine} double-booked (${prev} & ${job.id})`);
        } else {
          usedMachines.set(job.machine, job.id);
        }
      }
    }
  }
  if (!machineOk) violations.push(...machineViolations);
  checks.push({
    name: 'Machine Exclusivity',
    passed: machineOk,
    detail: machineOk ? 'At most one job per machine group in all 16 slots' : machineViolations.join('; '),
  });

  // 3. Precedence constraints
  let precedenceOk = true;
  const precViolations: string[] = [];
  for (const job of jobs) {
    if (!job.predecessorId) continue;
    if (!admittedJobs.has(job.id)) continue;
    const pred = jobMap.get(job.predecessorId);
    if (!pred || !admittedJobs.has(pred.id)) {
      precedenceOk = false;
      precViolations.push(`${job.id} runs without completed predecessor ${job.predecessorId}`);
      continue;
    }
    const predEnd = Math.max(...(jobSlotMap[pred.id] ?? []));
    const jobStart = Math.min(...(jobSlotMap[job.id] ?? []));
    if (jobStart <= predEnd) {
      precedenceOk = false;
      precViolations.push(`${job.id} starts at slot ${jobStart} before ${pred.id} finishes at slot ${predEnd}`);
    }
  }
  if (!precedenceOk) violations.push(...precViolations);
  checks.push({
    name: 'Dependency Precedence',
    passed: precedenceOk,
    detail: precedenceOk ? 'All downstream jobs start strictly after predecessor completion' : precViolations.join('; '),
  });

  // 4. Contiguity for non-interruptible jobs
  let contiguityOk = true;
  const contigViolations: string[] = [];
  for (const job of jobs) {
    if (!job.interruptible && admittedJobs.has(job.id)) {
      const sorted = [...(jobSlotMap[job.id] ?? [])].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] !== sorted[i - 1] + 1) {
          contiguityOk = false;
          contigViolations.push(`Non-interruptible ${job.id} split between slots ${sorted[i - 1]} and ${sorted[i]}`);
        }
      }
    }
  }
  if (!contiguityOk) violations.push(...contigViolations);
  checks.push({
    name: 'Non-Interruptible Contiguity',
    passed: contiguityOk,
    detail: contiguityOk ? 'All non-interruptible jobs occupy contiguous slots' : contigViolations.join('; '),
  });

  // 5. Interval power balance & source limits
  let powerOk = slots.length === SLOT_COUNT;
  const powerViolations: string[] = [];
  if (slots.length !== SLOT_COUNT) {
    powerViolations.push(`Expected ${SLOT_COUNT} slots, got ${slots.length}`);
  }

  let totalGridKwh = 0;
  let totalFuelL = 0;

  for (let t = 0; t < Math.min(slots.length, SLOT_COUNT); t++) {
    const slot = slots[t];
    // Recompute running job demand independently
    let trueDemand = 0;
    for (const job of jobs) {
      if ((jobSlotMap[job.id] ?? []).includes(t)) {
        trueDemand += job.powerKw;
      }
    }
    if (Math.abs(trueDemand - slot.demandKw) > EPS) {
      powerOk = false;
      powerViolations.push(`Slot ${t}: demand mismatch (${slot.demandKw} vs ${trueDemand})`);
    }
    if (slot.unservedKw > EPS) {
      powerOk = false;
      powerViolations.push(`Slot ${t}: unserved scheduled load ${slot.unservedKw.toFixed(2)} kW`);
    }
    const lhs = slot.gridKw + slot.generatorKw + slot.solarUsedKw + slot.batteryDischargeKw;
    const rhs = trueDemand + slot.batteryChargeKw;
    if (Math.abs(lhs - rhs) > EPS) {
      powerOk = false;
      powerViolations.push(`Slot ${t}: power imbalance (${lhs.toFixed(3)} kW != ${rhs.toFixed(3)} kW)`);
    }

    const gCap = resources.gridCapacityKw[t] ?? 0;
    if (slot.gridKw < -EPS || slot.gridKw > gCap + EPS) {
      powerOk = false;
      powerViolations.push(`Slot ${t}: grid ${slot.gridKw} kW outside [0, ${gCap}]`);
    }

    const sCap = resources.solarEnabled ? (resources.solarProfileKw[t] ?? 0) : 0;
    if (slot.solarUsedKw < -EPS || slot.solarUsedKw > sCap + EPS) {
      powerOk = false;
      powerViolations.push(`Slot ${t}: solar ${slot.solarUsedKw} kW outside [0, ${sCap}]`);
    }

    const genCap = resources.generatorEnabled ? resources.generatorCapacityKw : 0;
    if (slot.generatorKw < -EPS || slot.generatorKw > genCap + EPS) {
      powerOk = false;
      powerViolations.push(`Slot ${t}: generator ${slot.generatorKw} kW outside [0, ${genCap}]`);
    }

    totalGridKwh += slot.gridKw * SLOT_DURATION_HOURS;
    if (slot.generatorKw > 1e-9) {
      totalFuelL +=
        resources.generatorIdleLPerHour * SLOT_DURATION_HOURS +
        resources.generatorLoadLPerKwh * (slot.generatorKw * SLOT_DURATION_HOURS);
    }
  }
  if (!powerOk) violations.push(...powerViolations);
  checks.push({
    name: 'Interval Power Balance & Caps',
    passed: powerOk,
    detail: powerOk ? 'Supply matches demand with zero unserved load across all 16 slots' : powerViolations.slice(0, 3).join('; '),
  });

  // 6. Cumulative energy & fuel budgets
  let budgetOk = true;
  const budgetViolations: string[] = [];
  if (resources.gridBudgetKwh !== null && resources.gridBudgetKwh !== undefined) {
    if (totalGridKwh > resources.gridBudgetKwh + EPS) {
      budgetOk = false;
      budgetViolations.push(`Grid energy ${totalGridKwh.toFixed(2)} kWh exceeds budget ${resources.gridBudgetKwh} kWh`);
    }
  }
  if (resources.generatorEnabled && totalFuelL > resources.generatorTankBudgetL + EPS) {
    budgetOk = false;
    budgetViolations.push(`Generator fuel ${totalFuelL.toFixed(2)} L exceeds tank budget ${resources.generatorTankBudgetL} L`);
  }
  if (!budgetOk) violations.push(...budgetViolations);
  checks.push({
    name: 'Cumulative Fuel & Energy Budgets',
    passed: budgetOk,
    detail: budgetOk
      ? `Grid ${totalGridKwh.toFixed(2)} kWh${resources.gridBudgetKwh !== null ? ` / ${resources.gridBudgetKwh} kWh` : ''}; Fuel ${totalFuelL.toFixed(2)} / ${resources.generatorTankBudgetL} L`
      : budgetViolations.join('; '),
  });

  // 7. Battery state-of-charge, bounds, efficiency, and simultaneous flow prohibition
  let batteryOk = true;
  const batViolations: string[] = [];
  if (!resources.batteryEnabled) {
    for (let t = 0; t < Math.min(slots.length, SLOT_COUNT); t++) {
      if (slots[t].batteryChargeKw > EPS || slots[t].batteryDischargeKw > EPS) {
        batteryOk = false;
        batViolations.push(`Slot ${t}: non-zero battery flow while battery is disabled`);
      }
    }
  } else {
    let expectedSoc = resources.batteryInitialSocKwh;
    for (let t = 0; t < Math.min(slots.length, SLOT_COUNT); t++) {
      const s = slots[t];
      if (s.batteryChargeKw > EPS && s.batteryDischargeKw > EPS) {
        batteryOk = false;
        batViolations.push(`Slot ${t}: simultaneous battery charge and discharge`);
      }
      if (s.batteryChargeKw < -EPS || s.batteryChargeKw > resources.batteryMaxPowerKw + EPS) {
        batteryOk = false;
        batViolations.push(`Slot ${t}: charge ${s.batteryChargeKw} kW exceeds ${resources.batteryMaxPowerKw} kW`);
      }
      if (s.batteryDischargeKw < -EPS || s.batteryDischargeKw > resources.batteryMaxPowerKw + EPS) {
        batteryOk = false;
        batViolations.push(`Slot ${t}: discharge ${s.batteryDischargeKw} kW exceeds ${resources.batteryMaxPowerKw} kW`);
      }
      expectedSoc =
        expectedSoc +
        s.batteryChargeKw * SLOT_DURATION_HOURS * resources.batteryEfficiency -
        (s.batteryDischargeKw * SLOT_DURATION_HOURS) / resources.batteryEfficiency;
      if (Math.abs(expectedSoc - s.batterySocEndKwh) > 1e-3) {
        batteryOk = false;
        batViolations.push(`Slot ${t}: SoC transition mismatch (${s.batterySocEndKwh} vs ${expectedSoc.toFixed(4)})`);
      }
      if (
        expectedSoc < resources.batteryMinSocKwh - 1e-3 ||
        expectedSoc > resources.batteryCapacityKwh + 1e-3
      ) {
        batteryOk = false;
        batViolations.push(
          `Slot ${t}: SoC ${expectedSoc.toFixed(3)} kWh outside [${resources.batteryMinSocKwh}, ${resources.batteryCapacityKwh}]`
        );
      }
    }
    if (expectedSoc < resources.batteryFinalMinSocKwh - 1e-3) {
      batteryOk = false;
      batViolations.push(
        `Terminal SoC ${expectedSoc.toFixed(3)} kWh below required ${resources.batteryFinalMinSocKwh} kWh`
      );
    }
  }
  if (!batteryOk) violations.push(...batViolations);
  checks.push({
    name: 'Battery Bounds & Conservation',
    passed: batteryOk,
    detail: batteryOk
      ? resources.batteryEnabled
        ? 'SoC bounds [0.5, 4.0] kWh, 95% efficiency, and terminal >= 2.0 kWh verified'
        : 'Battery disabled (zero flows verified)'
      : batViolations.slice(0, 3).join('; '),
  });

  // 8. Minimum-service constraints
  let serviceOk = true;
  const serviceViolations: string[] = [];
  if (checkMinimumService) {
    for (const reqId of serviceReq.mandatoryJobIds) {
      if (!admittedJobs.has(reqId)) {
        serviceOk = false;
        serviceViolations.push(`Mandatory job ${reqId} not completed`);
      }
    }
    if (admittedJobs.size < serviceReq.minCompletedJobs) {
      serviceOk = false;
      serviceViolations.push(
        `Completed jobs (${admittedJobs.size}) below minimum service requirement (${serviceReq.minCompletedJobs})`
      );
    }
  }
  if (!serviceOk) violations.push(...serviceViolations);
  checks.push({
    name: 'Minimum Service Requirements',
    passed: serviceOk,
    detail: serviceOk
      ? `Mandatory [${serviceReq.mandatoryJobIds.join(', ') || 'None'}] and >= ${serviceReq.minCompletedJobs} ops satisfied`
      : serviceViolations.join('; '),
  });

  const pass = checks.every((c) => c.passed);
  return { pass, checks, violations };
}
