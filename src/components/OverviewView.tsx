import React, { useState } from 'react';
import { ArrowRight, Download, Play, Save, SlidersHorizontal } from 'lucide-react';
import type {
  AlternativeKey,
  DurationMode,
  PresetKey,
  ResourceConfig,
  ScenarioComparisonResult,
  ServiceRequirements,
} from '../types/powerflex';

interface OverviewViewProps {
  comparison: ScenarioComparisonResult;
  presetKey: PresetKey;
  resources: ResourceConfig;
  serviceReq: ServiceRequirements;
  durationMode: DurationMode;
  selectedAlternative: AlternativeKey;
  isRunning: boolean;
  canPersist: boolean;
  onSelectPreset: (preset: PresetKey) => void;
  onUpdateResources: (next: ResourceConfig) => void;
  onUpdateServiceReq: (next: ServiceRequirements) => void;
  onChangeDurationMode: (mode: DurationMode) => void;
  onSelectAlternative: (key: AlternativeKey) => void;
  onRunOptimization: () => void;
  onSaveSnapshot: () => void;
  onExportCsv: () => void;
  onNavigate: (tab: 'schedule' | 'charts') => void;
}

const ALT_ORDER: AlternativeKey[] = ['reference', 'baseline', 'cost', 'deadline', 'production'];

