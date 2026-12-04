export type CampaignStatusType =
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

export type JobStageType =
  | 'IMPORT'
  | 'GENERATE_PROMPTS'
  | 'COMPANY_FIT'
  | 'TITLE_FIT'
  | 'POST_PROCESSING'
  | 'EXPORT';

export type DropReasonType =
  | 'BLANK_EMAIL'
  | 'INVALID_EMAIL'
  | 'DUPLICATE_EMAIL'
  | 'CSV_PARSE_ERROR'
  | 'PERSONAL_EMAIL'
  | 'DOMAIN_MISMATCH'
  | 'COMPANY_NO_FIT'
  | 'TITLE_NO_FIT';

export interface CompanyFitLeadInput {
  leadId: string;
  companyName: string;
  companyDescription: string;
  industry: string;
  employeeCount: string;
  location: string;
}

export interface TitleFitLeadInput {
  leadId: string;
  jobTitle: string;
  companyName: string;
  industry: string;
}

export interface FitDecisionResult {
  leadId: string;
  decision: 'fit' | 'no_fit';
  reason: string;
}

export interface GeneratedPromptsResult {
  companyFitPrompt: string;
  titleFitPrompt: string;
}
