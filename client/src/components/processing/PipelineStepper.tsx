import { AlertCircle, Check, Clock, Loader2, PauseCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Campaign } from '@/types';

type StageUiStatus = 'Pending' | 'Running' | 'Completed' | 'Paused' | 'Failed';

interface PipelineStep {
  id: string;
  label: string;
  status: StageUiStatus;
}

function getPipelineSteps(campaign: Campaign): PipelineStep[] {
  const stage = campaign.currentStage;
  let activeIndex = 0;

  if (campaign.status === 'PREPROCESSING') activeIndex = 1;
  else if (campaign.status === 'AWAITING_PROMPT_REVIEW') activeIndex = 2;
  else if (campaign.status === 'COMPANY_FIT') activeIndex = 2;
  else if (campaign.status === 'TITLE_FIT') activeIndex = 3;
  else if (campaign.status === 'POST_PROCESSING') activeIndex = 4;
  else if (campaign.status === 'COMPLETED') activeIndex = 5;
  else if (campaign.status === 'PAUSED' || campaign.status === 'FAILED' || campaign.status === 'CANCELLED') {
    if (stage === 'IMPORT') activeIndex = 0;
    else if (stage === 'GENERATE_PROMPTS') activeIndex = 2;
    else if (stage === 'COMPANY_FIT') activeIndex = 2;
    else if (stage === 'TITLE_FIT') activeIndex = 3;
    else if (stage === 'POST_PROCESSING' || stage === 'EXPORT') activeIndex = 4;
    else activeIndex = 1;
  }

  const labels = ['Import', 'Clean', 'Company Fit', 'Title Fit', 'Finalize'];
  return labels.map((label, index) => {
    let status: StageUiStatus = 'Pending';
    if (campaign.status === 'COMPLETED' || index < activeIndex) {
      status = 'Completed';
    } else if (index === activeIndex) {
      if (campaign.status === 'FAILED' || campaign.status === 'CANCELLED') status = 'Failed';
      else if (campaign.status === 'PAUSED') status = 'Paused';
      else if (campaign.status !== 'AWAITING_PROMPT_REVIEW') status = 'Running';
    }
    return { id: label.toLowerCase().replace(/ /g, '-'), label, status };
  });
}

function StepIcon({ status }: { status: StageUiStatus }) {
  if (status === 'Completed') return <Check className="h-3.5 w-3.5" aria-hidden="true" />;
  if (status === 'Running') return <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />;
  if (status === 'Paused') return <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />;
  if (status === 'Failed') return <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />;
  return <Clock className="h-3.5 w-3.5" aria-hidden="true" />;
}

export function PipelineStepper({ campaign }: { campaign: Campaign }) {
  const steps = getPipelineSteps(campaign);

  return (
    <nav
      aria-label="Qualification pipeline stages"
      className="overflow-x-auto rounded-xl border border-slate-200 bg-white px-4 py-5 shadow-sm sm:px-7"
    >
      <ol className="flex min-w-[560px] items-start">
        {steps.map((step, index) => (
          <li key={step.id} className="relative flex-1">
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute left-1/2 right-[-50%] top-3 h-0.5 bg-slate-200',
                  step.status === 'Completed' && 'bg-blue-600',
                )}
              />
            )}
            <div className="relative z-10 flex flex-col items-center text-center">
              <span
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full border-2 bg-white',
                  step.status === 'Completed' && 'border-blue-600 bg-blue-600 text-white',
                  step.status === 'Running' && 'border-blue-600 bg-blue-600 text-white',
                  step.status === 'Paused' && 'border-slate-500 bg-slate-500 text-white',
                  step.status === 'Failed' && 'border-red-600 bg-red-600 text-white',
                  step.status === 'Pending' && 'border-slate-300 text-slate-300',
                )}
              >
                <StepIcon status={step.status} />
              </span>
              <span className="mt-2 text-xs font-medium text-slate-700">{step.label}</span>
              <span className="sr-only">{step.status}</span>
            </div>
          </li>
        ))}
      </ol>
    </nav>
  );
}
