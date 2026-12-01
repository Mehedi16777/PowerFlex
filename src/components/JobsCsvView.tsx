import React, { useState } from 'react';
import { Download, RotateCcw, Upload } from 'lucide-react';
import type {
  CsvValidationError,
  JobSpec,
  MachineGroup,
  ServiceRequirements,
} from '../types/powerflex';
import { DEFAULT_FIXTURE_JOBS, DEFAULT_SERVICE_REQUIREMENTS } from '../engine/fixtures';
import { exportJobsToCsv } from '../engine/csv';

interface JobsCsvViewProps {
  jobs: JobSpec[];
  serviceReq: ServiceRequirements;
  canEdit: boolean;
  onUpdateJobs: (nextJobs: JobSpec[]) => void;
  onUpdateServiceReq: (next: ServiceRequirements) => void;
  onApplyAndRun: () => void;
}

export const JobsCsvView: React.FC<JobsCsvViewProps> = ({
  jobs,
  serviceReq,
  canEdit,
  onUpdateJobs,
  onUpdateServiceReq,
  onApplyAndRun,
}) => {
  const [csvText, setCsvText] = useState<string>(() => exportJobsToCsv(jobs));
  const [csvErrors, setCsvErrors] = useState<CsvValidationError[]>([]);
  const [csvStatus, setCsvStatus] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState(false);

  const handleJobFieldChange = (idx: number, patch: Partial<JobSpec>) => {
    if (!canEdit) {
      setCsvStatus('Read-only role: planner or administrator access is required to modify jobs.');
      return;
    }
    const next = jobs.map((j, i) => (i === idx ? { ...j, ...patch } : j));
    onUpdateJobs(next);
    setCsvText(exportJobsToCsv(next));
  };

  const toggleMandatory = (jobId: string) => {
    if (!canEdit) return;
    const exists = serviceReq.mandatoryJobIds.includes(jobId);
    const nextIds = exists
      ? serviceReq.mandatoryJobIds.filter((id) => id !== jobId)
      : [...serviceReq.mandatoryJobIds, jobId];
    onUpdateServiceReq({ ...serviceReq, mandatoryJobIds: nextIds });
  };

  const handleValidateAndImportCsv = async () => {
    if (!canEdit) {
      setCsvErrors([
        {
          row: 1,
          field: 'access',
          message: 'Access denied: read-only reviewer role cannot import or overwrite job records.',
        },
      ]);
      return;
    }
    setIsValidating(true);
    setCsvStatus(null);
    setCsvErrors([]);
    try {
      const resp = await fetch('/api/csv/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.valid) {
        setCsvErrors(data.errors ?? [{ row: 1, field: 'csv', message: 'Invalid CSV payload.' }]);
      } else {
        onUpdateJobs(data.jobs);
        setCsvStatus(`Validated and imported ${data.jobs.length} jobs cleanly.`);
      }
    } catch {
      setCsvErrors([{ row: 1, field: 'network', message: 'Failed to reach CSV validation endpoint.' }]);
    } finally {
      setIsValidating(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
        setCsvErrors([]);
        setCsvStatus(`Loaded "${file.name}". Click Validate & Import CSV to apply.`);
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadJobsCsv = () => {
    const csv = exportJobsToCsv(jobs);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'powerflex_jobs.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleResetFixture = () => {
    onUpdateJobs(DEFAULT_FIXTURE_JOBS);
    onUpdateServiceReq(DEFAULT_SERVICE_REQUIREMENTS);
    setCsvText(exportJobsToCsv(DEFAULT_FIXTURE_JOBS));
    setCsvErrors([]);
    setCsvStatus('Restored 8-job synthetic garment factory fixture.');
  };

  return (
    <div className="space-y-6">
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              Job Specifications, Dependencies &amp; CSV Import
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Two 100-unit synthetic garment lots (J1–J8) across machines M1–M4 · Total nominal energy {jobs.reduce((acc, j) => acc + j.powerKw * j.nominalHours, 0).toFixed(1)} kWh
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleResetFixture}
              className="btn-3d-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Restore Fixture
            </button>
            <button
              type="button"
              onClick={handleDownloadJobsCsv}
              className="btn-3d-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download Jobs CSV
            </button>
            <button
              type="button"
              onClick={onApplyAndRun}
              className="btn-3d-primary px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
            >
              Re-Run Overview
            </button>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                <th className="py-2.5 px-3 font-semibold">ID</th>
                <th className="py-2.5 px-3 font-semibold">Process / Operation</th>
                <th className="py-2.5 px-3 font-semibold">Machine</th>
                <th className="py-2.5 px-3 font-semibold">Power (kW)</th>
                <th className="py-2.5 px-3 font-semibold">Nominal (h)</th>
                <th className="py-2.5 px-3 font-semibold">Predecessor</th>
                <th className="py-2.5 px-3 font-semibold">Due</th>
                <th className="py-2.5 px-3 font-semibold">Priority</th>
                <th className="py-2.5 px-3 font-semibold">Interruptible</th>
                <th className="py-2.5 px-3 font-semibold">Mandatory</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {jobs.map((job, idx) => (
                <tr key={job.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2 px-3 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                    {job.id}
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`Job ${job.id} name`}
                      type="text"
                      value={job.name}
                      disabled={!canEdit}
                      onChange={(e) => handleJobFieldChange(idx, { name: e.target.value })}
                      className="w-40 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <select
                      aria-label={`Job ${job.id} machine`}
                      value={job.machine}
                      disabled={!canEdit}
                      onChange={(e) =>
                        handleJobFieldChange(idx, { machine: e.target.value as MachineGroup })
                      }
                      className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100 disabled:bg-slate-50 dark:disabled:bg-slate-900"
                    >
                      {(['M1', 'M2', 'M3', 'M4'] as const).map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`Job ${job.id} power kW`}
                      type="number"
                      min={0.5}
                      max={50}
                      step={0.5}
                      value={job.powerKw}
                      disabled={!canEdit}
                      onChange={(e) =>
                        handleJobFieldChange(idx, { powerKw: Math.max(0.5, Number(e.target.value)) })
                      }
                      className="w-16 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`Job ${job.id} nominal hours`}
                      type="number"
                      min={0.5}
                      max={8}
                      step={0.5}
                      value={job.nominalHours}
                      disabled={!canEdit}
                      onChange={(e) =>
                        handleJobFieldChange(idx, {
                          nominalHours: Math.max(0.5, Number(e.target.value)),
                        })
                      }
                      className="w-16 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">
                    {job.predecessorId ?? 'None'}
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`Job ${job.id} due time`}
                      type="text"
                      value={job.dueTime}
                      disabled={!canEdit}
                      onChange={(e) => handleJobFieldChange(idx, { dueTime: e.target.value })}
                      className="w-16 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <select
                      aria-label={`Job ${job.id} priority`}
                      value={job.priority}
                      disabled={!canEdit}
                      onChange={(e) =>
                        handleJobFieldChange(idx, { priority: Number(e.target.value) })
                      }
                      className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono tabular-nums text-slate-900 dark:text-slate-100"
                    >
                      {[3, 2, 1].map((p) => (
                        <option key={p} value={p}>
                          P{p}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`Job ${job.id} interruptible`}
                      type="checkbox"
                      checked={job.interruptible}
                      disabled={!canEdit}
                      onChange={(e) =>
                        handleJobFieldChange(idx, { interruptible: e.target.checked })
                      }
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      aria-label={`Job ${job.id} mandatory`}
                      type="checkbox"
                      checked={serviceReq.mandatoryJobIds.includes(job.id)}
                      disabled={!canEdit}
                      onChange={() => toggleMandatory(job.id)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Validated CSV Import Panel (FR-03) */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Validated CSV Job Import
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Server-side validator rejects duplicate IDs, invalid machines, non-positive durations/powers, invalid due times, and cyclic dependency graphs with row-level diagnostics.
            </p>
          </div>
          <label className="btn-3d-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            Upload CSV File
            <input type="file" accept=".csv,text/csv" onChange={handleFileUpload} className="sr-only" />
          </label>
        </div>

        <label htmlFor="csv-editor" className="sr-only">
          CSV job configuration text
        </label>
        <textarea
          id="csv-editor"
          rows={10}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="w-full font-mono text-xs p-3 border border-slate-300 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-600"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleValidateAndImportCsv}
            disabled={isValidating}
            className="btn-3d-primary px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50"
          >
            {isValidating ? 'Validating...' : 'Validate & Import CSV'}
          </button>

          {csvStatus && (
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              {csvStatus}
            </span>
          )}
        </div>

        {csvErrors.length > 0 && (
          <div className="border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 rounded-lg p-3.5 space-y-1.5">
            <div className="text-xs font-semibold text-rose-900 dark:text-rose-200">
              CSV Validation Rejected ({csvErrors.length} error{csvErrors.length > 1 ? 's' : ''})
            </div>
            <ul className="text-xs text-rose-800 dark:text-rose-300 space-y-1 list-disc pl-4">
              {csvErrors.map((err, i) => (
                <li key={i} className="font-mono">
                  Row {err.row} [{err.field}]: {err.message}
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
};
