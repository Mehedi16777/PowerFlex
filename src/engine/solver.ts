import type {
  AlternativeKey,
  DurationEstimateItem,
  DurationMode,
  JobSpec,
  PlanCandidate,
  ResourceConfig,
  ScenarioComparisonRequest,
  ScenarioComparisonResult,
  ServiceRequirements,
  SolverStatus,
} from '../types/powerflex';
import { verifyScheduleAndDispatch } from './checker';
import { buildJobOutcomesAndMetrics, dispatchEnergy } from './dispatch';
import {
  DOCUMENTED_REFERENCE_SLOTS,
  SLOT_COUNT,
  SLOT_DURATION_HOURS,
  timeStringToSlotBoundary,
} from './fixtures';
import { estimateAllJobDurations, MODEL_VERSION } from './ml';

export function validateJobGraph(jobs: JobSpec[]): string[] {
  const errors: string[] = [];
  if (jobs.length === 0 || jobs.length > 8) {
    errors.push(`Job count must be between 1 and 8 (got ${jobs.length}).`);
  }
  const ids = new Set<string>();
  for (const j of jobs) {
    if (!j.id.trim()) errors.push('Empty job ID encountered.');
    if (ids.has(j.id)) errors.push(`Duplicate job ID: ${j.id}.`);
    ids.add(j.id);
    if (j.powerKw <= 0) errors.push(`Job ${j.id} powerKw must be positive.`);
    if (j.nominalHours <= 0) errors.push(`Job ${j.id} nominalHours must be positive.`);
    if (timeStringToSlotBoundary(j.dueTime) < 0) {
      errors.push(`Job ${j.id} dueTime "${j.dueTime}" must be HH:MM on 30-min boundary within 08:00–16:00.`);
    }
  }
  for (const j of jobs) {
    if (j.predecessorId && !ids.has(j.predecessorId)) {
      errors.push(`Job ${j.id} references unknown predecessor ${j.predecessorId}.`);
    }
  }

  // Cycle detection via DFS
  const adj = new Map<string, string>();
  for (const j of jobs) {
    if (j.predecessorId) adj.set(j.id, j.predecessorId);
  }
  for (const j of jobs) {
    const visited = new Set<string>();
    let curr: string | undefined = j.id;
    while (curr) {
      if (visited.has(curr)) {
        errors.push(`Cyclic dependency detected involving job ${curr}.`);
        break;
      }
      visited.add(curr);
      curr = adj.get(curr);
    }
  }
  return errors;
}

export function topologicalSortJobs(jobs: JobSpec[]): JobSpec[] {
  const jobMap = new Map(jobs.map((j) => [j.id, j]));
  const depthMemo = new Map<string, number>();

  const getDepth = (id: string, seen = new Set<string>()): number => {
    if (depthMemo.has(id)) return depthMemo.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const j = jobMap.get(id);
    if (!j || !j.predecessorId || !jobMap.has(j.predecessorId)) {
      depthMemo.set(id, 0);
      return 0;
    }
    const d = 1 + getDepth(j.predecessorId, seen);
    depthMemo.set(id, d);
    return d;
  };

  return [...jobs].sort((a, b) => {
    const da = getDepth(a.id);
    const db = getDepth(b.id);
    if (da !== db) return da - db;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.id.localeCompare(b.id);
  });
}

function buildSlotDemandAndIds(
  jobs: JobSpec[],
  jobSlotMap: Record<string, number[]>
): { demandKw: number[]; activeIds: string[][] } {
  const demandKw = Array(SLOT_COUNT).fill(0);
  const activeIds: string[][] = Array.from({ length: SLOT_COUNT }, () => []);
  for (const job of jobs) {
    for (const s of jobSlotMap[job.id] ?? []) {
      if (s >= 0 && s < SLOT_COUNT) {
        demandKw[s] += job.powerKw;
        activeIds[s].push(job.id);
      }
    }
  }
  return { demandKw, activeIds };
}

function getDurationSlotsMap(
  jobs: JobSpec[],
  estimates: DurationEstimateItem[],
  mode: DurationMode
): Record<string, number> {
  const estById = new Map(estimates.map((e) => [e.jobId, e]));
  const map: Record<string, number> = {};
  for (const j of jobs) {
    if (j.manualOverrideHours && j.manualOverrideHours > 0) {
      map[j.id] = Math.max(1, Math.ceil(j.manualOverrideHours * 2));
      continue;
    }
    if (mode === 'nominal') {
      map[j.id] = Math.max(1, Math.ceil(j.nominalHours * 2));
    } else {
      const est = estById.get(j.id);
      map[j.id] = est ? est.appliedSlots : Math.max(1, Math.ceil(j.nominalHours * 2));
    }
  }
  return map;
}

