import type {
  DurationEstimateItem,
  DurationMode,
  HeldOutShiftComparison,
  JobSpec,
  MachineGroup,
  MlEvaluationResult,
  ProcessErrorBreakdown,
  ProcessType,
} from '../types/powerflex';
import {
  DEFAULT_FIXTURE_JOBS,
  RESTRICTED_GRID_SLOT_KW,
  createPresetResources,
  timeStringToSlotBoundary,
} from './fixtures';
import { round2 } from './dispatch';

export const MODEL_VERSION = 'rf-duration-v1.0';
export const GENERATOR_VERSION = 'pf-synth-v1.0';

export interface SyntheticJobRecord {
  recordId: string;
  shiftId: number;
  seed: number;
  generatorVersion: string;
  jobTemplateId: string;
  processType: ProcessType;
  machineGroup: MachineGroup;
  batchSize: number;
  nominalMinPerUnit: number;
  setupMinutes: number;
  complexityFactor: number;
  actualMinutes: number;
  split: 'train' | 'val' | 'test' | 'stress';
}

// Deterministic Mulberry32 PRNG
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PROCESS_ORDER: ProcessType[] = ['cutting', 'sewing', 'finishing', 'press_pack'];
const MACHINE_ORDER: MachineGroup[] = ['M1', 'M2', 'M3', 'M4'];

export const SUPPORTED_RANGES = {
  batchSize: { min: 50, max: 180 },
  nominalMinPerUnit: { min: 0.25, max: 1.8 },
  setupMinutes: { min: 4, max: 25 },
  complexityFactor: { min: 0.8, max: 1.35 },
};

function encodeFeatures(rec: {
  processType: ProcessType;
  machineGroup: MachineGroup;
  batchSize: number;
  nominalMinPerUnit: number;
  setupMinutes: number;
  complexityFactor: number;
}): number[] {
  // 4 one-hot process + 4 one-hot machine + 4 numeric with explicit units = 12 features
  return [
    rec.processType === 'cutting' ? 1 : 0,
    rec.processType === 'sewing' ? 1 : 0,
    rec.processType === 'finishing' ? 1 : 0,
    rec.processType === 'press_pack' ? 1 : 0,
    rec.machineGroup === 'M1' ? 1 : 0,
    rec.machineGroup === 'M2' ? 1 : 0,
    rec.machineGroup === 'M3' ? 1 : 0,
    rec.machineGroup === 'M4' ? 1 : 0,
    rec.batchSize,
    rec.nominalMinPerUnit,
    rec.setupMinutes,
    rec.complexityFactor,
  ];
}

// Generate 1,600 synthetic records (200 shifts x 8 jobs) + 160 shifted-complexity stress records (20 shifts x 8 jobs)
export function generateSyntheticDataset(seed = 20260710): SyntheticJobRecord[] {
  const rng = createRng(seed);
  const records: SyntheticJobRecord[] = [];
  const totalShifts = 220; // 120 train, 40 val, 40 test, 20 shifted-complexity stress

  for (let shiftIdx = 1; shiftIdx <= totalShifts; shiftIdx++) {
    const split: SyntheticJobRecord['split'] =
      shiftIdx <= 120
        ? 'train'
        : shiftIdx <= 160
          ? 'val'
          : shiftIdx <= 200
            ? 'test'
            : 'stress';

    for (const tmpl of DEFAULT_FIXTURE_JOBS) {
      const batchSize = Math.round(70 + rng() * 80); // 70..150 units
      const nominalMinPerUnit =
        Math.round((tmpl.nominalMinPerUnit * (0.9 + rng() * 0.25)) * 1000) / 1000;
      const setupMinutes = Math.round((tmpl.setupMinutes * (0.85 + rng() * 0.35)) * 10) / 10;
      const complexityFactor =
        split === 'stress'
          ? Math.round((1.38 + rng() * 0.42) * 1000) / 1000 // Shifted complexity outside [0.8, 1.35]
          : Math.round((0.82 + rng() * 0.48) * 1000) / 1000;

      // Ground-truth synthetic process duration with non-linear complexity & bounded variation
      const baseWork = batchSize * nominalMinPerUnit;
      const complexityMultiplier =
        0.72 + 0.34 * complexityFactor + 0.09 * complexityFactor * complexityFactor;
      const processSkew = tmpl.processType === 'sewing' ? 1.04 : 1.0;
      const noiseFactor = 1 + (rng() - 0.46) * 0.16; // slight right-tail operational overrun
      const actualMinutes = Math.max(
        15,
        Math.round((setupMinutes + baseWork * complexityMultiplier * processSkew * noiseFactor) * 10) / 10
      );

      records.push({
        recordId: `S${shiftIdx.toString().padStart(3, '0')}-${tmpl.id}`,
        shiftId: shiftIdx,
        seed,
        generatorVersion: GENERATOR_VERSION,
        jobTemplateId: tmpl.id,
        processType: tmpl.processType,
        machineGroup: tmpl.machine,
        batchSize,
        nominalMinPerUnit,
        setupMinutes,
        complexityFactor,
        actualMinutes,
        split,
      });
    }
  }

  return records;
}

