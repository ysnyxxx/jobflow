'use client';

import { useRouter } from 'next/navigation';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { JOB_STATUSES, type JobApplication } from '@/types/job';
import { useIsDark } from './ThemeToggle';

// One series, one hue (the accent); status names live on the axis. Values mirror the CSS tokens.
const CHART = {
  light: { bar: '#b43c0a', grid: '#e3e0d9', tick: '#5c5850', label: '#1c1b19', cursor: '#f0eee9' },
  dark: { bar: '#fb923c', grid: '#2f2d2a', tick: '#aaa59c', label: '#edece9', cursor: '#232220' },
};

interface TipProps {
  active?: boolean;
  payload?: { payload: { status: string; count: number } }[];
}

function ChartTooltip({ active, payload }: TipProps) {
  if (!active || !payload?.length) return null;
  const { status, count } = payload[0].payload;
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-sm shadow-lg">
      <p className="font-medium text-fg">{status}</p>
      <p className="text-muted">
        {count} application{count === 1 ? '' : 's'} · click to view
      </p>
    </div>
  );
}

export default function StatusChart({ jobs }: { jobs: JobApplication[] }) {
  const router = useRouter();
  const c = CHART[useIsDark() ? 'dark' : 'light'];
  const data = JOB_STATUSES.map((status) => ({ status, count: jobs.filter((j) => j.status === status).length }));

  return (
    <figure data-testid="status-chart" aria-label="Applications by status" className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 4, left: 8 }} barCategoryGap={8}>
          <CartesianGrid horizontal={false} stroke={c.grid} />
          <XAxis type="number" allowDecimals={false} tick={{ fill: c.tick, fontSize: 12 }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="status" width={84} tick={{ fill: c.label, fontSize: 12 }} axisLine={false} tickLine={false} />
          <Tooltip content={<ChartTooltip />} cursor={{ fill: c.cursor }} />
          <Bar
            dataKey="count"
            fill={c.bar}
            radius={[0, 4, 4, 0]}
            maxBarSize={20}
            className="cursor-pointer"
            onClick={(entry) => {
              const status = (entry as { payload?: { status?: string } }).payload?.status;
              if (status) router.push(`/board?status=${encodeURIComponent(status)}`);
            }}
          />
        </BarChart>
      </ResponsiveContainer>
      <table className="sr-only">
        <caption>Applications by status</caption>
        <thead>
          <tr>
            <th scope="col">Status</th>
            <th scope="col">Count</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.status}>
              <td>{d.status}</td>
              <td>{d.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