export function evaluateReferenceTimetable(
  jobs: JobSpec[],
  resources: ResourceConfig,
  serviceReq: ServiceRequirements,
  durationSlotsByJob: Record<string, number>
): PlanCandidate {
  const start = Date.now();
  const jobSlotMap: Record<string, number[]> = {};
  for (const job of jobs) {
    const req = durationSlotsByJob[job.id] ?? Math.ceil(job.nominalHours * 2);
    const ref = DOCUMENTED_REFERENCE_SLOTS[job.id];
    if (ref && ref.length === req) {
      jobSlotMap[job.id] = [...ref];
    } else if (ref && ref.length > 0) {
      // Extend or trim reference start deterministically when AI duration differs from nominal
      const first = ref[0];
      const slots: number[] = [];
      for (let k = 0; k < req && first + k < SLOT_COUNT; k++) {
        slots.push(first + k);
      }
      jobSlotMap[job.id] = slots.length === req ? slots : [];
    } else {
      jobSlotMap[job.id] = [];
    }
  }

  const { demandKw, activeIds } = buildSlotDemandAndIds(jobs, jobSlotMap);
  const dispatch = dispatchEnergy(demandKw, activeIds, resources, true);
  const verification = verifyScheduleAndDispatch({
    jobs,
    jobSlotMap,
    durationSlotsByJob,
    slots: dispatch.slots,
    resources,
    serviceReq,
    checkMinimumService: true,
  });
  const { jobOutcomes, metrics } = buildJobOutcomesAndMetrics(
    jobs,
    jobSlotMap,
    durationSlotsByJob,
    dispatch,
    resources,
    verification.pass
  );

  const diagnostics: string[] = [];
  if (dispatch.unservedElectricityKwh > 1e-6) {
    diagnostics.push(
      `Reference timetable has ${dispatch.unservedElectricityKwh.toFixed(2)} kWh unserved electricity demand under current supply caps.`
    );
  }
  if (!verification.pass) {
    diagnostics.push(...verification.violations);
  }

  return {
    key: 'reference',
    label: 'Nominal Reference Timetable',
    objectiveDescription: 'Fixed documented baseline timetable evaluated directly against scenario resource limits.',
    status: verification.pass ? 'optimal' : 'infeasible',
    solveTimeMs: Date.now() - start,
    diagnostics,
    slots: dispatch.slots,
    jobOutcomes,
    metrics,
    verification,
  };
}

