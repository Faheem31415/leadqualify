import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatNumber } from '@/lib/utils';

export function ServerPagination({
  totalMatching,
  pageSize,
  currentPageIndex,
  hasNext,
  hasPrevious,
  onPrevious,
  onNext,
  isFetching,
}: {
  totalMatching: number;
  pageSize: number;
  currentPageIndex: number;
  hasNext: boolean;
  hasPrevious: boolean;
  onPrevious: () => void;
  onNext: () => void;
  isFetching: boolean;
}) {
  const start = totalMatching === 0 ? 0 : currentPageIndex * pageSize + 1;
  const end = Math.min(totalMatching, (currentPageIndex + 1) * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
      <span>
        Showing <strong className="text-slate-900">{formatNumber(start)}</strong>–
        <strong className="text-slate-900">{formatNumber(end)}</strong> of{' '}
        <strong className="text-slate-900">{formatNumber(totalMatching)}</strong> matching leads
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={onPrevious}
          disabled={!hasPrevious || isFetching}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onNext}
          disabled={!hasNext || isFetching}
        >
          Next
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