// Pure-TypeScript CART Regression Tree
interface TreeNode {
  leafValue?: number;
  featureIndex?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
}

function mean(vals: number[]): number {
  if (vals.length === 0) return 0;
  let s = 0;
  for (const v of vals) s += v;
  return s / vals.length;
}

function buildRegressionTree(
  X: number[][],
  y: number[],
  indices: number[],
  depth: number,
  maxDepth: number,
  minSamplesLeaf: number,
  mtry: number,
  rng: () => number
): TreeNode {
  if (depth >= maxDepth || indices.length < minSamplesLeaf * 2) {
    return { leafValue: mean(indices.map((i) => y[i])) };
  }

  const nFeatures = X[0].length;
  // Sample mtry candidate features without replacement
  const featPool = Array.from({ length: nFeatures }, (_, i) => i);
  for (let i = featPool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [featPool[i], featPool[j]] = [featPool[j], featPool[i]];
  }
  const candidateFeats = featPool.slice(0, mtry);

  let totalSum = 0;
  for (const idx of indices) totalSum += y[idx];

  let bestFeature = -1;
  let bestThreshold = 0;
  let bestScore = -Infinity; // maximize sumLeft^2/nLeft + sumRight^2/nRight

  for (const f of candidateFeats) {
    const sorted = [...indices].sort((a, b) => X[a][f] - X[b][f]);
    let leftSum = 0;
    let leftCount = 0;

    for (let k = 0; k < sorted.length - 1; k++) {
      const idx = sorted[k];
      const nextIdx = sorted[k + 1];
      leftSum += y[idx];
      leftCount += 1;
      const rightCount = sorted.length - leftCount;

      if (leftCount < minSamplesLeaf || rightCount < minSamplesLeaf) continue;
      if (X[idx][f] === X[nextIdx][f]) continue;

      const rightSum = totalSum - leftSum;
      const score = (leftSum * leftSum) / leftCount + (rightSum * rightSum) / rightCount;
      if (score > bestScore) {
        bestScore = score;
        bestFeature = f;
        bestThreshold = (X[idx][f] + X[nextIdx][f]) / 2;
      }
    }
  }

  if (bestFeature === -1) {
    return { leafValue: totalSum / indices.length };
  }

  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (const idx of indices) {
    if (X[idx][bestFeature] <= bestThreshold) leftIdx.push(idx);
    else rightIdx.push(idx);
  }

  return {
    featureIndex: bestFeature,
    threshold: bestThreshold,
    left: buildRegressionTree(X, y, leftIdx, depth + 1, maxDepth, minSamplesLeaf, mtry, rng),
    right: buildRegressionTree(X, y, rightIdx, depth + 1, maxDepth, minSamplesLeaf, mtry, rng),
  };
}

