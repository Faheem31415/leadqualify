import { cn, formatNumber } from '@/lib/utils';

export function StageMetricCard({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: number;
  tone?: 'neutral' | 'blue' | 'green' | 'amber' | 'red';
}) {
  const toneClasses: Record<string, string> = {
    neutral: 'border-slate-200 bg-white text-slate-900',
    blue: 'border-blue-200 bg-blue-50/40 text-blue-900',
    green: 'border-emerald-200 bg-emerald-50/50 text-emerald-900',
    amber: 'border-amber-200 bg-amber-50/50 text-amber-900',
    red: 'border-red-200 bg-red-50/40 text-red-900',
  };

  return (
    <div className={cn('rounded-xl border p-4 shadow-xs', toneClasses[tone])}>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1.5 text-2xl font-bold tracking-tight">{formatNumber(value)}</p>
    </div>
  );
}
