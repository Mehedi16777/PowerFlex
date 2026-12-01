import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  DurationEstimateItem,
  DurationMode,
  JobSpec,
  MlEvaluationResult,
} from '../types/powerflex';
import { Bar3DShape } from './Bar3DShape';

interface AiEstimatorViewProps {
  jobs: JobSpec[];
  mlEvaluation: MlEvaluationResult;
  durationEstimates: DurationEstimateItem[];
  durationMode: DurationMode;
  canEdit: boolean;
  isDark: boolean;
  onUpdateJobs: (next: JobSpec[]) => void;
  onApplyBufferedAndRun: () => void;
}

export const AiEstimatorView: React.FC<AiEstimatorViewProps> = ({
  jobs,
  mlEvaluation,
  durationEstimates,
  durationMode,
  canEdit,
  isDark,
  onUpdateJobs,
  onApplyBufferedAndRun,
}) => {
  const [liveEstimates, setLiveEstimates] = useState<DurationEstimateItem[]>(durationEstimates);
  const [estimating, setEstimating] = useState(false);

  useEffect(() => {
    setLiveEstimates(durationEstimates);
    if (durationMode === 'nominal') {
      void fetch('/api/ml/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobs, durationMode: 'ai_buffered' }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.estimates) setLiveEstimates(data.estimates);
        })
        .catch(() => {});
    }
  }, [durationEstimates, durationMode, jobs]);

  const recomputeEstimates = async (nextJobs: JobSpec[]) => {
    setEstimating(true);
    try {
      const resp = await fetch('/api/ml/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobs: nextJobs,
          durationMode: durationMode === 'nominal' ? 'ai_buffered' : durationMode,
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        setLiveEstimates(data.estimates);
      }
    } finally {
      setEstimating(false);
    }
  };

  const handleBatchFieldChange = (
    idx: number,
    patch: Partial<
      Pick<JobSpec, 'batchSize' | 'complexityFactor' | 'setupMinutes' | 'nominalMinPerUnit' | 'manualOverrideHours'>
    >
  ) => {
    if (!canEdit) return;
    const next = jobs.map((j, i) => (i === idx ? { ...j, ...patch } : j));
    onUpdateJobs(next);
    void recomputeEstimates(next);
  };

  const chartData = mlEvaluation.perProcessErrors.map((p) => ({
    process: p.processType,
    rfMae: p.rfMaeMin,
    medianMae: p.medianMaeMin,
    rfRmse: p.rfRmseMin,
    medianRmse: p.medianRmseMin,
  }));

  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const tickColor = isDark ? '#94a3b8' : '#475569';
  const tooltipStyle: React.CSSProperties = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    borderColor: isDark ? '#334155' : '#e2e8f0',
    color: isDark ? '#f8fafc' : '#0f172a',
    borderRadius: '10px',
    fontSize: '12px',
  };

  return (
    <div className="space-y-6">
      {/* Header & Honest AI Boundary */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              AI Processing-Time Estimator &amp; Held-Out Evaluation
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Random Forest Regressor ({mlEvaluation.modelVersion}) · Synthetic Generator {mlEvaluation.generatorVersion} · {mlEvaluation.totalRecords} shift-disjoint records ({mlEvaluation.totalShifts} shifts)
            </p>
          </div>
          <button
            type="button"
            onClick={onApplyBufferedAndRun}
            className="btn-3d-primary px-4 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0"
          >
            Apply AI Buffered Estimates &amp; Solve
          </button>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-3">
          Boundary disclosure: This tabular Random Forest model is trained strictly on synthetic shift records to assist manual batch-duration estimation and provide a 90th-percentile validation residual buffer (+{mlEvaluation.validationResidualBuffer90Min} min). Deterministic scheduling remains available using nominal or reviewed manual durations. Out-of-range inputs trigger a fallback warning requiring manual duration review.
        </p>
      </section>

      {/* Evaluation KPI Grid */}
      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Test MAE (RF vs Process Median)</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {mlEvaluation.rfMetrics.testMaeMin} min vs {mlEvaluation.medianBaselineMetrics.testMaeMin} min
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            RMSE: {mlEvaluation.rfMetrics.testRmseMin} vs {mlEvaluation.medianBaselineMetrics.testRmseMin} min
          </div>
        </div>

        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">90th-Pct Validation Residual Buffer</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            +{mlEvaluation.validationResidualBuffer90Min} min
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Empirical test coverage: {mlEvaluation.bufferCoverageTestPct}%
          </div>
        </div>

        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Shifted-Complexity Stress Set (n=160)</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {mlEvaluation.rfMetrics.stressMaeMin} min MAE
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Median baseline: {mlEvaluation.medianBaselineMetrics.stressMaeMin} min MAE
          </div>
        </div>

        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Held-Out Shift Simulation ({mlEvaluation.heldOutScheduling.shiftsEvaluated} shifts)
          </div>
          <div className="text-lg font-semibold font-mono tabular-nums text-sky-600 dark:text-sky-400">
            {mlEvaluation.heldOutScheduling.learnedOnTimeRatePct}% vs {mlEvaluation.heldOutScheduling.medianOnTimeRatePct}% on-time
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Mean late: {mlEvaluation.heldOutScheduling.learnedMeanLateMinutes} vs {mlEvaluation.heldOutScheduling.medianMeanLateMinutes} min/shift
          </div>
        </div>
      </section>

      {/* Split & 3D Per-Process Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Shift-Disjoint Splits &amp; Hyperparameter Selection
          </h2>
          <div className="text-xs text-slate-600 dark:text-slate-300 space-y-2">
            <div className="flex justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5">
              <span>Training Split ({mlEvaluation.splitCounts.trainShiftRange})</span>
              <span className="font-mono tabular-nums">
                {mlEvaluation.splitCounts.trainRecords} records · MAE {mlEvaluation.rfMetrics.trainMaeMin} min
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5">
              <span>Validation Split ({mlEvaluation.splitCounts.valShiftRange})</span>
              <span className="font-mono tabular-nums">
                {mlEvaluation.splitCounts.valRecords} records · MAE {mlEvaluation.rfMetrics.valMaeMin} min
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5">
              <span>Untouched Test Split ({mlEvaluation.splitCounts.testShiftRange})</span>
              <span className="font-mono tabular-nums">
                {mlEvaluation.splitCounts.testRecords} records · MAE {mlEvaluation.rfMetrics.testMaeMin} min
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5">
              <span>Selected Random Forest Params</span>
              <span className="font-mono tabular-nums">
                {mlEvaluation.selectedHyperparams.nTrees} trees · depth {mlEvaluation.selectedHyperparams.maxDepth} · minLeaf {mlEvaluation.selectedHyperparams.minSamplesLeaf}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Held-Out Cost &amp; Completions (RF+Buffer vs Median)</span>
              <span className="font-mono tabular-nums">
                BDT {mlEvaluation.heldOutScheduling.learnedMeanCostBdt} vs {mlEvaluation.heldOutScheduling.medianMeanCostBdt} · {mlEvaluation.heldOutScheduling.learnedMeanCompletedJobs} vs {mlEvaluation.heldOutScheduling.medianMeanCompletedJobs} jobs
              </span>
            </div>
          </div>
        </section>

        <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="mb-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Test MAE by Process Type (Minutes)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              3D comparison: Random Forest Regressor vs training-set Process-Median baseline
            </p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 14, right: 10, left: -12, bottom: 0 }} barGap={8}>
                <defs>
                  <linearGradient id="gradRfMae3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#3730a3" />
                  </linearGradient>
                  <linearGradient id="gradMedMae3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#0284c7" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="process" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis tick={{ fontSize: 11, fill: tickColor }} unit=" m" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px', color: tickColor }} />
                <Bar
                  dataKey="rfMae"
                  name="Random Forest MAE (min)"
                  fill="#4f46e5"
                  shape={<Bar3DShape gradientId="gradRfMae3d" topColor="#818cf8" sideColor="#312e81" depth={7} />}
                />
                <Bar
                  dataKey="medianMae"
                  name="Process Median MAE (min)"
                  fill="#0ea5e9"
                  shape={<Bar3DShape gradientId="gradMedMae3d" topColor="#7dd3fc" sideColor="#0369a1" depth={7} />}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Interactive Batch Estimator Table (FR-07) */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Interactive Batch Characteristics &amp; Duration Rounding ({estimating ? 'Updating...' : 'Ready'})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Supported ranges: batch 50–180 units · complexity 0.80–1.35 · setup 4–25 min. Out-of-range inputs trigger a manual fallback warning.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                <th className="py-2.5 px-4 font-semibold">Job</th>
                <th className="py-2.5 px-3 font-semibold">Batch (units)</th>
                <th className="py-2.5 px-3 font-semibold">Complexity</th>
                <th className="py-2.5 px-3 font-semibold">Setup (m)</th>
                <th className="py-2.5 px-3 font-semibold">Raw RF Pred</th>
                <th className="py-2.5 px-3 font-semibold">Buffered (+{mlEvaluation.validationResidualBuffer90Min}m)</th>
                <th className="py-2.5 px-3 font-semibold">Manual Fallback</th>
                <th className="py-2.5 px-4 font-semibold">Rounded Slots &amp; Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {jobs.map((job, idx) => {
                const est = liveEstimates[idx];
                return (
                  <tr key={job.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                      {job.id} · {job.name}
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        aria-label={`Batch size for ${job.id}`}
                        type="number"
                        min={10}
                        max={400}
                        value={job.batchSize}
                        disabled={!canEdit}
                        onChange={(e) =>
                          handleBatchFieldChange(idx, { batchSize: Math.max(1, Number(e.target.value)) })
                        }
                        className="w-20 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono tabular-nums bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        aria-label={`Complexity factor for ${job.id}`}
                        type="number"
                        min={0.5}
                        max={2.5}
                        step={0.05}
                        value={job.complexityFactor}
                        disabled={!canEdit}
                        onChange={(e) =>
                          handleBatchFieldChange(idx, {
                            complexityFactor: Math.max(0.1, Number(e.target.value)),
                          })
                        }
                        className="w-20 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono tabular-nums bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        aria-label={`Setup minutes for ${job.id}`}
                        type="number"
                        min={0}
                        max={60}
                        value={job.setupMinutes}
                        disabled={!canEdit}
                        onChange={(e) =>
                          handleBatchFieldChange(idx, { setupMinutes: Math.max(0, Number(e.target.value)) })
                        }
                        className="w-16 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded font-mono tabular-nums bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {est ? `${est.rawPredictionMin} min` : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-900 dark:text-slate-100 font-semibold">
                      {est ? `${est.bufferedPredictionMin} min` : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {est ? `${est.manualFallbackMin} min` : `${Math.round(job.nominalHours * 60)} min`}
                    </td>
                    <td className="py-2.5 px-4">
                      {est ? (
                        est.outOfRangeWarning ? (
                          <div className="text-amber-700 dark:text-amber-400 font-medium">
                            {est.appliedSlots} slots ({est.appliedSlots * 30}m) · Fallback: {est.fallbackReason}
                          </div>
                        ) : (
                          <div className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                            {est.appliedSlots} slots ({est.appliedSlots * 30} min) · In-range
                          </div>
                        )
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