export function runSimpleBaselineDispatcher(
  jobs: JobSpec[],
  resources: ResourceConfig,
  serviceReq: ServiceRequirements,
  durationSlotsByJob: Record<string, number>
): PlanCandidate {
  const start = Date.now();
  const jobSlotMap: Record<string, number[]> = {};
  for (const j of jobs) jobSlotMap[j.id] = [];

  const scheduled = new Set<string>();
  const failed = new Set<string>();
  const machineBusy: Record<string, boolean[]> = {
    M1: Array(SLOT_COUNT).fill(false),
    M2: Array(SLOT_COUNT).fill(false),
    M3: Array(SLOT_COUNT).fill(false),
    M4: Array(SLOT_COUNT).fill(false),
  };

  const maxSlotSupply = Array.from({ length: SLOT_COUNT }, (_, t) => {
    const solar = resources.solarEnabled ? (resources.solarProfileKw[t] ?? 0) : 0;
    const grid = resources.gridCapacityKw[t] ?? 0;
    const gen = resources.generatorEnabled ? resources.generatorCapacityKw : 0;
    const bat = resources.batteryEnabled ? resources.batteryMaxPowerKw : 0;
    return solar + grid + gen + bat;
  });

  // Iteratively select eligible jobs by earliest deadline, breaking ties by job ID
  while (scheduled.size + failed.size < jobs.length) {
    const eligible = jobs
      .filter((j) => {
        if (scheduled.has(j.id) || failed.has(j.id)) return false;
        if (!j.predecessorId) return true;
        return scheduled.has(j.predecessorId);
      })
      .sort((a, b) => {
        const da = timeStringToSlotBoundary(a.dueTime);
        const db = timeStringToSlotBoundary(b.dueTime);
        if (da !== db) return da - db;
        return a.id.localeCompare(b.id);
      });

    if (eligible.length === 0) break;

    const job = eligible[0];
    const req = durationSlotsByJob[job.id] ?? Math.ceil(job.nominalHours * 2);
    const minStart = job.predecessorId
      ? Math.max(...jobSlotMap[job.predecessorId]) + 1
      : 0;

    let placedSlots: number[] | null = null;

    if (!job.interruptible) {
      for (let s = minStart; s <= SLOT_COUNT - req; s++) {
        let ok = true;
        const block: number[] = [];
        for (let k = 0; k < req; k++) {
          const slot = s + k;
          if (machineBusy[job.machine][slot]) {
            ok = false;
            break;
          }
          const currentDemand = jobs.reduce(
            (acc, other) => acc + (jobSlotMap[other.id].includes(slot) ? other.powerKw : 0),
            0
          );
          if (currentDemand + job.powerKw > maxSlotSupply[slot] + 1e-6) {
            ok = false;
            break;
          }
          block.push(slot);
        }
        if (ok) {
          // Verify cumulative fuel, energy budget, and battery feasibility
          jobSlotMap[job.id] = block;
          const { demandKw, activeIds } = buildSlotDemandAndIds(jobs, jobSlotMap);
          const trial = dispatchEnergy(demandKw, activeIds, resources, false);
          if (trial.feasible) {
            placedSlots = block;
            break;
          }
          jobSlotMap[job.id] = [];
        }
      }
    } else {
      const candidateSlots: number[] = [];
      for (let slot = minStart; slot < SLOT_COUNT; slot++) {
        if (machineBusy[job.machine][slot]) continue;
        const currentDemand = jobs.reduce(
          (acc, other) => acc + (jobSlotMap[other.id].includes(slot) ? other.powerKw : 0),
          0
        );
        if (currentDemand + job.powerKw <= maxSlotSupply[slot] + 1e-6) {
          candidateSlots.push(slot);
        }
      }
      if (candidateSlots.length >= req) {
        const block = candidateSlots.slice(0, req);
        jobSlotMap[job.id] = block;
        const { demandKw, activeIds } = buildSlotDemandAndIds(jobs, jobSlotMap);
        const trial = dispatchEnergy(demandKw, activeIds, resources, false);
        if (trial.feasible) {
          placedSlots = block;
        } else {
          jobSlotMap[job.id] = [];
        }
      }
    }

    if (placedSlots) {
      jobSlotMap[job.id] = placedSlots;
      for (const s of placedSlots) machineBusy[job.machine][s] = true;
      scheduled.add(job.id);
    } else {
      failed.add(job.id);
    }
  }

  const { demandKw, activeIds } = buildSlotDemandAndIds(jobs, jobSlotMap);
  const dispatch = dispatchEnergy(demandKw, activeIds, resources, false);
  const verification = verifyScheduleAndDispatch({
    jobs,
    jobSlotMap,
    durationSlotsByJob,
    slots: dispatch.slots,
    resources,
    serviceReq,
    checkMinimumService: true,
  });
  const { jobOutcomes, metrics } = buildJobOutcomesAndMetrics(
    jobs,
    jobSlotMap,
    durationSlotsByJob,
    dispatch,
    resources,
    verification.pass
  );

  const diagnostics: string[] = [];
  if (!verification.pass) {
    diagnostics.push(...verification.violations);
  }

  return {
    key: 'baseline',
    label: 'Simple EDF Baseline Dispatcher',
    objectiveDescription:
      'Earliest-deadline greedy dispatcher (tie-break by Job ID); dispatches solar, then grid, then generator.',
    status: verification.pass ? 'feasible' : 'infeasible',
    solveTimeMs: Date.now() - start,
    diagnostics,
    slots: dispatch.slots,
    jobOutcomes,
    metrics,
    verification,
  };
}

interface ObjectiveTuple {
  primary: number;
  secondary: number;
  tertiary: number;
}

