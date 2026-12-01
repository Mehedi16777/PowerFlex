import React from 'react';
import type { JobOutcome, MachineGroup, ResourceConfig } from '../types/powerflex';
import { SLOT_COUNT, slotToStartTime } from '../engine/fixtures';

interface TimelineGanttProps {
  jobOutcomes: JobOutcome[];
  resources: ResourceConfig;
}

const MACHINES: { id: MachineGroup; label: string }[] = [
  { id: 'M1', label: 'M1 · Cutting (5 kW)' },
  { id: 'M2', label: 'M2 · Sewing (8 kW)' },
  { id: 'M3', label: 'M3 · Finishing (6 kW)' },
  { id: 'M4', label: 'M4 · Press/Pack (4 kW)' },
];

export const TimelineGantt: React.FC<TimelineGanttProps> = ({ jobOutcomes, resources }) => {
  const unfinishedJobs = jobOutcomes.filter((j) => !j.admitted);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
        <span>Shift horizon 08:00–16:00 (16 x 30-min intervals)</span>
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-sm gantt-3d-emerald" aria-hidden="true" />
            Buffered / On-time
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-sm gantt-3d-amber" aria-hidden="true" />
            Tight (0–1 slot slack)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-sm gantt-3d-rose" aria-hidden="true" />
            Late or unfinished
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-3 h-3 rounded-sm bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700"
              aria-hidden="true"
            />
            Grid cap &lt; 16 kW
          </span>
        </div>
      </div>

      <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-slate-900">
        <div className="min-w-[880px]">
          {/* Time Header */}
          <div className="grid grid-cols-[180px_repeat(16,minmax(0,1fr))] border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
            <div className="px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800">
              Machine Group
            </div>
            {Array.from({ length: SLOT_COUNT }, (_, t) => {
              const isRestricted = (resources.gridCapacityKw[t] ?? 16) < 16;
              return (
                <div
                  key={t}
                  className={`px-1 py-2.5 text-[11px] font-mono tabular-nums text-center border-r last:border-r-0 border-slate-200 dark:border-slate-800 ${
                    isRestricted
                      ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                  title={`Slot ${t}: Grid cap ${resources.gridCapacityKw[t]} kW`}
                >
                  {slotToStartTime(t)}
                </div>
              );
            })}
          </div>

          {/* Machine Rows */}
          {MACHINES.map((machine) => {
            const machineJobs = jobOutcomes.filter((j) => j.machine === machine.id && j.admitted);

            return (
              <div
                key={machine.id}
                className="grid grid-cols-[180px_repeat(16,minmax(0,1fr))] border-b last:border-b-0 border-slate-200 dark:border-slate-800"
              >
                <div className="px-3 py-3 text-xs font-medium text-slate-800 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800 flex items-center">
                  {machine.label}
                </div>
                {Array.from({ length: SLOT_COUNT }, (_, t) => {
                  const activeJob = machineJobs.find((j) => j.activeSlots.includes(t));
                  const isRestricted = (resources.gridCapacityKw[t] ?? 16) < 16;

                  if (!activeJob) {
                    return (
                      <div
                        key={t}
                        className={`h-12 border-r last:border-r-0 border-slate-100 dark:border-slate-800/70 ${
                          isRestricted
                            ? 'bg-amber-50/45 dark:bg-amber-950/20'
                            : 'bg-white dark:bg-slate-900'
                        }`}
                      />
                    );
                  }

                  const isFirstOfContiguous = !activeJob.activeSlots.includes(t - 1);
                  const bar3dClass =
                    activeJob.deliveryRisk === 'buffered'
                      ? 'gantt-3d-emerald'
                      : activeJob.deliveryRisk === 'tight'
                        ? 'gantt-3d-amber'
                        : 'gantt-3d-rose';

                  return (
                    <div
                      key={t}
                      className={`h-12 p-1 border-r last:border-r-0 border-slate-100 dark:border-slate-800/70 flex items-center ${
                        isRestricted ? 'bg-amber-50/45 dark:bg-amber-950/20' : ''
                      }`}
                    >
                      <div
                        className={`w-full h-full rounded-md flex items-center justify-center text-[11px] font-mono tabular-nums font-semibold ${bar3dClass}`}
                        title={`${activeJob.jobId} ${activeJob.name} (${activeJob.startTime}–${activeJob.endTime}, Due ${activeJob.dueTime}, ${activeJob.deliveryRisk})`}
                      >
                        {isFirstOfContiguous ? activeJob.jobId : '·'}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {unfinishedJobs.length > 0 && (
        <div className="text-xs text-rose-700 dark:text-rose-400 pt-3 border-t border-rose-100 dark:border-rose-900/40">
          <span className="font-semibold">Unfinished operations excluded from shift: </span>
          {unfinishedJobs
            .map(
              (j) =>
                `${j.jobId} ${j.name} (${j.remainingHours.toFixed(1)} h remaining, due ${j.dueTime}${
                  j.overdueFlag ? ', overdue' : ''
                })`
            )
            .join(' · ')}
        </div>
      )}
    </div>
  );
};
