import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PlanCandidate, ResourceConfig } from '../types/powerflex';
import { Bar3DShape } from './Bar3DShape';

interface ResourceChartsProps {
  candidate: PlanCandidate;
  resources: ResourceConfig;
  allCandidates: PlanCandidate[];
  isDark: boolean;
}

export const ResourceCharts: React.FC<ResourceChartsProps> = ({
  candidate,
  resources,
  allCandidates,
  isDark,
}) => {
  const slotData = candidate.slots.map((s) => ({
    time: s.timeLabel.slice(0, 5),
    solarUsed: s.solarUsedKw,
    grid: s.gridKw,
    generator: s.generatorKw,
    batteryDischarge: s.batteryDischargeKw,
    unserved: s.unservedKw,
    demand: s.demandKw,
    gridCap: resources.gridCapacityKw[s.slotIndex] ?? 16,
    socEnd: s.batterySocEndKwh,
    batCharge: s.batteryChargeKw,
  }));

  const comparisonData = allCandidates.map((c) => ({
    name:
      c.key === 'reference'
        ? 'Reference'
        : c.key === 'baseline'
          ? 'Baseline'
          : c.key === 'cost'
            ? 'Cost Plan'
            : c.key === 'deadline'
              ? 'Deadline'
              : 'Max Prod',
    costBdt: c.metrics.modeledOperatingCostBdt,
    completionPct: c.metrics.productionCompletionRatePct,
    fuelL: c.metrics.generatorFuelLiters,
  }));

  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const tickColor = isDark ? '#94a3b8' : '#475569';
  const tooltipStyle: React.CSSProperties = {
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    borderColor: isDark ? '#334155' : '#e2e8f0',
    color: isDark ? '#f8fafc' : '#0f172a',
    borderRadius: '10px',
    fontSize: '12px',
    boxShadow: isDark
      ? '0 10px 25px -5px rgba(0, 0, 0, 0.7)'
      : '0 10px 25px -5px rgba(15, 23, 42, 0.14)',
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 3D Interval Power Dispatch Profile */}
        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="mb-4">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Interval Power Dispatch &amp; Demand (kW)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {candidate.label} · 3D stacked supply allocation vs demand and grid cap
            </p>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={slotData} margin={{ top: 14, right: 12, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradSolar3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" />
                    <stop offset="100%" stopColor="#059669" />
                  </linearGradient>
                  <linearGradient id="gradGrid3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#3730a3" />
                  </linearGradient>
                  <linearGradient id="gradGen3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fbbf24" />
                    <stop offset="100%" stopColor="#d97706" />
                  </linearGradient>
                  <linearGradient id="gradBat3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#0284c7" />
                  </linearGradient>
                  <linearGradient id="gradUnserved3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fb7185" />
                    <stop offset="100%" stopColor="#e11d48" />
                  </linearGradient>
                  <filter id="lineShadow3d" x="-10%" y="-20%" width="120%" height="150%">
                    <feDropShadow dx="0" dy="3" stdDeviation="2.5" floodColor="#0284c7" floodOpacity="0.4" />
                  </filter>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="time" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis tick={{ fontSize: 11, fill: tickColor }} unit=" kW" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px', color: tickColor }} />
                <Bar
                  dataKey="solarUsed"
                  stackId="supply"
                  name="Solar (kW)"
                  fill="#10b981"
                  shape={<Bar3DShape gradientId="gradSolar3d" topColor="#6ee7b7" sideColor="#047857" depth={5} />}
                />
                <Bar
                  dataKey="grid"
                  stackId="supply"
                  name="Grid (kW)"
                  fill="#4f46e5"
                  shape={<Bar3DShape gradientId="gradGrid3d" topColor="#818cf8" sideColor="#312e81" depth={5} />}
                />
                <Bar
                  dataKey="generator"
                  stackId="supply"
                  name="Generator (kW)"
                  fill="#f59e0b"
                  shape={<Bar3DShape gradientId="gradGen3d" topColor="#fcd34d" sideColor="#b45309" depth={5} />}
                />
                <Bar
                  dataKey="batteryDischarge"
                  stackId="supply"
                  name="Battery Out (kW)"
                  fill="#0ea5e9"
                  shape={<Bar3DShape gradientId="gradBat3d" topColor="#7dd3fc" sideColor="#0369a1" depth={5} />}
                />
                <Bar
                  dataKey="unserved"
                  stackId="supply"
                  name="Unserved (kW)"
                  fill="#f43f5e"
                  shape={<Bar3DShape gradientId="gradUnserved3d" topColor="#fda4af" sideColor="#be123c" depth={5} />}
                />
                <Line
                  type="stepAfter"
                  dataKey="gridCap"
                  name="Grid Cap (kW)"
                  stroke={isDark ? '#94a3b8' : '#64748b'}
                  strokeDasharray="4 4"
                  dot={false}
                  strokeWidth={1.75}
                />
                <Line
                  type="monotone"
                  dataKey="demand"
                  name="Job Demand (kW)"
                  stroke="#06b6d4"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: '#06b6d4', strokeWidth: 1.5, stroke: '#ffffff' }}
                  filter="url(#lineShadow3d)"
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 3D Operating Cost & Completion Comparison */}
        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="mb-4">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Modeled Operating Cost &amp; Completion Across Plans
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              3D comparison across Reference, Baseline, and 3 Optimized Plans
            </p>
          </div>
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparisonData} margin={{ top: 14, right: 12, left: -4, bottom: 0 }} barGap={8}>
                <defs>
                  <linearGradient id="gradCost3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="100%" stopColor="#3730a3" />
                  </linearGradient>
                  <linearGradient id="gradComp3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" />
                    <stop offset="100%" stopColor="#059669" />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis yAxisId="left" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  domain={[0, 100]}
                  tick={{ fontSize: 11, fill: tickColor }}
                  unit="%"
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px', color: tickColor }} />
                <Bar
                  yAxisId="left"
                  dataKey="costBdt"
                  name="Operating Cost (BDT)"
                  fill="#4f46e5"
                  shape={<Bar3DShape gradientId="gradCost3d" topColor="#818cf8" sideColor="#312e81" depth={7} />}
                />
                <Bar
                  yAxisId="right"
                  dataKey="completionPct"
                  name="Completion (%)"
                  fill="#10b981"
                  shape={<Bar3DShape gradientId="gradComp3d" topColor="#6ee7b7" sideColor="#047857" depth={7} />}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Dedicated Battery SoC 3D Area Trajectory when Battery is enabled */}
      {resources.batteryEnabled && (
        <div className="surface-card bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="mb-4">
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Battery State of Charge Trajectory (kWh)
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Bounds 0.5–4.0 kWh · 95% round-trip efficiency · Terminal requirement &ge; 2.0 kWh
            </p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={slotData} margin={{ top: 12, right: 12, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradSocArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.55} />
                    <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0.04} />
                  </linearGradient>
                  <filter id="socShadow3d" x="-10%" y="-20%" width="120%" height="150%">
                    <feDropShadow dx="0" dy="3" stdDeviation="2.5" floodColor="#0ea5e9" floodOpacity="0.45" />
                  </filter>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                <XAxis dataKey="time" tick={{ fontSize: 11, fill: tickColor }} />
                <YAxis domain={[0, 4.5]} tick={{ fontSize: 11, fill: tickColor }} unit=" kWh" />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px', color: tickColor }} />
                <ReferenceLine y={resources.batteryCapacityKwh} stroke="#94a3b8" strokeDasharray="3 3" />
                <ReferenceLine y={resources.batteryMinSocKwh} stroke="#f43f5e" strokeDasharray="3 3" />
                <ReferenceLine y={resources.batteryFinalMinSocKwh} stroke="#10b981" strokeDasharray="4 2" />
                <Area
                  type="monotone"
                  dataKey="socEnd"
                  name="SoC End (kWh)"
                  stroke="#0ea5e9"
                  strokeWidth={2.75}
                  fill="url(#gradSocArea)"
                  dot={{ r: 3.5, fill: '#38bdf8', strokeWidth: 1.5, stroke: '#ffffff' }}
                  filter="url(#socShadow3d)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
};