function isBetterScore(
  candidate: ObjectiveTuple,
  best: ObjectiveTuple | null,
  objective: 'cost' | 'deadline' | 'production'
): boolean {
  if (!best) return true;
  if (objective === 'cost') {
    // Min cost -> Max completed -> Min late completions
    if (Math.abs(candidate.primary - best.primary) > 1e-4) return candidate.primary < best.primary;
    if (candidate.secondary !== best.secondary) return candidate.secondary > best.secondary;
    return candidate.tertiary < best.tertiary;
  }
  if (objective === 'deadline') {
    // Max priority-weighted on-time -> Max completed -> Min cost
    if (candidate.primary !== best.primary) return candidate.primary > best.primary;
    if (candidate.secondary !== best.secondary) return candidate.secondary > best.secondary;
    return candidate.tertiary < best.tertiary - 1e-4;
  }
  // Max completed -> Max priority-weighted on-time -> Min cost
  if (candidate.primary !== best.primary) return candidate.primary > best.primary;
  if (candidate.secondary !== best.secondary) return candidate.secondary > best.secondary;
  return candidate.tertiary < best.tertiary - 1e-4;
}

function generateSlotPlacements(
  job: JobSpec,
  reqSlots: number,
  minStart: number,
  machineBusy: boolean[],
  currentDemand: number[],
  maxSlotSupply: number[],
  solarProfile: number[],
  objective: 'cost' | 'deadline' | 'production'
): number[][] {
  if (minStart + reqSlots > SLOT_COUNT) return [];

  const validSlots: number[] = [];
  for (let s = minStart; s < SLOT_COUNT; s++) {
    if (!machineBusy[s] && currentDemand[s] + job.powerKw <= maxSlotSupply[s] + 1e-6) {
      validSlots.push(s);
    }
  }
  if (validSlots.length < reqSlots) return [];

  const placements: number[][] = [];
  const seen = new Set<string>();
  const addPlacement = (arr: number[]) => {
    const key = arr.join(',');
    if (!seen.has(key)) {
      seen.add(key);
      placements.push(arr);
    }
  };

  // 1. Contiguous blocks
  for (let i = 0; i <= validSlots.length - reqSlots; i++) {
    let contiguous = true;
    for (let k = 1; k < reqSlots; k++) {
      if (validSlots[i + k] !== validSlots[i] + k) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) {
      addPlacement(validSlots.slice(i, i + reqSlots));
    }
  }

  // 2. For interruptible jobs, also add 2-segment split placements & compact/solar-aligned placements
  if (job.interruptible && reqSlots >= 2) {
    // Earliest available slots
    addPlacement(validSlots.slice(0, reqSlots));

    // Highest-solar-aligned slots
    const bySolar = [...validSlots]
      .sort((a, b) => (solarProfile[b] ?? 0) - (solarProfile[a] ?? 0) || a - b)
      .slice(0, reqSlots)
      .sort((a, b) => a - b);
    addPlacement(bySolar);

    // 2-segment splits: split reqSlots into lenA + lenB across any gap
    for (let lenA = 1; lenA < reqSlots; lenA++) {
      const lenB = reqSlots - lenA;
      for (let i = 0; i < validSlots.length; i++) {
        // Check contiguous chunk A of length lenA starting at i
        let okA = i + lenA <= validSlots.length;
        for (let k = 1; okA && k < lenA; k++) {
          if (validSlots[i + k] !== validSlots[i] + k) okA = false;
        }
        if (!okA) continue;
        const endA = validSlots[i + lenA - 1];

        for (let j = i + lenA; j <= validSlots.length - lenB; j++) {
          if (validSlots[j] <= endA + 1) continue; // skip contiguous (already added)
          let okB = true;
          for (let k = 1; k < lenB; k++) {
            if (validSlots[j + k] !== validSlots[j] + k) {
              okB = false;
              break;
            }
          }
          if (okB) {
            addPlacement([...validSlots.slice(i, i + lenA), ...validSlots.slice(j, j + lenB)]);
            if (placements.length >= 28) break;
          }
        }
        if (placements.length >= 28) break;
      }
      if (placements.length >= 28) break;
    }
  }

  const dueSlot = timeStringToSlotBoundary(job.dueTime);
  placements.sort((a, b) => {
    const endA = a[a.length - 1] + 1;
    const endB = b[b.length - 1] + 1;
    if (objective === 'cost') {
      const solA = a.reduce((acc, s) => acc + (solarProfile[s] ?? 0), 0);
      const solB = b.reduce((acc, s) => acc + (solarProfile[s] ?? 0), 0);
      if (solB !== solA) return solB - solA;
      return endA - endB;
    }
    const onTimeA = endA <= dueSlot ? 1 : 0;
    const onTimeB = endB <= dueSlot ? 1 : 0;
    if (onTimeB !== onTimeA) return onTimeB - onTimeA;
    return endA - endB;
  });

  return placements;
}

