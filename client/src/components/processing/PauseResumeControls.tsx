import { Pause, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CampaignStatus } from '@/types';

const PAUSABLE_STATUSES: CampaignStatus[] = [
  'PREPROCESSING',
  'COMPANY_FIT',
  'TITLE_FIT',
  'POST_PROCESSING',
];

export function PauseResumeControls({
  status,
  onPause,
  onResume,
  isPending,
}: {
  status: CampaignStatus;
  onPause: () => void;
  onResume: () => void;
  isPending: boolean;
}) {
  if (PAUSABLE_STATUSES.includes(status)) {
    return (
      <Button variant="outline" onClick={onPause} disabled={isPending}>
        <Pause className="h-4 w-4" aria-hidden="true" />
        Pause
      </Button>
    );
  }

  if (status === 'PAUSED') {
    return (
      <Button variant="default" onClick={onResume} disabled={isPending}>
        <Play className="h-4 w-4" aria-hidden="true" />
        Resume
      </Button>
    );
  }

  return null;
}
