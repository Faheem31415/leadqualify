import { zodResolver } from '@hookform/resolvers/zod';
import { FileSpreadsheet, FileText, UploadCloud } from 'lucide-react';
import { useState } from 'react';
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

  return (
    <Card className="mx-auto max-w-2xl">
      <CardHeader>
        <CardTitle className="text-xl">Create Qualification Campaign</CardTitle>
        <CardDescription>
          Upload your outbound leads CSV and Ideal Customer Profile (ICP) PDF. Files upload directly
          to object storage and stream through the background qualification pipeline.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-6" noValidate>
          <div className="space-y-2">
            <label htmlFor="campaign-name" className="block text-sm font-medium text-slate-700">
              Campaign Name
            </label>
            <Input
              id="campaign-name"
              placeholder="e.g. Q4 Enterprise SaaS Outbound"
              disabled={isSubmitting}
              {...register('name')}
            />
            {errors.name && (
              <p className="text-xs font-medium text-red-600">{errors.name.message}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
              <label htmlFor="csv-upload" className="flex cursor-pointer flex-col gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                  <FileSpreadsheet className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  <span>Leads CSV File</span>
                </div>
                <p className="text-xs text-slate-500">
                  Supports thousands of rows. Streamed & deduplicated automatically.
                </p>
                <input
                  id="csv-upload"
                  type="file"
                  accept=".csv,text/csv"
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setCsvFile(e.target.files?.[0] ?? null);
                    setCsvProgress(0);
                  }}
                  className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100"
                />
              </label>
              {csvFile && (
                <div className="mt-2 text-xs text-slate-600">
                  <span className="font-medium">{csvFile.name}</span> (
                  {(csvFile.size / 1024).toFixed(1)} KB)
                  {isSubmitting && (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-blue-600 transition-all"
                        style={{ width: `${csvProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
              <label htmlFor="icp-upload" className="flex cursor-pointer flex-col gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                  <FileText className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                  <span>ICP Document (PDF)</span>
                </div>
                <p className="text-xs text-slate-500">
                  Text-readable PDF used to generate company-fit and title-fit prompts.
                </p>
                <input
                  id="icp-upload"
                  type="file"
                  accept=".pdf,application/pdf"
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setIcpFile(e.target.files?.[0] ?? null);
                    setIcpProgress(0);
                  }}
                  className="mt-1 block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-indigo-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
                />
              </label>
              {icpFile && (
                <div className="mt-2 text-xs text-slate-600">
                  <span className="font-medium">{icpFile.name}</span> (
                  {(icpFile.size / 1024).toFixed(1)} KB)
                  {isSubmitting && (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-indigo-600 transition-all"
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

          <div className="flex items-center justify-end gap-3 pt-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <UploadCloud className="h-4 w-4" aria-hidden="true" />
              <span>Direct presigned upload</span>
            </div>
            <CreateCampaignButton
              type="submit"
              label="Create & Start Preprocessing"
              isLoading={isSubmitting}
            />
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
