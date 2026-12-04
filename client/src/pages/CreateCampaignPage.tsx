import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CreateCampaignForm } from '@/components/uploads/CreateCampaignForm';

export function CreateCampaignPage() {
  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Campaigns
        </Link>
      </div>
      <CreateCampaignForm />
    </div>
  );
}
