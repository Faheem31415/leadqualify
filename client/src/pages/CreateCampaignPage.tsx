import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CreateCampaignForm } from '@/components/uploads/CreateCampaignForm';

export function CreateCampaignPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="space-y-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Campaigns
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Create Campaign</h1>
          <p className="mt-1 text-sm text-slate-500">
            Upload a lead list and the profile you want to qualify against.
          </p>
        </div>
      </div>
      <CreateCampaignForm />
    </div>
  );
}
