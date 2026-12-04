import { FileText } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export function PromptPreview({ extractedIcpText }: { extractedIcpText?: string | null }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-sm">
          <FileText className="h-4 w-4 text-slate-500" aria-hidden="true" />
          Extracted ICP Summary
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
          {extractedIcpText?.trim() || 'ICP text will appear here once PDF extraction completes.'}
        </div>
      </CardContent>
    </Card>
  );
}
