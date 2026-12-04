import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';

export function SearchCampaigns({
  value,
  onChange,
}: {
  value: string;
  onChange: (val: string) => void;
}) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
        aria-hidden="true"
      />
      <Input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search campaigns..."
        aria-label="Search campaigns"
        className="pl-9"
      />
    </div>
  );
}
