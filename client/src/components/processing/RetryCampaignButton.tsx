import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CampaignStatus } from '@/types';

export function RetryCampaignButton({
  status,
  onRetry,
  isPending,
}: {
  status: CampaignStatus;
  onRetry: () => void;
  isPending: boolean;
}) {
  if (status !== 'FAILED') return null;

  return (
    <Button variant="default" onClick={onRetry} disabled={isPending}>
      <RotateCcw className="h-4 w-4" aria-hidden="true" />
      Retry Failed Stage
    </Button>
  );
}
