import type {
  CsvValidationError,
  JobSpec,
  MachineGroup,
  ProcessType,
  ScenarioComparisonResult,
} from '../types/powerflex';
import { timeStringToSlotBoundary } from './fixtures';

const VALID_MACHINES: MachineGroup[] = ['M1', 'M2', 'M3', 'M4'];
const VALID_PROCESSES: ProcessType[] = ['cutting', 'sewing', 'finishing', 'press_pack'];

const REQUIRED_HEADERS = [
  'id',
  'name',
  'processType',
  'machine',
  'powerKw',
  'nominalHours',
  'predecessorId',
  'dueTime',
  'priority',
  'interruptible',
];

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseAndValidateJobsCsv(csvText: string): {
  valid: boolean;
  jobs: JobSpec[];
  errors: CsvValidationError[];
} {
  const errors: CsvValidationError[] = [];
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      valid: false,
      jobs: [],
      errors: [{ row: 1, field: 'csv', message: 'CSV must contain a header row and at least 1 job row.' }],
    };
  }

  const headers = parseCsvLine(lines[0]);
  const colIndex = new Map<string, number>();
  headers.forEach((h, idx) => colIndex.set(h, idx));

  for (const req of REQUIRED_HEADERS) {
    if (!colIndex.has(req)) {
      errors.push({ row: 1, field: req, message: `Missing required CSV column "${req}".` });
    }
  }
  if (errors.length > 0) {
    return { valid: false, jobs: [], errors };
  }

  if (lines.length - 1 > 8) {
    errors.push({
      row: 10,
      field: 'rows',
      message: `Prototype supports at most 8 jobs per shift (received ${lines.length - 1}).`,
    });
  }

  const jobs: JobSpec[] = [];
  const seenIds = new Set<string>();

  for (let r = 1; r < lines.length; r++) {
    const rowNum = r + 1;
    const cols = parseCsvLine(lines[r]);
    const get = (col: string) => {
      const idx = colIndex.get(col);
      return idx !== undefined ? (cols[idx] ?? '').trim() : '';
    };

    const id = get('id');
    const name = get('name');
    const processRaw = get('processType') as ProcessType;
    const machineRaw = get('machine') as MachineGroup;
    const powerKw = Number(get('powerKw'));
    const nominalHours = Number(get('nominalHours'));
    const predRaw = get('predecessorId');
    const predecessorId =
      !predRaw || predRaw.toLowerCase() === 'none' || predRaw === '-' ? null : predRaw;
    const dueTime = get('dueTime');
    const priority = Number(get('priority'));
    const intRaw = get('interruptible').toLowerCase();
    const interruptible = intRaw === 'true' || intRaw === 'yes' || intRaw === '1';

    const batchSizeRaw = get('batchSize');
    const batchSize = batchSizeRaw ? Number(batchSizeRaw) : 100;
    const minPerUnitRaw = get('nominalMinPerUnit');
    const nominalMinPerUnit = minPerUnitRaw
      ? Number(minPerUnitRaw)
      : Math.round(((nominalHours * 60 - 10) / Math.max(1, batchSize)) * 1000) / 1000;
    const setupRaw = get('setupMinutes');
    const setupMinutes = setupRaw ? Number(setupRaw) : 10;
    const compRaw = get('complexityFactor');
    const complexityFactor = compRaw ? Number(compRaw) : 1.0;

    if (!id) {
      errors.push({ row: rowNum, field: 'id', message: 'Job ID is required.' });
    } else if (seenIds.has(id)) {
      errors.push({ row: rowNum, field: 'id', message: `Duplicate job ID "${id}".` });
    } else {
      seenIds.add(id);
    }

    if (!name) {
      errors.push({ row: rowNum, field: 'name', message: 'Job name is required.' });
    }

    if (!VALID_PROCESSES.includes(processRaw)) {
      errors.push({
        row: rowNum,
        field: 'processType',
        message: `Invalid processType "${processRaw}". Allowed: ${VALID_PROCESSES.join(', ')}.`,
      });
    }

    if (!VALID_MACHINES.includes(machineRaw)) {
      errors.push({
        row: rowNum,
        field: 'machine',
        message: `Invalid or missing machine "${machineRaw}". Allowed: ${VALID_MACHINES.join(', ')}.`,
      });
    }

    if (!Number.isFinite(powerKw) || powerKw <= 0) {
      errors.push({
        row: rowNum,
        field: 'powerKw',
        message: `powerKw must be a positive number (got "${get('powerKw')}").`,
      });
    }

    if (!Number.isFinite(nominalHours) || nominalHours <= 0 || (nominalHours * 2) % 1 !== 0) {
      errors.push({
        row: rowNum,
        field: 'nominalHours',
        message: `nominalHours must be positive in 0.5 h increments (got "${get('nominalHours')}").`,
      });
    }

    if (timeStringToSlotBoundary(dueTime) < 0) {
      errors.push({
        row: rowNum,
        field: 'dueTime',
        message: `dueTime "${dueTime}" must be HH:MM on 30-min grid within 08:00–16:00.`,
      });
    }

    if (!Number.isFinite(priority) || priority < 1 || priority > 5) {
      errors.push({
        row: rowNum,
        field: 'priority',
        message: `priority must be between 1 and 5 (got "${get('priority')}").`,
      });
    }

    if (!Number.isFinite(batchSize) || batchSize <= 0) {
      errors.push({
        row: rowNum,
        field: 'batchSize',
        message: `batchSize must be positive.`,
      });
    }

    jobs.push({
      id,
      name,
      processType: processRaw,
      machine: machineRaw,
      powerKw,
      nominalHours,
      predecessorId,
      dueTime,
      priority,
      interruptible,
      batchSize,
      nominalMinPerUnit,
      setupMinutes,
      complexityFactor,
    });
  }

  // Validate predecessor existence and detect dependency cycles
  const idToRow = new Map<string, number>();
  const adj = new Map<string, string>();
  jobs.forEach((j, idx) => {
    idToRow.set(j.id, idx + 2);
    if (j.predecessorId) adj.set(j.id, j.predecessorId);
  });

  for (let i = 0; i < jobs.length; i++) {
    const j = jobs[i];
    const rowNum = i + 2;
    if (j.predecessorId && !idToRow.has(j.predecessorId)) {
      errors.push({
        row: rowNum,
        field: 'predecessorId',
        message: `Predecessor "${j.predecessorId}" does not exist in imported jobs.`,
      });
    }
  }

  const reportedCycle = new Set<string>();
  for (const j of jobs) {
    const visited = new Set<string>();
    let curr: string | undefined = j.id;
    while (curr) {
      if (visited.has(curr)) {
        if (!reportedCycle.has(curr)) {
          reportedCycle.add(curr);
          errors.push({
            row: idToRow.get(curr) ?? 2,
            field: 'predecessorId',
            message: `Cyclic dependency detected involving "${curr}".`,
          });
        }
        break;
      }
      visited.add(curr);
      curr = adj.get(curr);
    }
  }

  return {
    valid: errors.length === 0,
    jobs: errors.length === 0 ? jobs : [],
    errors,
  };
}