function statusBadgeStyle(status: string): string {
  switch (status) {
    case 'optimal':
      return 'text-emerald-700 dark:text-emerald-400 font-semibold';
    case 'feasible':
      return 'text-sky-700 dark:text-sky-400 font-semibold';
    case 'infeasible':
      return 'text-rose-700 dark:text-rose-400 font-semibold';
    case 'unknown':
      return 'text-amber-700 dark:text-amber-400 font-semibold';
    default:
      return 'text-slate-600 dark:text-slate-400 font-semibold';
  }
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  comparison,
  presetKey,
  resources,
  serviceReq,
  durationMode,
  selectedAlternative,
  isRunning,
  canPersist,
  onSelectPreset,
  onUpdateResources,
  onUpdateServiceReq,
  onChangeDurationMode,
  onSelectAlternative,
  onRunOptimization,
  onSaveSnapshot,
  onExportCsv,
  onNavigate,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const activeCandidate = comparison.candidates[selectedAlternative];
  const allCandidates = ALT_ORDER.map((k) => comparison.candidates[k]);
  const is25PctReduced = resources.gridCapacityKw[0] === 12 || resources.gridCapacityKw[4] === 6;

  const toggle25PctCap = () => {
    const base =
      presetKey === 'A'
        ? Array(16).fill(16)
        : Array.from({ length: 16 }, (_, i) => (i >= 4 && i < 12 ? 8 : 16));
    const nextGrid = is25PctReduced ? base : base.map((v) => Math.round(v * 0.75 * 100) / 100);
    onUpdateResources({
      ...resources,
      gridCapacityKw: nextGrid,
    });
  };

  return (
    <div className="space-y-6">
      {/* Minimal Scenario Bar */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              PowerFlex Schedule Overview
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              8-job garment factory shift · Model {comparison.modelVersion} · Solve time {comparison.totalSolveTimeMs} ms · Advisory only
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onRunOptimization}
              disabled={isRunning}
              className="btn-3d-primary inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {isRunning ? 'Solving...' : 'Run Optimization'}
            </button>
            <button
              type="button"
              onClick={onSaveSnapshot}
              disabled={!canPersist || isRunning}
              title={canPersist ? 'Save scenario & run snapshot' : 'Planner or Administrator role required'}
              className="btn-3d-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              Save Snapshot
            </button>
            <button
              type="button"
              onClick={onExportCsv}
              className="btn-3d-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Clean Primary Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Supply Scenario
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200/70 dark:border-slate-800">
              {(['A', 'B', 'C'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelectPreset(key)}
                  className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap shrink-0 ${
                    presetKey === key
                      ? 'btn-3d-tab-active font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {key === 'A' ? 'A: Normal' : key === 'B' ? 'B: Restricted' : 'C: Res + Alt'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Duration Basis
            </span>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200/70 dark:border-slate-800">
              {(
                [
                  { id: 'nominal', label: 'Nominal' },
                  { id: 'ai_raw', label: 'AI Raw' },
                  { id: 'ai_buffered', label: 'AI Buffered' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeDurationMode(m.id)}
                  className={`flex-1 px-2 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap shrink-0 ${
                    durationMode === m.id
                      ? 'btn-3d-tab-active font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Battery Storage
            </span>
            <button
              type="button"
              onClick={() =>
                onUpdateResources({
                  ...resources,
                  batteryEnabled: !resources.batteryEnabled,
                })
              }
              className={`w-full px-3 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
                resources.batteryEnabled ? 'btn-3d-sky' : 'btn-3d-secondary'
              }`}
            >
              {resources.batteryEnabled ? 'Battery: On (4 kWh Active)' : 'Battery: Off'}
            </button>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Grid Quota &amp; Min Service
            </span>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="btn-3d-secondary w-full inline-flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap"
            >
              <span className="inline-flex items-center gap-1.5">
                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                {showAdvanced ? 'Hide Constraints' : 'Adjust Constraints'}
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                Min {serviceReq.minCompletedJobs}/8
              </span>
            </button>
          </div>
        </div>

        {/* Collapsible Advanced Constraints */}
        {showAdvanced && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="space-y-1.5">
              <label
                htmlFor="grid-budget-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Grid Energy Quota (kWh, optional)
              </label>
              <input
                id="grid-budget-input"
                type="number"
                min={0}
                max={500}
                placeholder="No quota"
                value={resources.gridBudgetKwh ?? ''}
                onChange={(e) => {
                  const val = e.target.value.trim();
                  onUpdateResources({
                    ...resources,
                    gridBudgetKwh: val === '' ? null : Math.max(0, Number(val)),
                  });
                }}
                className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Grid Power Cap Adjustment
              </span>
              <button
                type="button"
                onClick={toggle25PctCap}
                className={`w-full px-3 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
                  is25PctReduced ? 'btn-3d-amber' : 'btn-3d-secondary'
                }`}
              >
                {is25PctReduced ? '-25% kW Cap Active' : 'Apply -25% kW Cap'}
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="min-jobs-select"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Minimum Completed Operations
              </label>
              <select
                id="min-jobs-select"
                value={serviceReq.minCompletedJobs}
                onChange={(e) =>
                  onUpdateServiceReq({
                    ...serviceReq,
                    minCompletedJobs: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n} value={n}>
                    Min Ops: {n}/8
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </section>

      {/* 4 Focused Summary KPIs for Active Plan */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Plan Completion</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {activeCandidate.metrics.productionCompletionRatePct}% ({activeCandidate.metrics.completedOperationsCount}/8)
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {activeCandidate.metrics.completedFinalLotsCount} / 2 final lots · {activeCandidate.label}
          </div>
        </div>

        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Modeled Operating Cost</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            BDT {activeCandidate.metrics.modeledOperatingCostBdt.toFixed(2)}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Peak grid demand: {activeCandidate.metrics.peakGridDemandKw.toFixed(1)} kW
          </div>
        </div>

        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Generator Fuel &amp; Unserved</div>
          <div className="text-xl font-semibold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {activeCandidate.metrics.generatorFuelLiters.toFixed(2)} L / 20 L
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Unserved load: {activeCandidate.metrics.unservedElectricityKwh.toFixed(2)} kWh
          </div>
        </div>

        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Independent Feasibility</div>
          <div
            className={`text-xl font-semibold font-mono tabular-nums ${
              activeCandidate.metrics.scheduleFeasibilityPass
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {activeCandidate.metrics.scheduleFeasibilityPass ? 'Pass' : 'Fail'} · {activeCandidate.status}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Late violations: {activeCandidate.metrics.deadlineViolationsCount} ({activeCandidate.metrics.totalLateMinutes} min)
          </div>
        </div>
      </section>

      {/* Diagnostics Banner if active candidate is infeasible or unknown */}
      {activeCandidate.diagnostics.length > 0 && (
        <div
          className={`border rounded-xl px-5 py-3.5 text-xs space-y-1 ${
            activeCandidate.status === 'unknown'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="font-semibold">
            {activeCandidate.label} · Solver Status: {activeCandidate.status.toUpperCase()}
          </div>
          <ul className="list-disc pl-4 space-y-0.5">
            {activeCandidate.diagnostics.map((d, idx) => (
              <li key={idx}>{d}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Focused Eight-Metric Comparison Matrix */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Eight-Metric Plan Comparison Matrix
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Mandatory jobs: {serviceReq.mandatoryJobIds.join(', ') || 'None'} · Click a plan column to select it across Schedule &amp; Charts
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('schedule')}
              className="btn-3d-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap"
            >
              3D Timeline
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('charts')}
              className="btn-3d-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap"
            >
              3D Energy Charts
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs">
                <th className="py-2.5 px-4 font-semibold text-slate-700 dark:text-slate-300 w-56">
                  Metric &amp; Unit
                </th>
                {allCandidates.map((c) => {
                  const isSelected = c.key === selectedAlternative;
                  return (
                    <th key={c.key} className="py-2 px-3 min-w-[145px]">
                      <button
                        type="button"
                        onClick={() => onSelectAlternative(c.key)}
                        className={`w-full text-left px-3 py-2 rounded-lg transition-all ${
                          isSelected
                            ? 'btn-3d-primary'
                            : 'btn-3d-secondary'
                        }`}
                      >
                        <div className="text-xs font-semibold truncate">{c.label}</div>
                        <div
                          className={`text-[11px] mt-0.5 capitalize ${
                            isSelected ? 'text-indigo-100' : statusBadgeStyle(c.status)
                          }`}
                        >
                          {c.status} · {c.metrics.scheduleFeasibilityPass ? 'Pass' : 'Fail'}
                        </div>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="text-xs divide-y divide-slate-100 dark:divide-slate-800/80">
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Production Completion (%)
                </td>
                {allCandidates.map((c) => (
                  <td key={c.key} className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {c.metrics.productionCompletionRatePct}% ({c.metrics.completedOperationsCount}/8)
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Completed Final Lots (J7/J8)
                </td>
                {allCandidates.map((c) => (
                  <td key={c.key} className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {c.metrics.completedFinalLotsCount} / 2 lots
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Deadline Violations / Late
                </td>
                {allCandidates.map((c) => (
                  <td
                    key={c.key}
                    className={`py-2.5 px-4 font-mono tabular-nums ${
                      c.metrics.deadlineViolationsCount > 0
                        ? 'text-rose-700 dark:text-rose-400 font-semibold'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {c.metrics.deadlineViolationsCount} ({c.metrics.totalLateMinutes} min)
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Modeled Operating Cost (BDT)
                </td>
                {allCandidates.map((c) => (
                  <td key={c.key} className="py-2.5 px-4 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    BDT {c.metrics.modeledOperatingCostBdt.toFixed(2)}
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Generator Fuel Used (L / 20 L)
                </td>
                {allCandidates.map((c) => (
                  <td key={c.key} className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {c.metrics.generatorFuelLiters.toFixed(2)} L ({c.metrics.tankBudgetUtilizationPct}%)
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Peak Grid Demand (kW)
                </td>
                {allCandidates.map((c) => (
                  <td key={c.key} className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {c.metrics.peakGridDemandKw.toFixed(1)} kW
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Unserved Electricity (kWh)
                </td>
                {allCandidates.map((c) => (
                  <td
                    key={c.key}
                    className={`py-2.5 px-4 font-mono tabular-nums ${
                      c.metrics.unservedElectricityKwh > 0
                        ? 'text-rose-700 dark:text-rose-400 font-semibold'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {c.metrics.unservedElectricityKwh.toFixed(2)} kWh
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Shifted / Unfinished (kWh)
                </td>
                {allCandidates.map((c) => (
                  <td
                    key={c.key}
                    className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap"
                  >
                    {c.metrics.shiftedEnergyKwh.toFixed(1)} / {c.metrics.unfinishedWorkEnergyKwh.toFixed(1)} kWh
                  </td>
                ))}
              </tr>
              <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-2.5 px-4 font-medium text-slate-700 dark:text-slate-300">
                  Independent Feasibility Check
                </td>
                {allCandidates.map((c) => (
                  <td
                    key={c.key}
                    className={`py-2.5 px-4 font-semibold ${
                      c.metrics.scheduleFeasibilityPass
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {c.metrics.scheduleFeasibilityPass ? 'Pass' : 'Fail'} ({c.solveTimeMs} ms)
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
