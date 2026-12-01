export type MachineGroup = 'M1' | 'M2' | 'M3' | 'M4';
export type ProcessType = 'cutting' | 'sewing' | 'finishing' | 'press_pack';
export type UserRole = 'administrator' | 'planner' | 'reviewer';
export type SolverStatus = 'optimal' | 'feasible' | 'infeasible' | 'invalid' | 'unknown';
export type AlternativeKey = 'reference' | 'baseline' | 'cost' | 'deadline' | 'production';
export type DurationMode = 'nominal' | 'ai_raw' | 'ai_buffered';
export type DeliveryRiskLabel = 'late or unfinished' | 'tight' | 'buffered';
export type PresetKey = 'A' | 'B' | 'C' | 'custom';

export interface JobSpec {
  id: string;
  name: string;
  processType: ProcessType;
  machine: MachineGroup;
  powerKw: number;
  nominalHours: number;
  predecessorId: string | null;
  dueTime: string; // HH:MM within 08:00..16:00
  priority: number; // e.g., 3 (high) or 2 (standard)
  interruptible: boolean;
  batchSize: number;
  nominalMinPerUnit: number;
  setupMinutes: number;
  complexityFactor: number;
  manualOverrideHours?: number | null;
}

export interface ResourceConfig {
  gridCapacityKw: number[]; // length 16
  gridTariffBdtPerKwh: number;
  gridBudgetKwh: number | null;
  generatorEnabled: boolean;
  generatorCapacityKw: number;
  generatorIdleLPerHour: number;
  generatorLoadLPerKwh: number;
  generatorFuelPriceBdtPerL: number;
  generatorTankBudgetL: number;
  solarEnabled: boolean;
  solarProfileKw: number[]; // length 16
  batteryEnabled: boolean;
  batteryCapacityKwh: number;
  batteryMinSocKwh: number;
  batteryInitialSocKwh: number;
  batteryFinalMinSocKwh: number;
  batteryMaxPowerKw: number;
  batteryEfficiency: number;
  batteryCyclingCostBdtPerKwh: number;
}

export interface ServiceRequirements {
  mandatoryJobIds: string[];
  minCompletedJobs: number;
}

export interface SlotDispatch {
  slotIndex: number;
  timeLabel: string;
  demandKw: number;
  gridKw: number;
  generatorKw: number;
  solarAvailableKw: number;
  solarUsedKw: number;
  solarCurtailedKw: number;
  batteryChargeKw: number;
  batteryDischargeKw: number;
  batterySocStartKwh: number;
  batterySocEndKwh: number;
  unservedKw: number;
  activeJobIds: string[];
}

export interface JobOutcome {
  jobId: string;
  name: string;
  machine: MachineGroup;
  powerKw: number;
  admitted: boolean;
  activeSlots: number[];
  startTime: string | null;
  endTime: string | null;
  dueTime: string;
  dueSlot: number;
  requiredSlots: number;
  requiredHours: number;
  completedHours: number;
  remainingHours: number;
  isOnTime: boolean;
  lateMinutes: number;
  slackSlots: number | null;
  deliveryRisk: DeliveryRiskLabel;
  overdueFlag: boolean;
  priority: number;
  interruptible: boolean;
  predecessorId: string | null;
}

export interface EightMetrics {
  productionCompletionRatePct: number;
  completedOperationsCount: number;
  totalOperationsCount: number;
  completedFinalLotsCount: number; // J7 & J8 out of 2
  deadlineViolationsCount: number;
  totalLateMinutes: number;
  unfinishedOverdueCount: number;
  modeledOperatingCostBdt: number;
  gridCostBdt: number;
  generatorCostBdt: number;
  batteryCyclingCostBdt: number;
  gridEnergyKwh: number;
  generatorEnergyKwh: number;
  solarUsedEnergyKwh: number;
  solarCurtailedEnergyKwh: number;
  batteryChargedKwh: number;
  batteryDischargedKwh: number;
  generatorFuelLiters: number;
  tankBudgetLiters: number;
  tankBudgetUtilizationPct: number;
  peakGridDemandKw: number;
  unservedElectricityKwh: number;
  shiftedEnergyKwh: number;
  unfinishedWorkEnergyKwh: number;
  scheduleFeasibilityPass: boolean;
}

