import { AlertCircle, CheckCircle2, Clock, Loader2, PauseCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Campaign } from '@/types';

type StageUiStatus = 'Pending' | 'Running' | 'Completed' | 'Paused' | 'Failed';

interface PipelineStep {
  id: string;
  label: string;
  status: StageUiStatus;
}

function getPipelineSteps(campaign: Campaign): PipelineStep[] {
  const status = campaign.status;
  const stage = campaign.currentStage;

  const order = [
    'UPLOAD',
    'PREPROCESSING',
    'REVIEW_PROMPTS',
    'COMPANY_FIT',
    'TITLE_FIT',
    'DATA_CLEANUP',
    'QUALIFIED_LEADS',
  ];

  let activeIdx = 0;
  if (status === 'DRAFT' || status === 'UPLOADING') activeIdx = 0;
  else if (status === 'PREPROCESSING') activeIdx = 1;
  else if (status === 'AWAITING_PROMPT_REVIEW') activeIdx = 2;
  else if (status === 'COMPANY_FIT') activeIdx = 3;
  else if (status === 'TITLE_FIT') activeIdx = 4;
  else if (status === 'POST_PROCESSING') activeIdx = 5;
  else if (status === 'COMPLETED') activeIdx = 7;
  else if (status === 'PAUSED' || status === 'FAILED' || status === 'CANCELLED') {
    if (stage === 'IMPORT') activeIdx = 1;
    else if (stage === 'GENERATE_PROMPTS') activeIdx = 2;
    else if (stage === 'COMPANY_FIT') activeIdx = 3;
    else if (stage === 'TITLE_FIT') activeIdx = 4;
    else if (stage === 'POST_PROCESSING') activeIdx = 5;
    else activeIdx = 1;
  }

  const labels = [
    'Upload Files',
    'Preprocessing',
    'Review Prompts',
    'Company Fit',
    'Title Fit',
    'Data Cleanup',
    'Qualified Leads',
  ];

  return order.map((id, idx) => {
    let stepStatus: StageUiStatus = 'Pending';
    if (status === 'COMPLETED') {
      stepStatus = 'Completed';
    } else if (idx < activeIdx) {
      stepStatus = 'Completed';
    } else if (idx === activeIdx) {
      if (status === 'FAILED' || status === 'CANCELLED') stepStatus = 'Failed';
      else if (status === 'PAUSED') stepStatus = 'Paused';
      else stepStatus = 'Running';
    }
    return { id, label: labels[idx] ?? id, status: stepStatus };
  });
}

function StepIcon({ status }: { status: StageUiStatus }) {
  switch (status) {
    case 'Completed':
      return <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" />;
    case 'Running':
      return <Loader2 className="h-5 w-5 animate-spin text-amber-600" aria-hidden="true" />;
    case 'Paused':
      return <PauseCircle className="h-5 w-5 text-slate-600" aria-hidden="true" />;
    case 'Failed':
      return <AlertCircle className="h-5 w-5 text-red-600" aria-hidden="true" />;
    default:
      return <Clock className="h-5 w-5 text-slate-300" aria-hidden="true" />;
  }
}

export function PipelineStepper({ campaign }: { campaign: Campaign }) {
  const steps = getPipelineSteps(campaign);

  return (
    <nav aria-label="Qualification pipeline stages" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {steps.map((step, index) => (
          <li
            key={step.id}
            className={cn(
              'flex flex-col justify-between rounded-lg border p-3 transition-colors',
              step.status === 'Running' && 'border-amber-300 bg-amber-50/50',
              step.status === 'Completed' && 'border-emerald-200 bg-emerald-50/40',
              step.status === 'Failed' && 'border-red-300 bg-red-50/50',
              step.status === 'Paused' && 'border-slate-300 bg-slate-100/70',
              step.status === 'Pending' && 'border-slate-200 bg-slate-50/40',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-400">0{index + 1}</span>
              <StepIcon status={step.status} />
            </div>
            <div className="mt-2">
              <p className="text-xs font-semibold text-slate-900">{step.label}</p>
              <p
                className={cn(
                  'mt-0.5 text-[11px] font-medium',
                  step.status === 'Completed' && 'text-emerald-700',
                  step.status === 'Running' && 'text-amber-700',
                  step.status === 'Failed' && 'text-red-700',
                  step.status === 'Paused' && 'text-slate-600',
                  step.status === 'Pending' && 'text-slate-400',
                )}
              >
                {step.status}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </nav>
  );
}
