import type {
  JobSpec,
  PresetKey,
  ResourceConfig,
  ServiceRequirements,
} from '../types/powerflex';

export const SLOT_COUNT = 16;
export const SLOT_DURATION_HOURS = 0.5;
export const SHIFT_START_MINUTES = 8 * 60; // 08:00

export const SLOT_LABELS: string[] = Array.from({ length: SLOT_COUNT }, (_, i) => {
  const startMin = SHIFT_START_MINUTES + i * 30;
  const endMin = startMin + 30;
  return `${formatMinutes(startMin)}–${formatMinutes(endMin)}`;
});

export function formatMinutes(totalMinutes: number): string {
  const hh = Math.floor(totalMinutes / 60)
    .toString()
    .padStart(2, '0');
  const mm = (totalMinutes % 60).toString().padStart(2, '0');
  return `${hh}:${mm}`;
}

export function timeStringToSlotBoundary(timeStr: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return -1;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || (mm !== 0 && mm !== 30)) return -1;
  const total = hh * 60 + mm;
  const offset = total - SHIFT_START_MINUTES;
  if (offset < 0 || offset > SLOT_COUNT * 30) return -1;
  return offset / 30;
}

export function slotToStartTime(slotIndex: number): string {
  return formatMinutes(SHIFT_START_MINUTES + slotIndex * 30);
}

export function slotToEndTime(slotIndex: number): string {
  return formatMinutes(SHIFT_START_MINUTES + (slotIndex + 1) * 30);
}

// 8 hourly solar values from 08:00: 0, 1, 3, 4, 4, 3, 1, 0 kW
export const DEFAULT_SOLAR_HOURLY_KW = [0, 1, 3, 4, 4, 3, 1, 0];
export const DEFAULT_SOLAR_SLOT_KW: number[] = DEFAULT_SOLAR_HOURLY_KW.flatMap((kw) => [kw, kw]);

export const NORMAL_GRID_SLOT_KW: number[] = Array(SLOT_COUNT).fill(16);

// Restricted grid: 8 kW from 10:00 to 14:00 (slots 4..11), 16 kW otherwise
export const RESTRICTED_GRID_SLOT_KW: number[] = Array.from({ length: SLOT_COUNT }, (_, idx) =>
  idx >= 4 && idx < 12 ? 8 : 16
);

export const DEFAULT_FIXTURE_JOBS: JobSpec[] = [
  {
    id: 'J1',
    name: 'Lot A cutting',
    processType: 'cutting',
    machine: 'M1',
    powerKw: 5,
    nominalHours: 1,
    predecessorId: null,
    dueTime: '10:00',
    priority: 3,
    interruptible: false,
    batchSize: 100,
    nominalMinPerUnit: 0.45,
    setupMinutes: 10,
    complexityFactor: 1.0,
  },
  {
    id: 'J2',
    name: 'Lot B cutting',
    processType: 'cutting',
    machine: 'M1',
    powerKw: 5,
    nominalHours: 1,
    predecessorId: null,
    dueTime: '11:00',
    priority: 2,
    interruptible: false,
    batchSize: 100,
    nominalMinPerUnit: 0.45,
    setupMinutes: 10,
    complexityFactor: 1.0,
  },
  {
    id: 'J3',
    name: 'Lot A sewing',
    processType: 'sewing',
    machine: 'M2',
    powerKw: 8,
    nominalHours: 2,
    predecessorId: 'J1',
    dueTime: '12:00',
    priority: 3,
    interruptible: true,
    batchSize: 100,
    nominalMinPerUnit: 0.95,
    setupMinutes: 15,
    complexityFactor: 1.05,
  },
  {
    id: 'J4',
    name: 'Lot B sewing',
    processType: 'sewing',
    machine: 'M2',
    powerKw: 8,
    nominalHours: 2,
    predecessorId: 'J2',
    dueTime: '14:00',
    priority: 2,
    interruptible: true,
    batchSize: 100,
    nominalMinPerUnit: 0.95,
    setupMinutes: 15,
    complexityFactor: 1.05,
  },
  {
    id: 'J5',
    name: 'Lot A finishing',
    processType: 'finishing',
    machine: 'M3',
    powerKw: 6,
    nominalHours: 1,
    predecessorId: 'J3',
    dueTime: '13:00',
    priority: 3,
    interruptible: false,
    batchSize: 100,
    nominalMinPerUnit: 0.45,
    setupMinutes: 10,
    complexityFactor: 1.0,
  },
  {
    id: 'J6',
    name: 'Lot B finishing',
    processType: 'finishing',
    machine: 'M3',
    powerKw: 6,
    nominalHours: 1,
    predecessorId: 'J4',
    dueTime: '15:00',
    priority: 2,
    interruptible: false,
    batchSize: 100,
    nominalMinPerUnit: 0.45,
    setupMinutes: 10,
    complexityFactor: 1.0,
  },
  {
    id: 'J7',
    name: 'Lot A press/pack',
    processType: 'press_pack',
    machine: 'M4',
    powerKw: 4,
    nominalHours: 1,
    predecessorId: 'J5',
    dueTime: '14:00',
    priority: 3,
    interruptible: true,
    batchSize: 100,
    nominalMinPerUnit: 0.45,
    setupMinutes: 8,
    complexityFactor: 1.0,
  },
  {
    id: 'J8',
    name: 'Lot B press/pack',
    processType: 'press_pack',
    machine: 'M4',
    powerKw: 4,
    nominalHours: 1,
    predecessorId: 'J6',
    dueTime: '16:00',
    priority: 2,
    interruptible: true,
    batchSize: 100,
    nominalMinPerUnit: 0.45,
    setupMinutes: 8,
    complexityFactor: 1.0,
  },
];

