import { Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';

export function CreateCampaignButton({
  label = 'New Campaign',
  type = 'link',
  disabled = false,
  isLoading = false,
}: {
  label?: string;
  type?: 'link' | 'submit';
  disabled?: boolean;
  isLoading?: boolean;
}) {
  if (type === 'submit') {
    return (
      <Button type="submit" disabled={disabled || isLoading} size="lg">
        <Plus className="h-4 w-4" aria-hidden="true" />
        {isLoading ? 'Creating & Uploading...' : label}
      </Button>
    );
  }

  return (
    <Link
      to="/campaigns/new"
      className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
    >
      <Plus className="h-4 w-4" aria-hidden="true" />
      {label}
    </Link>
  );
}
