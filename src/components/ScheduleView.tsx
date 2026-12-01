import React from 'react';
import type { AlternativeKey, ResourceConfig, ScenarioComparisonResult } from '../types/powerflex';
import { TimelineGantt } from './TimelineGantt';

interface ScheduleViewProps {
  comparison: ScenarioComparisonResult;
  resources: ResourceConfig;
  selectedAlternative: AlternativeKey;
  onSelectAlternative: (key: AlternativeKey) => void;
}

const ALT_ORDER: AlternativeKey[] = ['reference', 'baseline', 'cost', 'deadline', 'production'];

export const ScheduleView: React.FC<ScheduleViewProps> = ({
  comparison,
  resources,
  selectedAlternative,
  onSelectAlternative,
}) => {
  const activeCandidate = comparison.candidates[selectedAlternative];

  return (
    <div className="space-y-6">
      {/* Job Schedule Gantt */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              Machine Schedule Timeline — {activeCandidate.label}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {activeCandidate.objectiveDescription}
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200/70 dark:border-slate-800 overflow-x-auto">
            {ALT_ORDER.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => onSelectAlternative(k)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap shrink-0 ${
                  selectedAlternative === k
                    ? 'btn-3d-tab-active font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {k === 'reference'
                  ? 'Reference'
                  : k === 'baseline'
                    ? 'Baseline'
                    : k === 'cost'
                      ? 'Cost'
                      : k === 'deadline'
                        ? 'Deadline'
                        : 'Max Prod'}
              </button>
            ))}
          </div>
        </div>

        <TimelineGantt jobOutcomes={activeCandidate.jobOutcomes} resources={resources} />
      </section>

      {/* Job-Level Delivery-Risk Breakdown */}
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Job-Level Commitments &amp; Deterministic Delivery-Risk Warnings
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Deterministic rules: &ldquo;late or unfinished&rdquo; for missed commitments, &ldquo;tight&rdquo; for slack &le; 1 slot (30 min), &ldquo;buffered&rdquo; otherwise
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                <th className="py-2.5 px-4 font-semibold">Job</th>
                <th className="py-2.5 px-3 font-semibold">Machine</th>
                <th className="py-2.5 px-3 font-semibold">Planned Window</th>
                <th className="py-2.5 px-3 font-semibold">Due</th>
                <th className="py-2.5 px-3 font-semibold">Required / Rem</th>
                <th className="py-2.5 px-3 font-semibold">Late Min</th>
                <th className="py-2.5 px-4 font-semibold">Delivery Warning</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {activeCandidate.jobOutcomes.map((j) => {
                const riskClass =
                  j.deliveryRisk === 'buffered'
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : j.deliveryRisk === 'tight'
                      ? 'text-amber-700 dark:text-amber-400 font-semibold'
                      : 'text-rose-700 dark:text-rose-400 font-semibold';

                return (
                  <tr key={j.jobId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                      {j.jobId} · {j.name}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {j.machine} ({j.powerKw} kW)
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {j.admitted ? `${j.startTime}–${j.endTime}` : 'Unfinished'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {j.dueTime} (P{j.priority})
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {j.requiredHours.toFixed(1)} h / {j.remainingHours.toFixed(1)} h rem
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {j.admitted ? `${j.lateMinutes} min` : j.overdueFlag ? 'Overdue' : 'Excluded'}
                    </td>
                    <td className={`py-2.5 px-4 capitalize ${riskClass}`}>
                      {j.deliveryRisk}
                      {j.slackSlots !== null && j.isOnTime
                        ? ` (${j.slackSlots * 30} min slack)`
                        : ''}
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
