import React from 'react';
import type { AlternativeKey, ResourceConfig, ScenarioComparisonResult } from '../types/powerflex';
import { ResourceCharts } from './ResourceCharts';

interface ChartsViewProps {
  comparison: ScenarioComparisonResult;
  resources: ResourceConfig;
  selectedAlternative: AlternativeKey;
  isDark: boolean;
  onSelectAlternative: (key: AlternativeKey) => void;
  onToggleBattery: () => void;
}

const ALT_ORDER: AlternativeKey[] = ['reference', 'baseline', 'cost', 'deadline', 'production'];

export const ChartsView: React.FC<ChartsViewProps> = ({
  comparison,
  resources,
  selectedAlternative,
  isDark,
  onSelectAlternative,
  onToggleBattery,
}) => {
  const activeCandidate = comparison.candidates[selectedAlternative];
  const allCandidates = ALT_ORDER.map((k) => comparison.candidates[k]);

  return (
    <div className="space-y-6">
      <section className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            3D Energy Dispatch &amp; Cost Analytics
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Inspecting {activeCandidate.label} · {comparison.scenarioName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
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

          <button
            type="button"
            onClick={onToggleBattery}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 ${
              resources.batteryEnabled ? 'btn-3d-sky' : 'btn-3d-secondary'
            }`}
          >
            {resources.batteryEnabled ? 'Battery: On (4 kWh)' : 'Battery: Off'}
          </button>
        </div>
      </section>

      <ResourceCharts
        candidate={activeCandidate}
        resources={resources}
        allCandidates={allCandidates}
        isDark={isDark}
      />
    </div>
  );
};