function predictTree(node: TreeNode, x: number[]): number {
  if (node.leafValue !== undefined) return node.leafValue;
  if (x[node.featureIndex!] <= node.threshold!) {
    return predictTree(node.left!, x);
  }
  return predictTree(node.right!, x);
}

interface TrainedRandomForest {
  trees: TreeNode[];
  nTrees: number;
  maxDepth: number;
  minSamplesLeaf: number;
  processMedians: Record<ProcessType, number>;
  residualBuffer90Min: number;
  evaluation: MlEvaluationResult;
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 60;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function computeQuantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (s[base + 1] !== undefined) {
    return s[base] + rest * (s[base + 1] - s[base]);
  }
  return s[base];
}

function calcMaeRmse(preds: number[], actuals: number[]): { mae: number; rmse: number } {
  if (preds.length === 0) return { mae: 0, rmse: 0 };
  let absErr = 0;
  let sqErr = 0;
  for (let i = 0; i < preds.length; i++) {
    const err = actuals[i] - preds[i];
    absErr += Math.abs(err);
    sqErr += err * err;
  }
  return {
    mae: round2(absErr / preds.length),
    rmse: round2(Math.sqrt(sqErr / preds.length)),
  };
}

function fitRandomForest(
  X: number[][],
  y: number[],
  nTrees: number,
  maxDepth: number,
  minSamplesLeaf: number,
  seed: number
): TreeNode[] {
  const rng = createRng(seed);
  const trees: TreeNode[] = [];
  const n = X.length;
  const mtry = Math.max(3, Math.floor(Math.sqrt(X[0].length)) + 1);

  for (let t = 0; t < nTrees; t++) {
    const bootstrapIdx: number[] = [];
    for (let i = 0; i < n; i++) {
      bootstrapIdx.push(Math.floor(rng() * n));
    }
    trees.push(buildRegressionTree(X, y, bootstrapIdx, 0, maxDepth, minSamplesLeaf, mtry, rng));
  }
  return trees;
}

function predictForest(trees: TreeNode[], x: number[]): number {
  let sum = 0;
  for (const tree of trees) sum += predictTree(tree, x);
  return Math.max(1, sum / trees.length);
}

/**
 * Simulates held-out shift execution under realized synthetic durations.
 * Execution rule (Page 10): overrun jobs retain their machine, eligible later jobs wait,
 * and resource checks are repeated at slot boundaries.
 */