// Documented nominal baseline timetable (Page 8 of proposal):
// J1: 08:00-09:00 [0,1], J2: 09:00-10:00 [2,3], J3: 09:00-11:00 [2,3,4,5],
// J4: 11:00-13:00 [6,7,8,9], J5: 11:00-12:00 [6,7], J6: 13:00-14:00 [10,11],
// J7: 12:00-13:00 [8,9], J8: 14:00-15:00 [12,13]
export const DOCUMENTED_REFERENCE_SLOTS: Record<string, number[]> = {
  J1: [0, 1],
  J2: [2, 3],
  J3: [2, 3, 4, 5],
  J4: [6, 7, 8, 9],
  J5: [6, 7],
  J6: [10, 11],
  J7: [8, 9],
  J8: [12, 13],
};

export const DEFAULT_SERVICE_REQUIREMENTS: ServiceRequirements = {
  mandatoryJobIds: ['J1', 'J2'],
  minCompletedJobs: 4,
};

export function createPresetResources(
  preset: PresetKey,
  options?: { batteryEnabled?: boolean; gridCapMultiplier?: number; gridBudgetKwh?: number | null }
): ResourceConfig {
  const multiplier = options?.gridCapMultiplier ?? 1;
  const baseGrid = preset === 'A' ? NORMAL_GRID_SLOT_KW : RESTRICTED_GRID_SLOT_KW;
  const gridCapacityKw = baseGrid.map((v) => Math.round(v * multiplier * 100) / 100);

  return {
    gridCapacityKw,
    gridTariffBdtPerKwh: 10,
    gridBudgetKwh: options?.gridBudgetKwh ?? null,
    generatorEnabled: preset === 'C',
    generatorCapacityKw: 8,
    generatorIdleLPerHour: 0.5,
    generatorLoadLPerKwh: 0.25,
    generatorFuelPriceBdtPerL: 110,
    generatorTankBudgetL: 20,
    solarEnabled: preset === 'C',
    solarProfileKw: [...DEFAULT_SOLAR_SLOT_KW],
    batteryEnabled: options?.batteryEnabled ?? false,
    batteryCapacityKwh: 4,
    batteryMinSocKwh: 0.5,
    batteryInitialSocKwh: 2,
    batteryFinalMinSocKwh: 2,
    batteryMaxPowerKw: 2,
    batteryEfficiency: 0.95,
    batteryCyclingCostBdtPerKwh: 1,
  };
}
