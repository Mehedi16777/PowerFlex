import type {
  DeliveryRiskLabel,
  EightMetrics,
  JobOutcome,
  JobSpec,
  ResourceConfig,
  SlotDispatch,
} from '../types/powerflex';
import {
  DOCUMENTED_REFERENCE_SLOTS,
  SLOT_COUNT,
  SLOT_DURATION_HOURS,
  SLOT_LABELS,
  slotToEndTime,
  slotToStartTime,
  timeStringToSlotBoundary,
} from './fixtures';

export interface DispatchResult {
  feasible: boolean;
  slots: SlotDispatch[];
  gridCostBdt: number;
  generatorCostBdt: number;
  batteryCyclingCostBdt: number;
  totalCostBdt: number;
  gridEnergyKwh: number;
  generatorEnergyKwh: number;
  solarUsedEnergyKwh: number;
  solarCurtailedEnergyKwh: number;
  batteryChargedKwh: number;
  batteryDischargedKwh: number;
  generatorFuelLiters: number;
  peakGridDemandKw: number;
  unservedElectricityKwh: number;
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeGenFuelSlot(genKw: number, resources: ResourceConfig): number {
  if (genKw <= 1e-9) return 0;
  return (
    resources.generatorIdleLPerHour * SLOT_DURATION_HOURS +
    resources.generatorLoadLPerKwh * (genKw * SLOT_DURATION_HOURS)
  );
}

/**
 * Computes cost-optimal supply dispatch for a given slot demand profile.
 * Supports both battery-disabled (exact analytical / budget-aware dispatch)
 * and battery-enabled (continuous-value Dynamic Programming over SoC buckets).
 */
export function dispatchEnergy(
  demandKwPerSlot: number[],
  activeJobIdsPerSlot: string[][],
  resources: ResourceConfig,
  allowUnserved = false
): DispatchResult {
  if (!resources.batteryEnabled) {
    return dispatchWithoutBattery(demandKwPerSlot, activeJobIdsPerSlot, resources, allowUnserved);
  }
  return dispatchWithBatteryDP(demandKwPerSlot, activeJobIdsPerSlot, resources, allowUnserved);
}

function dispatchWithoutBattery(
  demandKwPerSlot: number[],
  activeJobIdsPerSlot: string[][],
  resources: ResourceConfig,
  allowUnserved: boolean
): DispatchResult {
  const solarAvail = resources.solarEnabled ? resources.solarProfileKw : Array(SLOT_COUNT).fill(0);
  const genCap = resources.generatorEnabled ? resources.generatorCapacityKw : 0;

  // Step 1: use free solar first in every slot
  const solarUsed = Array(SLOT_COUNT).fill(0);
  const netAfterSolar = Array(SLOT_COUNT).fill(0);
  for (let t = 0; t < SLOT_COUNT; t++) {
    const d = demandKwPerSlot[t] ?? 0;
    const s = Math.max(0, solarAvail[t] ?? 0);
    solarUsed[t] = Math.min(d, s);
    netAfterSolar[t] = Math.max(0, d - solarUsed[t]);
  }

  // Step 2: allocate grid (respecting interval kW caps and optional gridBudgetKwh)
  const gridKw = Array(SLOT_COUNT).fill(0);
  const genKw = Array(SLOT_COUNT).fill(0);
  const unservedKw = Array(SLOT_COUNT).fill(0);

  if (resources.gridBudgetKwh === null || resources.gridBudgetKwh === undefined) {
    for (let t = 0; t < SLOT_COUNT; t++) {
      const rem = netAfterSolar[t];
      const gCap = Math.max(0, resources.gridCapacityKw[t] ?? 0);
      gridKw[t] = Math.min(rem, gCap);
      const afterGrid = Math.max(0, rem - gridKw[t]);
      genKw[t] = Math.min(afterGrid, genCap);
      unservedKw[t] = Math.max(0, afterGrid - genKw[t]);
    }
  } else {
    // Finite grid energy budget:
    // First allocate mandatory grid where netAfterSolar > genCap (otherwise unserved).
    let remainingBudgetKwh = Math.max(0, resources.gridBudgetKwh);
    const maxGridAddKwh = Array(SLOT_COUNT).fill(0);
    for (let t = 0; t < SLOT_COUNT; t++) {
      const gCap = Math.max(0, resources.gridCapacityKw[t] ?? 0);
      const rem = netAfterSolar[t];
      const mustGridKw = Math.min(gCap, Math.max(0, rem - genCap));
      const mustKwh = Math.min(remainingBudgetKwh, mustGridKw * SLOT_DURATION_HOURS);
      gridKw[t] = mustKwh / SLOT_DURATION_HOURS;
      remainingBudgetKwh -= mustKwh;
      maxGridAddKwh[t] = Math.max(0, (Math.min(gCap, rem) - gridKw[t]) * SLOT_DURATION_HOURS);
    }

    // Next, prioritize slots with smallest remaining generator need so we eliminate generator ON-time (idle fuel)
    const slotOrder = Array.from({ length: SLOT_COUNT }, (_, i) => i).sort(
      (a, b) => maxGridAddKwh[a] - maxGridAddKwh[b]
    );
    for (const t of slotOrder) {
      if (remainingBudgetKwh <= 1e-9) break;
      const addKwh = Math.min(remainingBudgetKwh, maxGridAddKwh[t]);
      if (addKwh > 0) {
        gridKw[t] += addKwh / SLOT_DURATION_HOURS;
        remainingBudgetKwh -= addKwh;
      }
    }

    for (let t = 0; t < SLOT_COUNT; t++) {
      const afterGrid = Math.max(0, netAfterSolar[t] - gridKw[t]);
      genKw[t] = Math.min(afterGrid, genCap);
      unservedKw[t] = Math.max(0, afterGrid - genKw[t]);
    }
  }

  let totalFuelL = 0;
  let totalGridKwh = 0;
  let totalGenKwh = 0;
  let totalSolarUsedKwh = 0;
  let totalSolarCurtailedKwh = 0;
  let totalUnservedKwh = 0;
  let peakGrid = 0;

  const slots: SlotDispatch[] = [];
  for (let t = 0; t < SLOT_COUNT; t++) {
    const d = demandKwPerSlot[t] ?? 0;
    const sAvail = Math.max(0, solarAvail[t] ?? 0);
    const sCurt = Math.max(0, sAvail - solarUsed[t]);
    const fuelSlot = computeGenFuelSlot(genKw[t], resources);

    totalFuelL += fuelSlot;
    totalGridKwh += gridKw[t] * SLOT_DURATION_HOURS;
    totalGenKwh += genKw[t] * SLOT_DURATION_HOURS;
    totalSolarUsedKwh += solarUsed[t] * SLOT_DURATION_HOURS;
    totalSolarCurtailedKwh += sCurt * SLOT_DURATION_HOURS;
    totalUnservedKwh += unservedKw[t] * SLOT_DURATION_HOURS;
    if (gridKw[t] > peakGrid) peakGrid = gridKw[t];

    slots.push({
      slotIndex: t,
      timeLabel: SLOT_LABELS[t],
      demandKw: round4(d),
      gridKw: round4(gridKw[t]),
      generatorKw: round4(genKw[t]),
      solarAvailableKw: round4(sAvail),
      solarUsedKw: round4(solarUsed[t]),
      solarCurtailedKw: round4(sCurt),
      batteryChargeKw: 0,
      batteryDischargeKw: 0,
      batterySocStartKwh: 0,
      batterySocEndKwh: 0,
      unservedKw: round4(unservedKw[t]),
      activeJobIds: activeJobIdsPerSlot[t] ?? [],
    });
  }

  const gridCostBdt = totalGridKwh * resources.gridTariffBdtPerKwh;
  const generatorCostBdt = totalFuelL * resources.generatorFuelPriceBdtPerL;
  const fuelOk = !resources.generatorEnabled || totalFuelL <= resources.generatorTankBudgetL + 1e-6;
  const unservedOk = allowUnserved || totalUnservedKwh <= 1e-6;
  const gridBudgetOk =
    resources.gridBudgetKwh === null ||
    resources.gridBudgetKwh === undefined ||
    totalGridKwh <= resources.gridBudgetKwh + 1e-6;

  return {
    feasible: fuelOk && unservedOk && gridBudgetOk,
    slots,
    gridCostBdt: round2(gridCostBdt),
    generatorCostBdt: round2(generatorCostBdt),
    batteryCyclingCostBdt: 0,
    totalCostBdt: round2(gridCostBdt + generatorCostBdt),
    gridEnergyKwh: round4(totalGridKwh),
    generatorEnergyKwh: round4(totalGenKwh),
    solarUsedEnergyKwh: round4(totalSolarUsedKwh),
    solarCurtailedEnergyKwh: round4(totalSolarCurtailedKwh),
    batteryChargedKwh: 0,
    batteryDischargedKwh: 0,
    generatorFuelLiters: round4(totalFuelL),
    peakGridDemandKw: round4(peakGrid),
    unservedElectricityKwh: round4(totalUnservedKwh),
  };
}

interface DpState {
  soc: number;
  cost: number;
  fuel: number;
  gridKwh: number;
  slotRecord: SlotDispatch;
  prevBucket: number;
}

function dispatchWithBatteryDP(
  demandKwPerSlot: number[],
  activeJobIdsPerSlot: string[][],
  resources: ResourceConfig,
  allowUnserved: boolean
): DispatchResult {
  const socMin = resources.batteryMinSocKwh;
  const socMax = resources.batteryCapacityKwh;
  const socInit = resources.batteryInitialSocKwh;
  const socFinalMin = resources.batteryFinalMinSocKwh;
  const pMax = resources.batteryMaxPowerKw;
  const eta = resources.batteryEfficiency;
  const solarAvail = resources.solarEnabled ? resources.solarProfileKw : Array(SLOT_COUNT).fill(0);
  const genCap = resources.generatorEnabled ? resources.generatorCapacityKw : 0;
  const gridBudget = resources.gridBudgetKwh;

  // Quantize SoC into 0.05 kWh buckets for fast DP dominance pruning while keeping exact floating-point state
  const bucketOf = (soc: number) => Math.round(soc * 20);

  let currentLayer = new Map<number, DpState>();
  const layers: Map<number, DpState>[] = [];

  // Dummy root
  currentLayer.set(bucketOf(socInit), {
    soc: socInit,
    cost: 0,
    fuel: 0,
    gridKwh: 0,
    slotRecord: {
      slotIndex: -1,
      timeLabel: '',
      demandKw: 0,
      gridKw: 0,
      generatorKw: 0,
      solarAvailableKw: 0,
      solarUsedKw: 0,
      solarCurtailedKw: 0,
      batteryChargeKw: 0,
      batteryDischargeKw: 0,
      batterySocStartKwh: socInit,
      batterySocEndKwh: socInit,
      unservedKw: 0,
      activeJobIds: [],
    },
    prevBucket: -1,
  });

  const baseSteps = [1.0, 2.0];

  for (let t = 0; t < SLOT_COUNT; t++) {
    const nextLayer = new Map<number, DpState>();
    const d = demandKwPerSlot[t] ?? 0;
    const sAvail = Math.max(0, solarAvail[t] ?? 0);
    const gCap = Math.max(0, resources.gridCapacityKw[t] ?? 0);
    const maxSupply = sAvail + gCap + genCap;

    // Build candidate battery powers (+ for charge, - for discharge)
    const candidateActions = new Set<number>([0]);
    const solarSurplus = Math.max(0, sAvail - d);
    if (solarSurplus > 1e-6) candidateActions.add(Math.min(pMax, solarSurplus));
    for (const p of baseSteps) {
      if (p <= pMax + 1e-9) {
        candidateActions.add(p);
        if (p <= d + 1e-9) candidateActions.add(-p);
      }
    }
    const needWithoutGridGen = Math.max(0, d - sAvail);
    if (needWithoutGridGen > 1e-6) candidateActions.add(-Math.min(pMax, d, needWithoutGridGen));
    const needWithoutGen = Math.max(0, d - sAvail - gCap);
    if (needWithoutGen > 1e-6) candidateActions.add(-Math.min(pMax, d, needWithoutGen));
    const unservedIfNoBat = Math.max(0, d - maxSupply);
    if (unservedIfNoBat > 1e-6) candidateActions.add(-Math.min(pMax, d, unservedIfNoBat));

    for (const [bKey, state] of currentLayer.entries()) {
      for (const act of candidateActions) {
        let chargeKw = 0;
        let dischargeKw = 0;
        let nextSoc = state.soc;

        if (act > 0) {
          chargeKw = act;
          nextSoc = state.soc + chargeKw * SLOT_DURATION_HOURS * eta;
          if (nextSoc > socMax + 1e-7) continue;
          nextSoc = Math.min(socMax, nextSoc);
        } else if (act < 0) {
          dischargeKw = -act;
          if (dischargeKw > d + 1e-7) continue;
          nextSoc = state.soc - (dischargeKw * SLOT_DURATION_HOURS) / eta;
          if (nextSoc < socMin - 1e-7) continue;
          nextSoc = Math.max(socMin, nextSoc);
        }

        // Total load to satisfy from solar, grid, generator
        const totalLoad = Math.max(0, d + chargeKw - dischargeKw);
        const sUsed = Math.min(totalLoad, sAvail);
        const afterSolar = Math.max(0, totalLoad - sUsed);

        let gUsed = Math.min(afterSolar, gCap);
        if (gridBudget !== null && gridBudget !== undefined) {
          const maxGridSlot = Math.max(0, (gridBudget - state.gridKwh) / SLOT_DURATION_HOURS);
          gUsed = Math.min(gUsed, maxGridSlot);
        }
        const afterGrid = Math.max(0, afterSolar - gUsed);
        const genUsed = Math.min(afterGrid, genCap);
        const unserved = Math.max(0, afterGrid - genUsed);

        if (!allowUnserved && unserved > 1e-6) continue;

        const fuelSlot = computeGenFuelSlot(genUsed, resources);
        const nextFuel = state.fuel + fuelSlot;
        if (resources.generatorEnabled && nextFuel > resources.generatorTankBudgetL + 1e-6) continue;

        const slotGridKwh = gUsed * SLOT_DURATION_HOURS;
        const nextGridKwh = state.gridKwh + slotGridKwh;
        if (gridBudget !== null && gridBudget !== undefined && nextGridKwh > gridBudget + 1e-6) continue;

        const slotCost =
          slotGridKwh * resources.gridTariffBdtPerKwh +
          fuelSlot * resources.generatorFuelPriceBdtPerL +
          dischargeKw * SLOT_DURATION_HOURS * resources.batteryCyclingCostBdtPerKwh;
        const nextCost = state.cost + slotCost + unserved * 10000;

        const nextBucket = bucketOf(nextSoc);
        const existing = nextLayer.get(nextBucket);
        // Prefer lower cost; tie-break by higher remaining SoC
        if (
          !existing ||
          nextCost < existing.cost - 1e-7 ||
          (Math.abs(nextCost - existing.cost) <= 1e-7 && nextSoc > existing.soc)
        ) {
          nextLayer.set(nextBucket, {
            soc: nextSoc,
            cost: nextCost,
            fuel: nextFuel,
            gridKwh: nextGridKwh,
            prevBucket: bKey,
            slotRecord: {
              slotIndex: t,
              timeLabel: SLOT_LABELS[t],
              demandKw: round4(d),
              gridKw: round4(gUsed),
              generatorKw: round4(genUsed),
              solarAvailableKw: round4(sAvail),
              solarUsedKw: round4(sUsed),
              solarCurtailedKw: round4(Math.max(0, sAvail - sUsed)),
              batteryChargeKw: round4(chargeKw),
              batteryDischargeKw: round4(dischargeKw),
              batterySocStartKwh: round4(state.soc),
              batterySocEndKwh: round4(nextSoc),
              unservedKw: round4(unserved),
              activeJobIds: activeJobIdsPerSlot[t] ?? [],
            },
          });
        }
      }
    }

    layers.push(nextLayer);
    currentLayer = nextLayer;
    if (currentLayer.size === 0) break;
  }

  // Pick best final state meeting terminal SoC >= batteryFinalMinSocKwh
  let bestFinal: { bucket: number; state: DpState } | null = null;
  if (layers.length === SLOT_COUNT) {
    for (const [bKey, state] of currentLayer.entries()) {
      if (state.soc >= socFinalMin - 1e-6) {
        if (!bestFinal || state.cost < bestFinal.state.cost - 1e-7) {
          bestFinal = { bucket: bKey, state };
        }
      }
    }
  }

  if (!bestFinal) {
    // Fallback infeasible report using non-battery path if allowUnserved, else infeasible
    const fallback = dispatchWithoutBattery(demandKwPerSlot, activeJobIdsPerSlot, resources, allowUnserved);
    return { ...fallback, feasible: false };
  }

  // Reconstruct slots backward
  const slots: SlotDispatch[] = Array(SLOT_COUNT);
  let cursorBucket = bestFinal.bucket;
  for (let t = SLOT_COUNT - 1; t >= 0; t--) {
    const st = layers[t].get(cursorBucket)!;
    slots[t] = st.slotRecord;
    cursorBucket = st.prevBucket;
  }

  let gridEnergyKwh = 0;
  let generatorEnergyKwh = 0;
  let solarUsedEnergyKwh = 0;
  let solarCurtailedEnergyKwh = 0;
  let batteryChargedKwh = 0;
  let batteryDischargedKwh = 0;
  let generatorFuelLiters = 0;
  let peakGrid = 0;
  let unservedKwh = 0;

  for (const s of slots) {
    gridEnergyKwh += s.gridKw * SLOT_DURATION_HOURS;
    generatorEnergyKwh += s.generatorKw * SLOT_DURATION_HOURS;
    solarUsedEnergyKwh += s.solarUsedKw * SLOT_DURATION_HOURS;
    solarCurtailedEnergyKwh += s.solarCurtailedKw * SLOT_DURATION_HOURS;
    batteryChargedKwh += s.batteryChargeKw * SLOT_DURATION_HOURS;
    batteryDischargedKwh += s.batteryDischargeKw * SLOT_DURATION_HOURS;
    generatorFuelLiters += computeGenFuelSlot(s.generatorKw, resources);
    unservedKwh += s.unservedKw * SLOT_DURATION_HOURS;
    if (s.gridKw > peakGrid) peakGrid = s.gridKw;
  }

  const gridCostBdt = gridEnergyKwh * resources.gridTariffBdtPerKwh;
  const generatorCostBdt = generatorFuelLiters * resources.generatorFuelPriceBdtPerL;
  const batteryCyclingCostBdt = batteryDischargedKwh * resources.batteryCyclingCostBdtPerKwh;

  return {
    feasible: allowUnserved || unservedKwh <= 1e-6,
    slots,
    gridCostBdt: round2(gridCostBdt),
    generatorCostBdt: round2(generatorCostBdt),
    batteryCyclingCostBdt: round2(batteryCyclingCostBdt),
    totalCostBdt: round2(gridCostBdt + generatorCostBdt + batteryCyclingCostBdt),
    gridEnergyKwh: round4(gridEnergyKwh),
    generatorEnergyKwh: round4(generatorEnergyKwh),
    solarUsedEnergyKwh: round4(solarUsedEnergyKwh),
    solarCurtailedEnergyKwh: round4(solarCurtailedEnergyKwh),
    batteryChargedKwh: round4(batteryChargedKwh),
    batteryDischargedKwh: round4(batteryDischargedKwh),
    generatorFuelLiters: round4(generatorFuelLiters),
    peakGridDemandKw: round4(peakGrid),
    unservedElectricityKwh: round4(unservedKwh),
  };
}

export function buildJobOutcomesAndMetrics(
  jobs: JobSpec[],
  jobSlotMap: Record<string, number[]>,
  durationSlotsByJob: Record<string, number>,
  dispatch: DispatchResult,
  resources: ResourceConfig,
  verificationPass: boolean
): { jobOutcomes: JobOutcome[]; metrics: EightMetrics } {
  const jobOutcomes: JobOutcome[] = [];
  let completedOps = 0;
  let completedFinalLots = 0;
  let deadlineViolations = 0;
  let totalLateMinutes = 0;
  let unfinishedOverdueCount = 0;
  let shiftedEnergyKwh = 0;
  let unfinishedWorkEnergyKwh = 0;

  for (const job of jobs) {
    const activeSlots = [...(jobSlotMap[job.id] ?? [])].sort((a, b) => a - b);
    const reqSlots = durationSlotsByJob[job.id] ?? Math.ceil(job.nominalHours * 2);
    const reqHours = reqSlots * SLOT_DURATION_HOURS;
    const dueSlot = timeStringToSlotBoundary(job.dueTime);
    const admitted = activeSlots.length === reqSlots && reqSlots > 0;

    let startTime: string | null = null;
    let endTime: string | null = null;
    let isOnTime = false;
    let lateMinutes = 0;
    let slackSlots: number | null = null;
    let deliveryRisk: DeliveryRiskLabel = 'late or unfinished';
    let overdueFlag = false;

    if (admitted) {
      completedOps += 1;
      if (job.id === 'J7' || job.id === 'J8') {
        completedFinalLots += 1;
      }
      const first = activeSlots[0];
      const last = activeSlots[activeSlots.length - 1];
      startTime = slotToStartTime(first);
      endTime = slotToEndTime(last);
      const completionBoundary = last + 1;
      slackSlots = dueSlot - completionBoundary;

      if (completionBoundary <= dueSlot) {
        isOnTime = true;
        deliveryRisk = slackSlots <= 1 ? 'tight' : 'buffered';
      } else {
        isOnTime = false;
        lateMinutes = (completionBoundary - dueSlot) * 30;
        deadlineViolations += 1;
        totalLateMinutes += lateMinutes;
        deliveryRisk = 'late or unfinished';
        overdueFlag = true;
      }

      // Shifted energy relative to documented reference timetable (if job exists in reference)
      const refSlots = DOCUMENTED_REFERENCE_SLOTS[job.id];
      if (refSlots && refSlots.length > 0) {
        const refMax = Math.max(...refSlots);
        const shiftedSlotCount = activeSlots.filter((s) => s > refMax || !refSlots.includes(s) && s > Math.min(...refSlots)).length;
        // Count slots moved later than reference placement (positive slot displacement)
        const refSet = new Set(refSlots);
        const laterSlots = activeSlots.filter((s) => !refSet.has(s) && s > Math.min(...refSlots)).length;
        void shiftedSlotCount;
        shiftedEnergyKwh += laterSlots * SLOT_DURATION_HOURS * job.powerKw;
      }
    } else {
      // Unfinished job
      if (dueSlot >= 0 && dueSlot <= SLOT_COUNT) {
        deadlineViolations += 1;
        overdueFlag = true;
        unfinishedOverdueCount += 1;
      }
      unfinishedWorkEnergyKwh += reqHours * job.powerKw;
    }

    jobOutcomes.push({
      jobId: job.id,
      name: job.name,
      machine: job.machine,
      powerKw: job.powerKw,
      admitted,
      activeSlots,
      startTime,
      endTime,
      dueTime: job.dueTime,
      dueSlot,
      requiredSlots: reqSlots,
      requiredHours: reqHours,
      completedHours: admitted ? reqHours : 0,
      remainingHours: admitted ? 0 : reqHours,
      isOnTime,
      lateMinutes,
      slackSlots,
      deliveryRisk,
      overdueFlag,
      priority: job.priority,
      interruptible: job.interruptible,
      predecessorId: job.predecessorId,
    });
  }

  const totalOps = jobs.length || 1;
  const tankPct =
    resources.generatorTankBudgetL > 0
      ? (dispatch.generatorFuelLiters / resources.generatorTankBudgetL) * 100
      : 0;

  return {
    jobOutcomes,
    metrics: {
      productionCompletionRatePct: round2((completedOps / totalOps) * 100),
      completedOperationsCount: completedOps,
      totalOperationsCount: jobs.length,
      completedFinalLotsCount: completedFinalLots,
      deadlineViolationsCount: deadlineViolations,
      totalLateMinutes,
      unfinishedOverdueCount,
      modeledOperatingCostBdt: dispatch.totalCostBdt,
      gridCostBdt: dispatch.gridCostBdt,
      generatorCostBdt: dispatch.generatorCostBdt,
      batteryCyclingCostBdt: dispatch.batteryCyclingCostBdt,
      gridEnergyKwh: dispatch.gridEnergyKwh,
      generatorEnergyKwh: dispatch.generatorEnergyKwh,
      solarUsedEnergyKwh: dispatch.solarUsedEnergyKwh,
      solarCurtailedEnergyKwh: dispatch.solarCurtailedEnergyKwh,
      batteryChargedKwh: dispatch.batteryChargedKwh,
      batteryDischargedKwh: dispatch.batteryDischargedKwh,
      generatorFuelLiters: dispatch.generatorFuelLiters,
      tankBudgetLiters: resources.generatorTankBudgetL,
      tankBudgetUtilizationPct: round2(tankPct),
      peakGridDemandKw: dispatch.peakGridDemandKw,
      unservedElectricityKwh: dispatch.unservedElectricityKwh,
      shiftedEnergyKwh: round4(shiftedEnergyKwh),
      unfinishedWorkEnergyKwh: round4(unfinishedWorkEnergyKwh),
      scheduleFeasibilityPass: verificationPass,
    },
  };
}