export interface VerificationCheckItem {
  name: string;
  passed: boolean;
  detail: string;
}

export interface VerificationReport {
  pass: boolean;
  checks: VerificationCheckItem[];
  violations: string[];
}

export interface PlanCandidate {
  key: AlternativeKey;
  label: string;
  objectiveDescription: string;
  status: SolverStatus;
  solveTimeMs: number;
  diagnostics: string[];
  slots: SlotDispatch[];
  jobOutcomes: JobOutcome[];
  metrics: EightMetrics;
  verification: VerificationReport;
}

export interface DurationEstimateItem {
  jobId: string;
  jobName: string;
  processType: ProcessType;
  machine: MachineGroup;
  nominalMinutes: number;
  rawPredictionMin: number;
  bufferMin: number;
  bufferedPredictionMin: number;
  appliedMinutes: number;
  appliedSlots: number;
  manualFallbackMin: number;
  outOfRangeWarning: boolean;
  fallbackReason: string | null;
  modelVersion: string;
}

export interface ScenarioComparisonRequest {
  scenarioName: string;
  presetKey: PresetKey;
  jobs: JobSpec[];
  resources: ResourceConfig;
  serviceReq: ServiceRequirements;
  durationMode: DurationMode;
  solverBudgetMs?: number;
}

export interface ScenarioComparisonResult {
  scenarioName: string;
  presetKey: PresetKey;
  durationMode: DurationMode;
  modelVersion: string;
  totalSolveTimeMs: number;
  durationEstimates: DurationEstimateItem[];
  resources: ResourceConfig;
  serviceReq: ServiceRequirements;
  candidates: Record<AlternativeKey, PlanCandidate>;
  generatedAtIso: string;
}

export interface CsvValidationError {
  row: number;
  field: string;
  message: string;
}

export interface ProcessErrorBreakdown {
  processType: ProcessType;
  count: number;
  rfMaeMin: number;
  rfRmseMin: number;
  medianMaeMin: number;
  medianRmseMin: number;
}

export interface HeldOutShiftComparison {
  shiftsEvaluated: number;
  learnedOnTimeRatePct: number;
  medianOnTimeRatePct: number;
  learnedMeanLateMinutes: number;
  medianMeanLateMinutes: number;
  learnedMeanCostBdt: number;
  medianMeanCostBdt: number;
  learnedMeanCompletedJobs: number;
  medianMeanCompletedJobs: number;
}

export interface MlEvaluationResult {
  modelVersion: string;
  generatorVersion: string;
  totalRecords: number;
  totalShifts: number;
  splitCounts: {
    trainRecords: number;
    valRecords: number;
    testRecords: number;
    stressRecords: number;
    trainShiftRange: string;
    valShiftRange: string;
    testShiftRange: string;
  };
  selectedHyperparams: {
    nTrees: number;
    maxDepth: number;
    minSamplesLeaf: number;
  };
  validationResidualBuffer90Min: number;
  rfMetrics: {
    trainMaeMin: number;
    trainRmseMin: number;
    valMaeMin: number;
    valRmseMin: number;
    testMaeMin: number;
    testRmseMin: number;
    stressMaeMin: number;
    stressRmseMin: number;
  };
  medianBaselineMetrics: {
    valMaeMin: number;
    valRmseMin: number;
    testMaeMin: number;
    testRmseMin: number;
    stressMaeMin: number;
    stressRmseMin: number;
  };
  bufferCoverageTestPct: number;
  meanExtraReservedMinutes: number;
  perProcessErrors: ProcessErrorBreakdown[];
  heldOutScheduling: HeldOutShiftComparison;
}
