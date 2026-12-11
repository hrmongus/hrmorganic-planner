"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

// Fixed colour per platform (entity, never rank), from the Propagandistan palette, validated on paper
// #f7f1e3: all ≥ 3:1, normal-vision ΔE ≥ 26; red↔green is 7.7 under deutan (warn band), so TikTok is
// also dashed, every line carries a direct end label, and a data table sits below (secondary encoding).
export const PLATFORM_COLOR = { yt: "#D8301F", ig: "#1F4EB0", tt: "#2f8f5b" } as const;
const DASH = { yt: undefined, ig: undefined, tt: "6 3" } as const;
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
          <CartesianGrid vertical={false} stroke="#e4dccb" />
          <XAxis dataKey="day" tickFormatter={dayLabel} tick={{ fontSize: 11, fill: "#5c564d" }} axisLine={{ stroke: "#141210", strokeWidth: 2 }} tickLine={false} minTickGap={24} />
          <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: "#5c564d" }} axisLine={false} tickLine={false} width={48} />
          <Tooltip
            cursor={{ stroke: "#141210", strokeWidth: 1 }}
            labelFormatter={(d) => dayLabel(String(d))}
            formatter={(v, name) => [v == null ? "—" : fmt(Number(v)), name]}
            contentStyle={{ fontSize: 12, borderRadius: 0, border: "2px solid #141210", background: "#f7f1e3" }}
          />
          {platforms.length > 1 && <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} formatter={(value) => <span style={{ color: "#141210" }}>{value}</span>} />}
          {platforms.map((p) => (
            <Line
              key={p}
              dataKey={p}
              name={NAME[p]}
              stroke={PLATFORM_COLOR[p]}
              strokeWidth={2.5}
              strokeDasharray={DASH[p]}
              dot={false}
              activeDot={{ r: 4, stroke: "#f7f1e3", strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
              label={(props: { index?: number; x?: number | string; y?: number | string; value?: unknown }) =>
                props.index === last && props.value != null ? (
                  <text key={p} x={Number(props.x) + 6} y={Number(props.y)} dy={4} fontSize={11} fontWeight={700} fill="#141210">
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
