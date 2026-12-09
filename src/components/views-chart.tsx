"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Fixed colour per platform (entity, never rank). First three slots of the validated reference
// palette: all-pairs CVD ΔE ≥ 12.6. Orange/aqua are < 3:1 on white, so lines carry direct end
// labels and a data table is provided (relief rule).
export const PLATFORM_COLOR = { yt: "#257de0", ig: "#f47230", tt: "#00b894" } as const;
const NAME = { yt: "YouTube", ig: "Instagram", tt: "TikTok" } as const;
type Key = keyof typeof PLATFORM_COLOR;
export type Point = { day: string; yt: number | null; ig: number | null; tt: number | null };

const fmt = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact" }).format(n);
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function ViewsChart({ data, platforms }: { data: Point[]; platforms: Key[] }) {
  const last = data.length - 1;
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 12, right: 84, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="#ececec" />
          <XAxis dataKey="day" tickFormatter={dayLabel} tick={{ fontSize: 11, fill: "#666" }} axisLine={{ stroke: "#d4d4d4" }} tickLine={false} minTickGap={24} />
          <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: "#666" }} axisLine={false} tickLine={false} width={48} />
          <Tooltip
            cursor={{ stroke: "#999", strokeWidth: 1 }}
            labelFormatter={(d) => dayLabel(String(d))}
            formatter={(v, name) => [v == null ? "—" : fmt(Number(v)), name]}
            contentStyle={{ fontSize: 12, borderRadius: 6, borderColor: "#e5e5e5" }}
          />
          {platforms.length > 1 && <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span style={{ color: "#191919" }}>{value}</span>} />}
          {platforms.map((p) => (
            <Line
              key={p}
              dataKey={p}
              name={NAME[p]}
              stroke={PLATFORM_COLOR[p]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
              label={(props: { index?: number; x?: number | string; y?: number | string; value?: unknown }) =>
                props.index === last && props.value != null ? (
                  <text key={p} x={Number(props.x) + 6} y={Number(props.y)} dy={4} fontSize={11} fill="#191919">
                    {NAME[p]} {compact(Number(props.value))}
                  </text>
                ) : <g key={`${p}-${props.index}`} />
              }
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