function simulateHeldOutShifts(
  testRecords: SyntheticJobRecord[],
  rfTrees: TreeNode[],
  buffer90Min: number,
  processMedians: Record<ProcessType, number>
): HeldOutShiftComparison {
  const byShift = new Map<number, SyntheticJobRecord[]>();
  for (const r of testRecords) {
    const list = byShift.get(r.shiftId) ?? [];
    list.push(r);
    byShift.set(r.shiftId, list);
  }

  const runPolicy = (useLearned: boolean) => {
    let totalJobs = 0;
    let onTimeJobs = 0;
    let totalLateMin = 0;
    let totalCost = 0;
    let totalCompleted = 0;
    let shiftCount = 0;

    for (const [, recs] of byShift.entries()) {
      shiftCount += 1;
      const recByJob = new Map(recs.map((r) => [r.jobTemplateId, r]));
      const resources = createPresetResources('C');

      // Planned slots per job
      const plannedSlots: Record<string, number> = {};
      const realizedSlots: Record<string, number> = {};
      for (const tmpl of DEFAULT_FIXTURE_JOBS) {
        const rec = recByJob.get(tmpl.id);
        if (!rec) {
          plannedSlots[tmpl.id] = Math.ceil(tmpl.nominalHours * 2);
          realizedSlots[tmpl.id] = Math.ceil(tmpl.nominalHours * 2);
          continue;
        }
        const predMin = useLearned
          ? predictForest(rfTrees, encodeFeatures(rec)) + buffer90Min
          : processMedians[rec.processType];
        plannedSlots[tmpl.id] = Math.max(1, Math.ceil(predMin / 30));
        realizedSlots[tmpl.id] = Math.max(1, Math.ceil(rec.actualMinutes / 30));
      }

      // Simulate slot-by-slot execution with overrun retention & resource caps
      const progress: Record<string, number> = {};
      const completedEndSlot: Record<string, number> = {};
      const machineHolder: Record<string, string | null> = { M1: null, M2: null, M3: null, M4: null };
      for (const j of DEFAULT_FIXTURE_JOBS) progress[j.id] = 0;

      for (let t = 0; t < 16; t++) {
        const solar = resources.solarProfileKw[t] ?? 0;
        const gridCap = RESTRICTED_GRID_SLOT_KW[t] ?? 16;
        const genCap = resources.generatorCapacityKw;
        const slotMax = solar + gridCap + genCap;
        let usedPower = 0;

        // Release completed machines
        for (const m of MACHINE_ORDER) {
          const holder = machineHolder[m];
          if (holder && progress[holder] >= realizedSlots[holder]) {
            machineHolder[m] = null;
          }
        }

        // Continue overrun jobs holding machines first
        for (const m of MACHINE_ORDER) {
          const holder = machineHolder[m];
          if (holder) {
            const job = DEFAULT_FIXTURE_JOBS.find((j) => j.id === holder)!;
            if (usedPower + job.powerKw <= slotMax) {
              usedPower += job.powerKw;
              progress[holder] += 1;
              if (progress[holder] >= realizedSlots[holder]) {
                completedEndSlot[holder] = t + 1;
                machineHolder[m] = null;
              }
            }
          }
        }

        // Start eligible jobs ordered by due time
        const eligible = DEFAULT_FIXTURE_JOBS.filter((j) => {
          if (progress[j.id] >= realizedSlots[j.id]) return false;
          if (machineHolder[j.machine] !== null) return false;
          if (j.predecessorId && completedEndSlot[j.predecessorId] === undefined) return false;
          if (j.predecessorId && completedEndSlot[j.predecessorId] > t) return false;
          return true;
        }).sort((a, b) => timeStringToSlotBoundary(a.dueTime) - timeStringToSlotBoundary(b.dueTime));

        for (const job of eligible) {
          if (machineHolder[job.machine] !== null) continue;
          if (usedPower + job.powerKw <= slotMax) {
            // Check planned slack / remaining horizon
            if (t + plannedSlots[job.id] <= 16 || job.interruptible) {
              machineHolder[job.machine] = job.id;
              usedPower += job.powerKw;
              progress[job.id] += 1;
              if (progress[job.id] >= realizedSlots[job.id]) {
                completedEndSlot[job.id] = t + 1;
                machineHolder[job.machine] = null;
              }
            }
          }
        }

        const sUsed = Math.min(usedPower, solar);
        const rem = usedPower - sUsed;
        const gUsed = Math.min(rem, gridCap);
        const genUsed = Math.max(0, rem - gUsed);
        totalCost += gUsed * 0.5 * resources.gridTariffBdtPerKwh;
        if (genUsed > 0) {
          const fuel = 0.5 * 0.5 + 0.25 * (genUsed * 0.5);
          totalCost += fuel * resources.generatorFuelPriceBdtPerL;
        }
      }

      for (const job of DEFAULT_FIXTURE_JOBS) {
        totalJobs += 1;
        const endSlot = completedEndSlot[job.id];
        const dueSlot = timeStringToSlotBoundary(job.dueTime);
        if (endSlot !== undefined) {
          totalCompleted += 1;
          if (endSlot <= dueSlot) {
            onTimeJobs += 1;
          } else {
            totalLateMin += (endSlot - dueSlot) * 30;
          }
        }
      }
    }

    return {
      shiftCount: shiftCount || 1,
      onTimeRatePct: round2((onTimeJobs / Math.max(1, totalJobs)) * 100),
      meanLateMinutes: round2(totalLateMin / Math.max(1, shiftCount)),
      meanCostBdt: round2(totalCost / Math.max(1, shiftCount)),
      meanCompletedJobs: round2(totalCompleted / Math.max(1, shiftCount)),
    };
  };

  const learned = runPolicy(true);
  const medianRes = runPolicy(false);

  return {
    shiftsEvaluated: learned.shiftCount,
    learnedOnTimeRatePct: learned.onTimeRatePct,
    medianOnTimeRatePct: medianRes.onTimeRatePct,
    learnedMeanLateMinutes: learned.meanLateMinutes,
    medianMeanLateMinutes: medianRes.meanLateMinutes,
    learnedMeanCostBdt: learned.meanCostBdt,
    medianMeanCostBdt: medianRes.meanCostBdt,
    learnedMeanCompletedJobs: learned.meanCompletedJobs,
    medianMeanCompletedJobs: medianRes.meanCompletedJobs,
  };
}

