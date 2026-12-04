import { X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatDateTime } from '@/lib/utils';
import type { Lead } from '@/types';

export function LeadDetailsDrawer({
  lead,
  onClose,
}: {
  lead: Lead | null;
  onClose: () => void;
}) {
  if (!lead) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Lead details"
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="h-full w-full max-w-lg overflow-y-auto border-l border-slate-200 bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {lead.normalizedName || [lead.firstName, lead.lastName].filter(Boolean).join(' ') || 'Unnamed Lead'}
            </h2>
            <p className="text-sm text-slate-500">{lead.normalizedEmail || lead.email || 'No email'}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close lead details"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5 text-sm">
          <div className="flex flex-wrap gap-2">
            <Badge variant={lead.isQualified ? 'green' : lead.dropReason ? 'red' : 'slate'}>
              {lead.processingStatus.replace(/_/g, ' ')}
            </Badge>
            {lead.dropReason && <Badge variant="red">Drop: {lead.dropReason}</Badge>}
          </div>

          <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 text-xs">
            <div>
              <dt className="text-slate-500">Company</dt>
              <dd className="mt-0.5 font-medium text-slate-900">
                {lead.normalizedCompanyName || lead.companyName || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Company Domain</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{lead.companyDomain || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Job Title</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{lead.jobTitle || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Industry</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{lead.industry || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Employees</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{lead.employeeCount || '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Updated</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{formatDateTime(lead.updatedAt)}</dd>
            </div>
          </dl>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Company-Fit Evaluation
            </h3>
            <p className="mt-1 text-xs text-slate-700">
              Decision:{' '}
              <strong className={lead.companyFitDecision === 'fit' ? 'text-emerald-700' : 'text-red-700'}>
                {lead.companyFitDecision ?? 'Pending'}
              </strong>
            </p>
            <p className="mt-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              {lead.companyFitReason || 'Not evaluated yet'}
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Title-Fit Evaluation
            </h3>
            <p className="mt-1 text-xs text-slate-700">
              Decision:{' '}
              <strong className={lead.titleFitDecision === 'fit' ? 'text-emerald-700' : 'text-red-700'}>
                {lead.titleFitDecision ?? 'Pending'}
              </strong>
            </p>
            <p className="mt-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              {lead.titleFitReason || 'Not evaluated yet'}
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Raw CSV Row (#{lead.sourceRowNumber})
            </h3>
            <pre className="mt-1.5 overflow-x-auto rounded-lg bg-slate-900 p-3 text-[11px] text-slate-100">
              {JSON.stringify(lead.rawData, null, 2)}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