export function solveOptimizedAlternative(params: {
  key: 'cost' | 'deadline' | 'production';
  jobs: JobSpec[];
  resources: ResourceConfig;
  serviceReq: ServiceRequirements;
  durationSlotsByJob: Record<string, number>;
  timeoutMs?: number;
}): PlanCandidate {
  const { key, jobs, resources, serviceReq, durationSlotsByJob, timeoutMs = 4000 } = params;
  const start = Date.now();
  const deadlineMs = start + timeoutMs;

  const labelMap: Record<'cost' | 'deadline' | 'production', { label: string; desc: string }> = {
    cost: {
      label: 'Cost-Priority Plan',
      desc: 'Minimize modeled operating cost (BDT) subject to minimum service; then maximize completions and minimize late jobs.',
    },
    deadline: {
      label: 'Delivery-Deadline-Priority Plan',
      desc: 'Maximize priority-weighted on-time completions; then maximize total completions and minimize operating cost.',
    },
    production: {
      label: 'Maximum-Feasible-Production Plan',
      desc: 'Maximize completed operations; then maximize priority-weighted on-time completions and minimize operating cost.',
    },
  };

  // Check graph validity
  const graphErrors = validateJobGraph(jobs);
  if (graphErrors.length > 0) {
    const emptySlots = dispatchEnergy(Array(SLOT_COUNT).fill(0), Array.from({ length: SLOT_COUNT }, () => []), resources, true);
    const verification = verifyScheduleAndDispatch({
      jobs,
      jobSlotMap: {},
      durationSlotsByJob,
      slots: emptySlots.slots,
      resources,
      serviceReq,
    });
    const { jobOutcomes, metrics } = buildJobOutcomesAndMetrics(
      jobs,
      {},
      durationSlotsByJob,
      emptySlots,
      resources,
      false
    );
    return {
      key,
      label: labelMap[key].label,
      objectiveDescription: labelMap[key].desc,
      status: 'invalid',
      solveTimeMs: Date.now() - start,
      diagnostics: graphErrors,
      slots: emptySlots.slots,
      jobOutcomes,
      metrics,
      verification,
    };
  }

  // Diagnostic infeasibility pre-checks (FR-12)
  const diagnostics: string[] = [];
  const mandatorySet = new Set(serviceReq.mandatoryJobIds);

  // Propagate mandatory predecessors: if J_x is mandatory, its predecessor must also be admitted
  const jobById = new Map(jobs.map((j) => [j.id, j]));
  const expandedMandatory = new Set<string>(mandatorySet);
  for (const mId of mandatorySet) {
    let curr = jobById.get(mId);
    while (curr?.predecessorId) {
      expandedMandatory.add(curr.predecessorId);
      curr = jobById.get(curr.predecessorId);
    }
  }

  if (serviceReq.minCompletedJobs > jobs.length) {
    diagnostics.push(
      `Minimum completed jobs (${serviceReq.minCompletedJobs}) exceeds total jobs (${jobs.length}).`
    );
  }

  // Check chain duration vs 16 slots for mandatory jobs
  for (const mId of expandedMandatory) {
    let chainSlots = 0;
    let curr = jobById.get(mId);
    while (curr) {
      chainSlots += durationSlotsByJob[curr.id] ?? Math.ceil(curr.nominalHours * 2);
      curr = curr.predecessorId ? jobById.get(curr.predecessorId) : undefined;
    }
    if (chainSlots > SLOT_COUNT) {
      diagnostics.push(
        `Mandatory job ${mId} dependency chain requires ${chainSlots} slots (${chainSlots * 0.5} h), exceeding 16-slot shift.`
      );
    }
  }

  // Check max deliverable shift energy vs mandatory energy
  const maxSlotSupply = Array.from({ length: SLOT_COUNT }, (_, t) => {
    const solar = resources.solarEnabled ? (resources.solarProfileKw[t] ?? 0) : 0;
    const grid = resources.gridCapacityKw[t] ?? 0;
    const gen = resources.generatorEnabled ? resources.generatorCapacityKw : 0;
    const bat = resources.batteryEnabled ? resources.batteryMaxPowerKw : 0;
    return solar + grid + gen + bat;
  });
  const totalShiftMaxGridKwh =
    resources.gridCapacityKw.reduce((a, b) => a + b, 0) * SLOT_DURATION_HOURS;
  const effectiveGridCapKwh =
    resources.gridBudgetKwh !== null && resources.gridBudgetKwh !== undefined
      ? Math.min(totalShiftMaxGridKwh, resources.gridBudgetKwh)
      : totalShiftMaxGridKwh;
  const maxSolarKwh = resources.solarEnabled
    ? resources.solarProfileKw.reduce((a, b) => a + b, 0) * SLOT_DURATION_HOURS
    : 0;
  const maxGenKwh = resources.generatorEnabled
    ? Math.min(
        resources.generatorCapacityKw * SLOT_COUNT * SLOT_DURATION_HOURS,
        Math.max(0, resources.generatorTankBudgetL) / Math.max(0.01, resources.generatorLoadLPerKwh)
      )
    : 0;
  const maxBatNetKwh = resources.batteryEnabled
    ? Math.max(0, resources.batteryInitialSocKwh - resources.batteryFinalMinSocKwh) * resources.batteryEfficiency
    : 0;
  const maxDeliverableEnergyKwh = effectiveGridCapKwh + maxSolarKwh + maxGenKwh + maxBatNetKwh;

  let mandatoryEnergyKwh = 0;
  for (const mId of expandedMandatory) {
    const j = jobById.get(mId);
    if (j) {
      mandatoryEnergyKwh +=
        j.powerKw * (durationSlotsByJob[j.id] ?? Math.ceil(j.nominalHours * 2)) * SLOT_DURATION_HOURS;
    }
  }
  if (mandatoryEnergyKwh > maxDeliverableEnergyKwh + 1e-4) {
    diagnostics.push(
      `Mandatory jobs require ${mandatoryEnergyKwh.toFixed(1)} kWh, exceeding shift deliverable energy cap (${maxDeliverableEnergyKwh.toFixed(1)} kWh).`
    );
  }

  if (diagnostics.length > 0) {
    const emptySlots = dispatchEnergy(Array(SLOT_COUNT).fill(0), Array.from({ length: SLOT_COUNT }, () => []), resources, true);
    const verification = verifyScheduleAndDispatch({
      jobs,
      jobSlotMap: {},
      durationSlotsByJob,
      slots: emptySlots.slots,
      resources,
      serviceReq,
    });
    const { jobOutcomes, metrics } = buildJobOutcomesAndMetrics(
      jobs,
      {},
      durationSlotsByJob,
      emptySlots,
      resources,
      false
    );
    return {
      key,
      label: labelMap[key].label,
      objectiveDescription: labelMap[key].desc,
      status: 'infeasible',
      solveTimeMs: Date.now() - start,
      diagnostics,
      slots: emptySlots.slots,
      jobOutcomes,
      metrics,
      verification,
    };
  }

  const orderedJobs = topologicalSortJobs(jobs);
  const n = orderedJobs.length;
  const solarProfile = resources.solarEnabled ? resources.solarProfileKw : Array(SLOT_COUNT).fill(0);

  // Precompute suffix upper bounds for fast pruning
  const suffixMaxCount = Array(n + 1).fill(0);
  const suffixMaxPriority = Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    suffixMaxCount[i] = suffixMaxCount[i + 1] + 1;
    suffixMaxPriority[i] = suffixMaxPriority[i + 1] + orderedJobs[i].priority;
  }

  const machineBusy: Record<string, boolean[]> = {
    M1: Array(SLOT_COUNT).fill(false),
    M2: Array(SLOT_COUNT).fill(false),
    M3: Array(SLOT_COUNT).fill(false),
    M4: Array(SLOT_COUNT).fill(false),
  };
  const currentDemand = Array(SLOT_COUNT).fill(0);
  const currentJobSlots: Record<string, number[]> = {};
  for (const j of jobs) currentJobSlots[j.id] = [];

  let bestTuple: ObjectiveTuple | null = null;
  let bestJobSlotMap: Record<string, number[]> | null = null;
  let bestDispatch: ReturnType<typeof dispatchEnergy> | null = null;
  let timedOut = false;
  let nodesVisited = 0;

  const dispatchCache = new Map<string, ReturnType<typeof dispatchEnergy>>();

  const search = (
    idx: number,
    admittedCount: number,
    weightedOnTime: number,
    lateCount: number,
    admittedEnergyKwh: number
  ) => {
    nodesVisited += 1;
    if ((nodesVisited & 63) === 0 && Date.now() >= deadlineMs) {
      timedOut = true;
      return;
    }
    if (timedOut) return;

    // Feasibility pruning: can we still reach minCompletedJobs?
    if (admittedCount + suffixMaxCount[idx] < serviceReq.minCompletedJobs) return;
    if (admittedEnergyKwh > maxDeliverableEnergyKwh + 1e-4) return;

    // Objective pruning
    if (bestTuple) {
      if (key === 'production') {
        if (admittedCount + suffixMaxCount[idx] < bestTuple.primary) return;
      } else if (key === 'deadline') {
        if (weightedOnTime + suffixMaxPriority[idx] < bestTuple.primary) return;
      } else if (key === 'cost') {
        const minGridNeeded = Math.max(0, admittedEnergyKwh - maxSolarKwh - maxBatNetKwh);
        const optimisticMinCost = minGridNeeded * resources.gridTariffBdtPerKwh;
        if (optimisticMinCost > bestTuple.primary + 1e-4) return;
      }
    }

    if (idx === n) {
      // All mandatory jobs already forced admitted; verify count
      if (admittedCount < serviceReq.minCompletedJobs) return;
      if (bestTuple) {
        if (key === 'deadline') {
          if (weightedOnTime < bestTuple.primary) return;
          if (weightedOnTime === bestTuple.primary && admittedCount < bestTuple.secondary) return;
        } else if (key === 'production') {
          if (admittedCount < bestTuple.primary) return;
          if (admittedCount === bestTuple.primary && weightedOnTime < bestTuple.secondary) return;
        }
      }

      const { demandKw, activeIds } = buildSlotDemandAndIds(jobs, currentJobSlots);
      const sig = demandKw.join(',');
      let dispatch = dispatchCache.get(sig);
      if (!dispatch) {
        dispatch = dispatchEnergy(demandKw, activeIds, resources, false);
        dispatchCache.set(sig, dispatch);
      } else {
        // Clone slots with current activeJobIds
        dispatch = {
          ...dispatch,
          slots: dispatch.slots.map((s, t) => ({ ...s, activeJobIds: activeIds[t] ?? [] })),
        };
      }
      if (!dispatch.feasible) return;

      const tuple: ObjectiveTuple =
        key === 'cost'
          ? { primary: dispatch.totalCostBdt, secondary: admittedCount, tertiary: lateCount }
          : key === 'deadline'
            ? { primary: weightedOnTime, secondary: admittedCount, tertiary: dispatch.totalCostBdt }
            : { primary: admittedCount, secondary: weightedOnTime, tertiary: dispatch.totalCostBdt };

      if (isBetterScore(tuple, bestTuple, key)) {
        bestTuple = tuple;
        bestJobSlotMap = {};
        for (const j of jobs) bestJobSlotMap[j.id] = [...currentJobSlots[j.id]];
        bestDispatch = dispatch;
      }
      return;
    }

    const job = orderedJobs[idx];
    const reqSlots = durationSlotsByJob[job.id] ?? Math.ceil(job.nominalHours * 2);
    const jobEnergy = job.powerKw * reqSlots * SLOT_DURATION_HOURS;
    const isMandatory = expandedMandatory.has(job.id);
    const predAdmitted = !job.predecessorId || currentJobSlots[job.predecessorId].length > 0;

    // Branch 1: Try admitting this job (if predecessor is admitted)
    if (predAdmitted) {
      const minStart = job.predecessorId ? Math.max(...currentJobSlots[job.predecessorId]) + 1 : 0;
      const placements = generateSlotPlacements(
        job,
        reqSlots,
        minStart,
        machineBusy[job.machine],
        currentDemand,
        maxSlotSupply,
        solarProfile,
        key
      );
      const dueSlot = timeStringToSlotBoundary(job.dueTime);

      for (const slots of placements) {
        if (timedOut) break;
        const endBoundary = slots[slots.length - 1] + 1;
        const onTime = endBoundary <= dueSlot;

        for (const s of slots) {
          machineBusy[job.machine][s] = true;
          currentDemand[s] += job.powerKw;
        }
        currentJobSlots[job.id] = slots;

        search(
          idx + 1,
          admittedCount + 1,
          weightedOnTime + (onTime ? job.priority : 0),
          lateCount + (onTime ? 0 : 1),
          admittedEnergyKwh + jobEnergy
        );

        currentJobSlots[job.id] = [];
        for (const s of slots) {
          machineBusy[job.machine][s] = false;
          currentDemand[s] -= job.powerKw;
        }
      }
    }

    // Branch 2: Try skipping this job (only if not mandatory)
    if (!isMandatory && !timedOut) {
      const dueSlot = timeStringToSlotBoundary(job.dueTime);
      const skippedLate = dueSlot >= 0 && dueSlot <= SLOT_COUNT ? 1 : 0;
      search(idx + 1, admittedCount, weightedOnTime, lateCount + skippedLate, admittedEnergyKwh);
    }
  };

  if (timeoutMs <= 0) {
    timedOut = true;
  } else {
    search(0, 0, 0, 0, 0);
  }

  let status: SolverStatus;
  if (bestJobSlotMap && bestDispatch) {
    status = timedOut ? 'feasible' : 'optimal';
  } else if (timedOut) {
    status = 'unknown';
    diagnostics.push(`Solver reached ${timeoutMs} ms time budget before finding a feasible candidate (status: unknown, not proven infeasible).`);
  } else {
    status = 'infeasible';
    diagnostics.push(
      `No schedule satisfies all resource limits alongside mandatory jobs [${[...expandedMandatory].join(', ') || 'None'}] and >= ${serviceReq.minCompletedJobs} completed operations.`
    );
  }

  const finalMap = bestJobSlotMap ?? Object.fromEntries(jobs.map((j) => [j.id, []]));
  const finalDispatch =
    bestDispatch ??
    dispatchEnergy(Array(SLOT_COUNT).fill(0), Array.from({ length: SLOT_COUNT }, () => []), resources, true);

  const verification = verifyScheduleAndDispatch({
    jobs,
    jobSlotMap: finalMap,
    durationSlotsByJob,
    slots: finalDispatch.slots,
    resources,
    serviceReq,
    checkMinimumService: true,
  });

  const { jobOutcomes, metrics } = buildJobOutcomesAndMetrics(
    jobs,
    finalMap,
    durationSlotsByJob,
    finalDispatch,
    resources,
    verification.pass
  );

  return {
    key,
    label: labelMap[key].label,
    objectiveDescription: labelMap[key].desc,
    status,
    solveTimeMs: Date.now() - start,
    diagnostics: diagnostics.length > 0 ? diagnostics : verification.violations,
    slots: finalDispatch.slots,
    jobOutcomes,
    metrics,
    verification,
  };
}