let cachedModel: TrainedRandomForest | null = null;

export function getTrainedDurationModel(): TrainedRandomForest {
  if (cachedModel) return cachedModel;

  const allRecords = generateSyntheticDataset(20260710);
  const train = allRecords.filter((r) => r.split === 'train');
  const val = allRecords.filter((r) => r.split === 'val');
  const test = allRecords.filter((r) => r.split === 'test');
  const stress = allRecords.filter((r) => r.split === 'stress');

  // Fit process-median baseline on training data ONLY
  const processMedians: Record<ProcessType, number> = {
    cutting: 60,
    sewing: 120,
    finishing: 60,
    press_pack: 60,
  };
  for (const p of PROCESS_ORDER) {
    processMedians[p] = round2(
      computeMedian(train.filter((r) => r.processType === p).map((r) => r.actualMinutes))
    );
  }

  const XTrain = train.map(encodeFeatures);
  const yTrain = train.map((r) => r.actualMinutes);
  const XVal = val.map(encodeFeatures);
  const yVal = val.map((r) => r.actualMinutes);
  const XTest = test.map(encodeFeatures);
  const yTest = test.map((r) => r.actualMinutes);
  const XStress = stress.map(encodeFeatures);
  const yStress = stress.map((r) => r.actualMinutes);

  // Small validation grid search over maxDepth and minSamplesLeaf (test set untouched!)
  const depthGrid = [4, 6, 8];
  const leafGrid = [3, 6, 10];
  let bestDepth = 6;
  let bestLeaf = 5;
  let bestValRmse = Infinity;
  let bestTrees: TreeNode[] = [];
  const nTrees = 24;

  for (const d of depthGrid) {
    for (const l of leafGrid) {
      const trees = fitRandomForest(XTrain, yTrain, nTrees, d, l, 9910 + d * 100 + l);
      const valPreds = XVal.map((x) => predictForest(trees, x));
      const { rmse } = calcMaeRmse(valPreds, yVal);
      if (rmse < bestValRmse) {
        bestValRmse = rmse;
        bestDepth = d;
        bestLeaf = l;
        bestTrees = trees;
      }
    }
  }

  const trainPreds = XTrain.map((x) => predictForest(bestTrees, x));
  const valPreds = XVal.map((x) => predictForest(bestTrees, x));
  const testPreds = XTest.map((x) => predictForest(bestTrees, x));
  const stressPreds = XStress.map((x) => predictForest(bestTrees, x));

  // Residual-based planning buffer: non-negative 90th percentile of validation underestimation
  const valResiduals = yVal.map((actual, i) => Math.max(0, actual - valPreds[i]));
  const residualBuffer90Min = round2(Math.max(0, computeQuantile(valResiduals, 0.9)));

  const trainMetrics = calcMaeRmse(trainPreds, yTrain);
  const valMetrics = calcMaeRmse(valPreds, yVal);
  const testMetrics = calcMaeRmse(testPreds, yTest);
  const stressMetrics = calcMaeRmse(stressPreds, yStress);

  const valMedPreds = val.map((r) => processMedians[r.processType]);
  const testMedPreds = test.map((r) => processMedians[r.processType]);
  const stressMedPreds = stress.map((r) => processMedians[r.processType]);

  const valMedMetrics = calcMaeRmse(valMedPreds, yVal);
  const testMedMetrics = calcMaeRmse(testMedPreds, yTest);
  const stressMedMetrics = calcMaeRmse(stressMedPreds, yStress);

  // Empirical held-out buffer coverage on untouched test set
  let coveredCount = 0;
  for (let i = 0; i < test.length; i++) {
    if (yTest[i] <= testPreds[i] + residualBuffer90Min) coveredCount += 1;
  }
  const bufferCoverageTestPct = round2((coveredCount / test.length) * 100);

  const perProcessErrors: ProcessErrorBreakdown[] = PROCESS_ORDER.map((proc) => {
    const idxs = test.map((r, i) => (r.processType === proc ? i : -1)).filter((i) => i >= 0);
    const rfM = calcMaeRmse(
      idxs.map((i) => testPreds[i]),
      idxs.map((i) => yTest[i])
    );
    const medM = calcMaeRmse(
      idxs.map((i) => testMedPreds[i]),
      idxs.map((i) => yTest[i])
    );
    return {
      processType: proc,
      count: idxs.length,
      rfMaeMin: rfM.mae,
      rfRmseMin: rfM.rmse,
      medianMaeMin: medM.mae,
      medianRmseMin: medM.rmse,
    };
  });

  const heldOutScheduling = simulateHeldOutShifts(
    test,
    bestTrees,
    residualBuffer90Min,
    processMedians
  );

  const evaluation: MlEvaluationResult = {
    modelVersion: MODEL_VERSION,
    generatorVersion: GENERATOR_VERSION,
    totalRecords: train.length + val.length + test.length,
    totalShifts: 200,
    splitCounts: {
      trainRecords: train.length,
      valRecords: val.length,
      testRecords: test.length,
      stressRecords: stress.length,
      trainShiftRange: 'Shifts 1–120 (60%)',
      valShiftRange: 'Shifts 121–160 (20%)',
      testShiftRange: 'Shifts 161–200 (20%)',
    },
    selectedHyperparams: {
      nTrees,
      maxDepth: bestDepth,
      minSamplesLeaf: bestLeaf,
    },
    validationResidualBuffer90Min: residualBuffer90Min,
    rfMetrics: {
      trainMaeMin: trainMetrics.mae,
      trainRmseMin: trainMetrics.rmse,
      valMaeMin: valMetrics.mae,
      valRmseMin: valMetrics.rmse,
      testMaeMin: testMetrics.mae,
      testRmseMin: testMetrics.rmse,
      stressMaeMin: stressMetrics.mae,
      stressRmseMin: stressMetrics.rmse,
    },
    medianBaselineMetrics: {
      valMaeMin: valMedMetrics.mae,
      valRmseMin: valMedMetrics.rmse,
      testMaeMin: testMedMetrics.mae,
      testRmseMin: testMedMetrics.rmse,
      stressMaeMin: stressMedMetrics.mae,
      stressRmseMin: stressMedMetrics.rmse,
    },
    bufferCoverageTestPct,
    meanExtraReservedMinutes: residualBuffer90Min,
    perProcessErrors,
    heldOutScheduling,
  };

  cachedModel = {
    trees: bestTrees,
    nTrees,
    maxDepth: bestDepth,
    minSamplesLeaf: bestLeaf,
    processMedians,
    residualBuffer90Min,
    evaluation,
  };

  return cachedModel;
}

