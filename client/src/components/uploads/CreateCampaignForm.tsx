import { zodResolver } from '@hookform/resolvers/zod';
import { FileSpreadsheet, FileText, UploadCloud } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { CreateCampaignButton } from '@/components/campaigns/CreateCampaignButton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { campaignApi } from '@/services/api';

const createCampaignSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Campaign name must be at least 2 characters')
    .max(120, 'Campaign name must be at most 120 characters'),
});

type CreateCampaignValues = z.infer<typeof createCampaignSchema>;

const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

export function CreateCampaignForm() {
  const navigate = useNavigate();
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [icpFile, setIcpFile] = useState<File | null>(null);
  const [csvProgress, setCsvProgress] = useState(0);
  const [icpProgress, setIcpProgress] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CreateCampaignValues>({
    resolver: zodResolver(createCampaignSchema),
  });

  const onSubmit = async (values: CreateCampaignValues) => {
    setErrorMessage(null);

    if (!csvFile) {
      setErrorMessage('Please select a leads CSV file to upload.');
      return;
    }
    if (!csvFile.name.toLowerCase().endsWith('.csv')) {
      setErrorMessage('Leads file must be a .csv file.');
      return;
    }
    if (csvFile.size > MAX_UPLOAD_BYTES) {
      setErrorMessage('Leads CSV must be no larger than 500 MiB.');
      return;
    }
    if (!icpFile) {
      setErrorMessage('Please select an ICP PDF file to upload.');
      return;
    }
    if (!icpFile.name.toLowerCase().endsWith('.pdf')) {
      setErrorMessage('ICP document must be a .pdf file.');
      return;
    }
    if (icpFile.size > MAX_UPLOAD_BYTES) {
      setErrorMessage('ICP PDF must be no larger than 500 MiB.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { data: campaign } = await campaignApi.create(values.name);

      const csvContentType = csvFile.type || 'text/csv';
      const icpContentType = icpFile.type || 'application/pdf';

      const [csvPresign, icpPresign] = await Promise.all([
        campaignApi.presignUpload(campaign.id, {
          fileType: 'csv',
          fileName: csvFile.name,
          contentType: csvContentType,
          fileSizeBytes: csvFile.size,
        }),
        campaignApi.presignUpload(campaign.id, {
          fileType: 'icp_pdf',
          fileName: icpFile.name,
          contentType: icpContentType,
          fileSizeBytes: icpFile.size,
        }),
      ]);

      await Promise.all([
        campaignApi.uploadFileToPresignedUrl(csvPresign.data.uploadUrl, csvFile, setCsvProgress),
        campaignApi.uploadFileToPresignedUrl(icpPresign.data.uploadUrl, icpFile, setIcpProgress),
      ]);

      await campaignApi.startImport(campaign.id, {
        csvFileKey: csvPresign.data.fileKey,
        icpFileKey: icpPresign.data.fileKey,
      });

      navigate(`/campaigns/${campaign.id}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to create campaign');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDrop = (
    event: DragEvent<HTMLLabelElement>,
    onFileSelected: (file: File) => void,
  ) => {
    event.preventDefault();
    if (isSubmitting) return;
    const file = event.dataTransfer.files[0];
    if (file) {
      onFileSelected(file);
      setErrorMessage(null);
    }
  };

  return (
    <Card className="mx-auto max-w-3xl">
      <CardHeader>
        <CardTitle className="text-lg">Campaign details</CardTitle>
        <CardDescription>
          Add a campaign name and upload the leads list with its Ideal Customer Profile.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
          <div className="space-y-2">
            <label htmlFor="campaign-name" className="block text-sm font-medium text-slate-700">
              Campaign name
            </label>
            <Input
              id="campaign-name"
              placeholder="e.g. Honeybadger – Tech Companies"
              disabled={isSubmitting}
              {...register('name')}
            />
            {errors.name && (
              <p className="text-xs font-medium text-red-600">{errors.name.message}</p>
            )}
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Upload leads CSV</p>
              <label
                htmlFor="csv-upload"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) =>
                  handleDrop(event, (file) => {
                    setCsvFile(file);
                    setCsvProgress(0);
                  })
                }
                className="flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-5 py-4 text-center transition-colors hover:border-blue-400 hover:bg-blue-50/40 focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-2"
              >
                <UploadCloud className="h-5 w-5 text-slate-500" aria-hidden="true" />
                <span className="mt-2 text-sm text-slate-600">
                  Drag and drop your CSV here, or{' '}
                  <span className="font-medium text-blue-700">choose file</span>
                </span>
                <span className="mt-1 text-xs text-slate-400">CSV up to 500 MiB</span>
                <input
                  id="csv-upload"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setCsvFile(e.target.files?.[0] ?? null);
                    setCsvProgress(0);
                    setErrorMessage(null);
                  }}
                  className="sr-only"
                />
              </label>
              {csvFile && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                  <span className="flex min-w-0 items-center gap-2">
                    <FileSpreadsheet
                      className="h-4 w-4 shrink-0 text-blue-600"
                      aria-hidden="true"
                    />
                    <span className="truncate font-medium">{csvFile.name}</span>
                    <span className="shrink-0 text-slate-400">
                      {(csvFile.size / 1024).toFixed(1)} KB
                    </span>
                  </span>
                  {isSubmitting && (
                    <div className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-blue-600 transition-all"
                        style={{ width: `${csvProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Upload ICP (PDF)</p>
              <label
                htmlFor="icp-upload"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) =>
                  handleDrop(event, (file) => {
                    setIcpFile(file);
                    setIcpProgress(0);
                  })
                }
                className="flex min-h-28 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-5 py-4 text-center transition-colors hover:border-blue-400 hover:bg-blue-50/40 focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-2"
              >
                <UploadCloud className="h-5 w-5 text-slate-500" aria-hidden="true" />
                <span className="mt-2 text-sm text-slate-600">
                  Drag and drop your ICP PDF here, or{' '}
                  <span className="font-medium text-blue-700">choose file</span>
                </span>
                <span className="mt-1 text-xs text-slate-400">PDF up to 500 MiB</span>
                <input
                  id="icp-upload"
                  type="file"
                  accept=".pdf,application/pdf"
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setIcpFile(e.target.files?.[0] ?? null);
                    setIcpProgress(0);
                    setErrorMessage(null);
                  }}
                  className="sr-only"
                />
              </label>
              {icpFile && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
                  <span className="flex min-w-0 items-center gap-2">
                    <FileText className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
                    <span className="truncate font-medium">{icpFile.name}</span>
                    <span className="shrink-0 text-slate-400">
                      {(icpFile.size / 1024).toFixed(1)} KB
                    </span>
                  </span>
                  {isSubmitting && (
                    <div className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-blue-600 transition-all"
                        style={{ width: `${icpProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {errorMessage}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => navigate('/')}
              className="inline-flex h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <CreateCampaignButton
              type="submit"
              label="Create Campaign"
              isLoading={isSubmitting}
            />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