export function compareScenarioAlternatives(
  req: ScenarioComparisonRequest
): ScenarioComparisonResult {
  const start = Date.now();
  const estimates = estimateAllJobDurations(req.jobs, req.durationMode);
  const durationSlotsByJob = getDurationSlotsMap(req.jobs, estimates, req.durationMode);

  const totalBudget = req.solverBudgetMs ?? 12000;
  const perSolverBudget = Math.floor(totalBudget / 3);

  const reference = evaluateReferenceTimetable(
    req.jobs,
    req.resources,
    req.serviceReq,
    durationSlotsByJob
  );
  const baseline = runSimpleBaselineDispatcher(
    req.jobs,
    req.resources,
    req.serviceReq,
    durationSlotsByJob
  );
  const cost = solveOptimizedAlternative({
    key: 'cost',
    jobs: req.jobs,
    resources: req.resources,
    serviceReq: req.serviceReq,
    durationSlotsByJob,
    timeoutMs: perSolverBudget,
  });
  const deadline = solveOptimizedAlternative({
    key: 'deadline',
    jobs: req.jobs,
    resources: req.resources,
    serviceReq: req.serviceReq,
    durationSlotsByJob,
    timeoutMs: perSolverBudget,
  });
  const production = solveOptimizedAlternative({
    key: 'production',
    jobs: req.jobs,
    resources: req.resources,
    serviceReq: req.serviceReq,
    durationSlotsByJob,
    timeoutMs: perSolverBudget,
  });

  return {
    scenarioName: req.scenarioName,
    presetKey: req.presetKey,
    durationMode: req.durationMode,
    modelVersion: MODEL_VERSION,
    totalSolveTimeMs: Date.now() - start,
    durationEstimates: estimates,
    resources: req.resources,
    serviceReq: req.serviceReq,
    candidates: {
      reference,
      baseline,
      cost,
      deadline,
      production,
    },
    generatedAtIso: new Date().toISOString(),
  };
}