export function checkSupportedInputRange(job: {
  batchSize: number;
  nominalMinPerUnit: number;
  setupMinutes: number;
  complexityFactor: number;
}): string | null {
  const issues: string[] = [];
  if (
    job.batchSize < SUPPORTED_RANGES.batchSize.min ||
    job.batchSize > SUPPORTED_RANGES.batchSize.max
  ) {
    issues.push(
      `batchSize ${job.batchSize} outside [${SUPPORTED_RANGES.batchSize.min}, ${SUPPORTED_RANGES.batchSize.max}]`
    );
  }
  if (
    job.complexityFactor < SUPPORTED_RANGES.complexityFactor.min ||
    job.complexityFactor > SUPPORTED_RANGES.complexityFactor.max
  ) {
    issues.push(
      `complexityFactor ${job.complexityFactor} outside [${SUPPORTED_RANGES.complexityFactor.min}, ${SUPPORTED_RANGES.complexityFactor.max}]`
    );
  }
  if (
    job.nominalMinPerUnit < SUPPORTED_RANGES.nominalMinPerUnit.min ||
    job.nominalMinPerUnit > SUPPORTED_RANGES.nominalMinPerUnit.max
  ) {
    issues.push(
      `nominalMinPerUnit ${job.nominalMinPerUnit} outside [${SUPPORTED_RANGES.nominalMinPerUnit.min}, ${SUPPORTED_RANGES.nominalMinPerUnit.max}]`
    );
  }
  if (
    job.setupMinutes < SUPPORTED_RANGES.setupMinutes.min ||
    job.setupMinutes > SUPPORTED_RANGES.setupMinutes.max
  ) {
    issues.push(
      `setupMinutes ${job.setupMinutes} outside [${SUPPORTED_RANGES.setupMinutes.min}, ${SUPPORTED_RANGES.setupMinutes.max}]`
    );
  }
  return issues.length > 0
    ? `Out-of-range inputs (${issues.join('; ')}): manual review duration applied as fallback.`
    : null;
}

