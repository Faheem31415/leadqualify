import { Badge } from '@/components/ui/badge';
import type { CampaignStatus } from '@/types';

const STATUS_CONFIG: Record<
  CampaignStatus,
  { label: string; variant: 'slate' | 'blue' | 'amber' | 'green' | 'red'; dot: string }
> = {
  DRAFT: { label: 'Draft', variant: 'slate', dot: 'bg-slate-400' },
  UPLOADING: { label: 'Uploading', variant: 'amber', dot: 'bg-amber-500 animate-pulse' },
  PREPROCESSING: { label: 'Preprocessing', variant: 'amber', dot: 'bg-amber-500 animate-pulse' },
  AWAITING_PROMPT_REVIEW: { label: 'Review Prompts', variant: 'blue', dot: 'bg-blue-600' },
  COMPANY_FIT: { label: 'Company Fit', variant: 'amber', dot: 'bg-amber-500 animate-pulse' },
  TITLE_FIT: { label: 'Title Fit', variant: 'amber', dot: 'bg-amber-500 animate-pulse' },
  POST_PROCESSING: { label: 'Data Cleanup', variant: 'amber', dot: 'bg-amber-500 animate-pulse' },
  COMPLETED: { label: 'Completed', variant: 'green', dot: 'bg-emerald-500' },
  PAUSED: { label: 'Paused', variant: 'slate', dot: 'bg-slate-500' },
  FAILED: { label: 'Failed', variant: 'red', dot: 'bg-red-500' },
  CANCELLED: { label: 'Cancelled', variant: 'red', dot: 'bg-red-400' },
};

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const cfg = STATUS_CONFIG[status] ?? STATUS_CONFIG.DRAFT;
  return (
    <Badge variant={cfg.variant}>
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      {cfg.label}
    </Badge>
  );
}
