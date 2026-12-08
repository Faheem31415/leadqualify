export type CampaignStatus =
  | 'DRAFT'
  | 'UPLOADING'
  | 'PREPROCESSING'
  | 'AWAITING_PROMPT_REVIEW'
  | 'COMPANY_FIT'
  | 'TITLE_FIT'
  | 'POST_PROCESSING'
  | 'COMPLETED'
  | 'PAUSED'
  | 'FAILED'
  | 'CANCELLED';

export type JobStage =
  | 'IMPORT'
  | 'GENERATE_PROMPTS'
  | 'COMPANY_FIT'
  | 'TITLE_FIT'
  | 'POST_PROCESSING'
  | 'EXPORT';

export type DropReason =
  | 'BLANK_EMAIL'
  | 'INVALID_EMAIL'
  | 'DUPLICATE_EMAIL'
  | 'CSV_PARSE_ERROR'
  | 'PERSONAL_EMAIL'
  | 'DOMAIN_MISMATCH'
  | 'COMPANY_NO_FIT'
  | 'TITLE_NO_FIT';

export type LeadProcessingStatus =
  | 'IMPORTED'
  | 'PREPROCESSED'
  | 'DROPPED'
  | 'COMPANY_FIT_PASSED'
  | 'COMPANY_FIT_REJECTED'
  | 'TITLE_FIT_PASSED'
  | 'TITLE_FIT_REJECTED'
  | 'QUALIFIED';

export interface Campaign {
  id: string;
  name: string;
  status: CampaignStatus;
  csvFileUrl: string | null;
  icpFileUrl: string | null;
  extractedIcpText: string | null;
  companyFitPrompt: string | null;
  titleFitPrompt: string | null;
  promptVersion: number;
  totalImported: number;
  blankEmailCount: number;
  malformedEmailCount: number;
  duplicateEmailCount: number;
  csvParseErrorCount: number;
  remainingAfterPreprocessing: number;
  companyFitCount: number;
  companyNoFitCount: number;
  titleFitCount: number;
  titleNoFitCount: number;
  personalEmailDropCount: number;
  domainMismatchDropCount: number;
  postProcessingProcessedCount: number;
  finalQualifiedCount: number;
  currentStage: JobStage | null;
  currentBatch: number;
  totalBatches: number;
  lastFailedStage: JobStage | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface ProcessingEvent {
  id: string;
  campaignId: string;
  leadId: string | null;
  stage: JobStage;
  eventType: string;
  message: string;
  createdAt: string;
}

export interface CampaignProgress {
  campaign: Campaign;
  overallPercentage: number;
  processedLeads: number;
  totalLeadsForStage: number;
  recentEvents: ProcessingEvent[];
}

export interface Lead {
  id: string;
  campaignId: string;
  sourceRowNumber: number;
  rawData: Record<string, string>;
  firstName: string | null;
  lastName: string | null;
  normalizedName: string | null;
  email: string | null;
  normalizedEmail: string | null;
  emailDomain: string | null;
  companyName: string | null;
  normalizedCompanyName: string | null;
  companyDomain: string | null;
  jobTitle: string | null;
  companyDescription: string | null;
  industry: string | null;
  employeeCount: string | null;
  location: string | null;
  processingStatus: LeadProcessingStatus;
  dropReason: DropReason | null;
  companyFitDecision: 'fit' | 'no_fit' | null;
  companyFitReason: string | null;
  titleFitDecision: 'fit' | 'no_fit' | null;
  titleFitReason: string | null;
  isQualified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExportRecord {
  id: string;
  campaignId: string;
  status: 'queued' | 'generating' | 'ready' | 'failed';
  fileUrl: string | null;
  rowCount: number;
  expiresAt: string | null;
  errorMessage: string | null;
  createdAt: string;
}