export function estimateJobDuration(
  job: JobSpec,
  mode: DurationMode
): DurationEstimateItem {
  const model = getTrainedDurationModel();
  const nominalMinutes = Math.round(job.nominalHours * 60);
  const manualFallbackMin =
    job.manualOverrideHours && job.manualOverrideHours > 0
      ? Math.round(job.manualOverrideHours * 60)
      : nominalMinutes;

  const fallbackReason = checkSupportedInputRange(job);
  const outOfRangeWarning = fallbackReason !== null;

  const features = encodeFeatures({
    processType: job.processType,
    machineGroup: job.machine,
    batchSize: job.batchSize,
    nominalMinPerUnit: job.nominalMinPerUnit,
    setupMinutes: job.setupMinutes,
    complexityFactor: job.complexityFactor,
  });

  const rawPredictionMin = round2(predictForest(model.trees, features));
  const bufferMin = model.residualBuffer90Min;
  const bufferedPredictionMin = round2(rawPredictionMin + bufferMin);

  let appliedMinutes: number;
  if (mode === 'nominal') {
    appliedMinutes = manualFallbackMin;
  } else if (outOfRangeWarning) {
    // Require reviewed manual duration fallback when outside supported training range (Page 12 & FR-07)
    appliedMinutes = manualFallbackMin;
  } else if (mode === 'ai_raw') {
    appliedMinutes = rawPredictionMin;
  } else {
    appliedMinutes = bufferedPredictionMin;
  }

  const appliedSlots = Math.max(1, Math.ceil(appliedMinutes / 30));

  return {
    jobId: job.id,
    jobName: job.name,
    processType: job.processType,
    machine: job.machine,
    nominalMinutes,
    rawPredictionMin,
    bufferMin,
    bufferedPredictionMin,
    appliedMinutes,
    appliedSlots,
    manualFallbackMin,
    outOfRangeWarning,
    fallbackReason,
    modelVersion: model.evaluation.modelVersion,
  };
}

export function estimateAllJobDurations(
  jobs: JobSpec[],
  mode: DurationMode
): DurationEstimateItem[] {
  return jobs.map((j) => estimateJobDuration(j, mode));
}
