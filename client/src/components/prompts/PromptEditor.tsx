import { Play, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import type { Campaign } from '@/types';

export function PromptEditor({
  campaign,
  onSave,
  onStartQualification,
  isSaving,
  isStarting,
}: {
  campaign: Campaign;
  onSave: (prompts: { companyFitPrompt: string; titleFitPrompt: string }) => Promise<void>;
  onStartQualification: () => Promise<void>;
  isSaving: boolean;
  isStarting: boolean;
}) {
  const [companyFitPrompt, setCompanyFitPrompt] = useState(campaign.companyFitPrompt ?? '');
  const [titleFitPrompt, setTitleFitPrompt] = useState(campaign.titleFitPrompt ?? '');
  const [error, setError] = useState<string | null>(null);
  const canEdit = campaign.status === 'AWAITING_PROMPT_REVIEW';

  useEffect(() => {
    setCompanyFitPrompt(campaign.companyFitPrompt ?? '');
    setTitleFitPrompt(campaign.titleFitPrompt ?? '');
  }, [campaign.companyFitPrompt, campaign.titleFitPrompt]);

  const handleSave = async () => {
    setError(null);
    if (companyFitPrompt.trim().length < 20 || titleFitPrompt.trim().length < 20) {
      setError('Both prompts must be at least 20 characters.');
      return;
    }
    await onSave({ companyFitPrompt: companyFitPrompt.trim(), titleFitPrompt: titleFitPrompt.trim() });
  };

  const canStart = campaign.promptVersion >= 1 && campaign.status === 'AWAITING_PROMPT_REVIEW';

  return (
    <Card className="border-blue-200">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Qualification Prompts (v{campaign.promptVersion})</CardTitle>
            <CardDescription>
              {canEdit
                ? 'Review and customize the AI-generated criteria before running LLM qualification. Save prompts before starting.'
                : 'Prompts are locked after qualification starts so every batch uses the same criteria.'}
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div>
          <label htmlFor="company-fit-prompt" className="block text-sm font-medium text-slate-700">
            Company-Fit Prompt
          </label>
          <Textarea
            id="company-fit-prompt"
            value={companyFitPrompt}
            onChange={(e) => setCompanyFitPrompt(e.target.value)}
            readOnly={!canEdit}
            rows={4}
            className="mt-1.5"
          />
        </div>

        <div>
          <label htmlFor="title-fit-prompt" className="block text-sm font-medium text-slate-700">
            Title-Fit Prompt
          </label>
          <Textarea
            id="title-fit-prompt"
            value={titleFitPrompt}
            onChange={(e) => setTitleFitPrompt(e.target.value)}
            readOnly={!canEdit}
            rows={4}
            className="mt-1.5"
          />
        </div>

        {error && (
          <p role="alert" className="text-xs font-medium text-red-600">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          {canEdit && (
            <Button variant="outline" onClick={handleSave} disabled={isSaving || isStarting}>
              <Save className="h-4 w-4" aria-hidden="true" />
              {isSaving ? 'Saving...' : 'Save Prompts'}
            </Button>
          )}
          {campaign.status === 'AWAITING_PROMPT_REVIEW' && (
            <Button
              variant="default"
              onClick={onStartQualification}
              disabled={!canStart || isStarting || isSaving}
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              {isStarting ? 'Starting...' : 'Start Qualification'}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