export function exportJobsToCsv(jobs: JobSpec[]): string {
  const header = [
    'id',
    'name',
    'processType',
    'machine',
    'powerKw',
    'nominalHours',
    'predecessorId',
    'dueTime',
    'priority',
    'interruptible',
    'batchSize',
    'nominalMinPerUnit',
    'setupMinutes',
    'complexityFactor',
  ].join(',');

  const rows = jobs.map((j) =>
    [
      j.id,
      `"${j.name.replace(/"/g, '""')}"`,
      j.processType,
      j.machine,
      j.powerKw,
      j.nominalHours,
      j.predecessorId ?? 'None',
      j.dueTime,
      j.priority,
      j.interruptible ? 'true' : 'false',
      j.batchSize,
      j.nominalMinPerUnit,
      j.setupMinutes,
      j.complexityFactor,
    ].join(',')
  );

  return [header, ...rows].join('\n');
}

export function exportComparisonResultToCsv(result: ScenarioComparisonResult): string {
  const lines: string[] = [];
  lines.push(`# PowerFlex Scenario Comparison Export`);
  lines.push(`Scenario,${result.scenarioName},Preset,${result.presetKey},DurationMode,${result.durationMode},ModelVersion,${result.modelVersion}`);
  lines.push('');

  lines.push('SECTION: ALTERNATIVE METRICS COMPARISON');
  lines.push(
    [
      'Alternative',
      'Label',
      'SolverStatus',
      'FeasibilityPass',
      'CompletionRatePct',
      'CompletedOps',
      'CompletedFinalLots_J7_J8',
      'DeadlineViolations',
      'TotalLateMinutes',
      'OperatingCostBDT',
      'GridEnergyKwh',
      'GeneratorEnergyKwh',
      'SolarUsedKwh',
      'GeneratorFuelLiters',
      'PeakGridDemandKw',
      'UnservedElectricityKwh',
      'ShiftedEnergyKwh',
      'UnfinishedWorkEnergyKwh',
    ].join(',')
  );

  for (const key of ['reference', 'baseline', 'cost', 'deadline', 'production'] as const) {
    const c = result.candidates[key];
    const m = c.metrics;
    lines.push(
      [
        c.key,
        `"${c.label}"`,
        c.status,
        m.scheduleFeasibilityPass ? 'PASS' : 'FAIL',
        m.productionCompletionRatePct,
        m.completedOperationsCount,
        m.completedFinalLotsCount,
        m.deadlineViolationsCount,
        m.totalLateMinutes,
        m.modeledOperatingCostBdt,
        m.gridEnergyKwh,
        m.generatorEnergyKwh,
        m.solarUsedEnergyKwh,
        m.generatorFuelLiters,
        m.peakGridDemandKw,
        m.unservedElectricityKwh,
        m.shiftedEnergyKwh,
        m.unfinishedWorkEnergyKwh,
      ].join(',')
    );
  }

  lines.push('');
  lines.push('SECTION: JOB OUTCOMES (ALL ALTERNATIVES)');
  lines.push(
    'Alternative,JobId,JobName,Machine,PowerKw,Admitted,StartTime,EndTime,DueTime,RequiredHours,RemainingHours,LateMinutes,DeliveryRisk'
  );
  for (const key of ['reference', 'baseline', 'cost', 'deadline', 'production'] as const) {
    const c = result.candidates[key];
    for (const j of c.jobOutcomes) {
      lines.push(
        [
          c.key,
          j.jobId,
          `"${j.name}"`,
          j.machine,
          j.powerKw,
          j.admitted ? 'true' : 'false',
          j.startTime ?? '',
          j.endTime ?? '',
          j.dueTime,
          j.requiredHours,
          j.remainingHours,
          j.lateMinutes,
          j.deliveryRisk,
        ].join(',')
      );
    }
  }

  lines.push('');
  lines.push('SECTION: SLOT RESOURCE DISPATCH (COST, DEADLINE, PRODUCTION, BASELINE)');
  lines.push(
    'Alternative,SlotIndex,TimeLabel,DemandKw,GridKw,GeneratorKw,SolarUsedKw,SolarCurtailedKw,BatteryChargeKw,BatteryDischargeKw,BatterySocEndKwh,UnservedKw,ActiveJobs'
  );
  for (const key of ['reference', 'baseline', 'cost', 'deadline', 'production'] as const) {
    const c = result.candidates[key];
    for (const s of c.slots) {
      lines.push(
        [
          c.key,
          s.slotIndex,
          s.timeLabel,
          s.demandKw,
          s.gridKw,
          s.generatorKw,
          s.solarUsedKw,
          s.solarCurtailedKw,
          s.batteryChargeKw,
          s.batteryDischargeKw,
          s.batterySocEndKwh,
          s.unservedKw,
          `"${s.activeJobIds.join(';')}"`,
        ].join(',')
      );
    }
  }

  return lines.join('\n');
}
