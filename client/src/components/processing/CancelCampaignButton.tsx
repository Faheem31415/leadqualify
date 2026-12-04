import { XCircle } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import type { CampaignStatus } from '@/types';

export function CancelCampaignButton({
  status,
  onCancel,
  isPending,
}: {
  status: CampaignStatus;
  onCancel: () => void;
  isPending: boolean;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (status === 'COMPLETED' || status === 'CANCELLED') return null;

  return (
    <>
      <Button variant="destructive" onClick={() => setConfirmOpen(true)} disabled={isPending}>
        <XCircle className="h-4 w-4" aria-hidden="true" />
        Cancel
      </Button>
      <ConfirmDialog
        open={confirmOpen}
        title="Cancel campaign?"
        description="Cancelling stops all future qualification batches. Leads already processed will remain viewable, but the campaign cannot be resumed."
        confirmLabel="Yes, cancel campaign"
        isLoading={isPending}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          onCancel();
          setConfirmOpen(false);
        }}
      />
    </>
  );
}
