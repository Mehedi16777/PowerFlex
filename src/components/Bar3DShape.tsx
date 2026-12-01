import React from 'react';

export interface Bar3DShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  topColor?: string;
  sideColor?: string;
  depth?: number;
  gradientId?: string;
}

/**
 * Custom SVG 3D extruded isometric bar shape for Recharts <Bar shape={...} />.
 * Renders a gradient-shaded front face, beveled top parallelogram, and shaded right side wall.
 */
export const Bar3DShape: React.FC<Bar3DShapeProps> = ({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  fill = '#4f46e5',
  topColor = '#818cf8',
  sideColor = '#312e81',
  depth = 6,
  gradientId,
}) => {
  if (!Number.isFinite(height) || !Number.isFinite(width) || height <= 0.5 || width <= 0.5) {
    return null;
  }

  const d = Math.min(depth, Math.max(3, width * 0.28));
  const dy = Math.round(d * 0.72);
  const w = Math.max(1, width - d * 0.4);

  const frontFill = gradientId ? `url(#${gradientId})` : fill;

  // Front face coordinates
  const x0 = x;
  const y0 = y;
  const x1 = x + w;
  const y1 = y + height;

  // Top isometric face
  const topPath = `M ${x0},${y0} L ${x0 + d},${y0 - dy} L ${x1 + d},${y0 - dy} L ${x1},${y0} Z`;
  // Right extruded side face
  const sidePath = `M ${x1},${y0} L ${x1 + d},${y0 - dy} L ${x1 + d},${y1 - dy} L ${x1},${y1} Z`;

  return (
    <g>
      <rect
        x={x0}
        y={y0}
        width={w}
        height={height}
        fill={frontFill}
        rx={1.5}
      />
      {/* Top specular highlight */}
      <path d={topPath} fill={topColor} opacity={0.95} />
      {/* Right depth shadow face */}
      <path d={sidePath} fill={sideColor} opacity={0.95} />
      {/* Subtle crisp bevel highlight line */}
      <line
        x1={x0}
        y1={y0}
        x2={x1}
        y2={y0}
        stroke="rgba(255,255,255,0.45)"
        strokeWidth={0.8}
      />
    </g>
  );
};
