-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'UPLOADING', 'PREPROCESSING', 'AWAITING_PROMPT_REVIEW', 'COMPANY_FIT', 'TITLE_FIT', 'POST_PROCESSING', 'COMPLETED', 'PAUSED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeadProcessingStatus" AS ENUM ('IMPORTED', 'PREPROCESSED', 'DROPPED', 'COMPANY_FIT_PASSED', 'COMPANY_FIT_REJECTED', 'TITLE_FIT_PASSED', 'TITLE_FIT_REJECTED', 'QUALIFIED');

-- CreateEnum
CREATE TYPE "DropReason" AS ENUM ('BLANK_EMAIL', 'INVALID_EMAIL', 'DUPLICATE_EMAIL', 'CSV_PARSE_ERROR', 'PERSONAL_EMAIL', 'DOMAIN_MISMATCH', 'COMPANY_NO_FIT', 'TITLE_NO_FIT');

-- CreateEnum
CREATE TYPE "FitDecision" AS ENUM ('fit', 'no_fit');

-- CreateEnum
CREATE TYPE "JobStage" AS ENUM ('IMPORT', 'GENERATE_PROMPTS', 'COMPANY_FIT', 'TITLE_FIT', 'POST_PROCESSING', 'EXPORT');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'PAUSED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('queued', 'generating', 'ready', 'failed');

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "csvFileUrl" TEXT,
    "icpFileUrl" TEXT,
    "extractedIcpText" TEXT,
    "companyFitPrompt" TEXT,
    "titleFitPrompt" TEXT,
    "promptVersion" INTEGER NOT NULL DEFAULT 0,
    "totalImported" INTEGER NOT NULL DEFAULT 0,
    "blankEmailCount" INTEGER NOT NULL DEFAULT 0,
    "malformedEmailCount" INTEGER NOT NULL DEFAULT 0,
    "duplicateEmailCount" INTEGER NOT NULL DEFAULT 0,
    "csvParseErrorCount" INTEGER NOT NULL DEFAULT 0,
    "remainingAfterPreprocessing" INTEGER NOT NULL DEFAULT 0,
    "companyFitCount" INTEGER NOT NULL DEFAULT 0,
    "companyNoFitCount" INTEGER NOT NULL DEFAULT 0,
    "titleFitCount" INTEGER NOT NULL DEFAULT 0,
    "titleNoFitCount" INTEGER NOT NULL DEFAULT 0,
    "personalEmailDropCount" INTEGER NOT NULL DEFAULT 0,
    "domainMismatchDropCount" INTEGER NOT NULL DEFAULT 0,
    "finalQualifiedCount" INTEGER NOT NULL DEFAULT 0,
    "currentStage" "JobStage",
    "currentBatch" INTEGER NOT NULL DEFAULT 0,
    "totalBatches" INTEGER NOT NULL DEFAULT 0,
    "lastFailedStage" "JobStage",
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "sourceRowNumber" INTEGER NOT NULL,
    "rawData" JSONB NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "normalizedName" TEXT,
    "email" TEXT,
    "normalizedEmail" TEXT,
    "emailDomain" TEXT,
    "companyName" TEXT,
    "normalizedCompanyName" TEXT,
    "companyDomain" TEXT,
    "jobTitle" TEXT,
    "companyDescription" TEXT,
    "industry" TEXT,
    "employeeCount" TEXT,
    "location" TEXT,
    "processingStatus" "LeadProcessingStatus" NOT NULL DEFAULT 'IMPORTED',
    "dropReason" "DropReason",
    "companyFitDecision" "FitDecision",
    "companyFitReason" TEXT,
    "titleFitDecision" "FitDecision",
    "titleFitReason" TEXT,
    "isQualified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignJob" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "batchNumber" INTEGER NOT NULL,
    "stage" "JobStage" NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "cursor" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProcessingEvent" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "leadId" TEXT,
    "stage" "JobStage" NOT NULL,
    "eventType" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProcessingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Export" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "status" "ExportStatus" NOT NULL DEFAULT 'queued',
    "fileUrl" TEXT,
    "fileKey" TEXT,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Export_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Campaign_status_idx" ON "Campaign"("status");

-- CreateIndex
CREATE INDEX "Campaign_createdAt_idx" ON "Campaign"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "Lead_campaignId_normalizedEmail_idx" ON "Lead"("campaignId", "normalizedEmail");

-- CreateIndex
CREATE INDEX "Lead_campaignId_processingStatus_idx" ON "Lead"("campaignId", "processingStatus");

-- CreateIndex
CREATE INDEX "Lead_campaignId_companyFitDecision_idx" ON "Lead"("campaignId", "companyFitDecision");

-- CreateIndex
CREATE INDEX "Lead_campaignId_titleFitDecision_idx" ON "Lead"("campaignId", "titleFitDecision");

-- CreateIndex
CREATE INDEX "Lead_campaignId_isQualified_idx" ON "Lead"("campaignId", "isQualified");

-- CreateIndex
CREATE INDEX "Lead_campaignId_id_idx" ON "Lead"("campaignId", "id");

-- CreateIndex
CREATE INDEX "CampaignJob_campaignId_stage_batchNumber_idx" ON "CampaignJob"("campaignId", "stage", "batchNumber");

-- CreateIndex
CREATE INDEX "CampaignJob_campaignId_status_idx" ON "CampaignJob"("campaignId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignJob_campaignId_stage_batchNumber_key" ON "CampaignJob"("campaignId", "stage", "batchNumber");

-- CreateIndex
CREATE INDEX "ProcessingEvent_campaignId_createdAt_idx" ON "ProcessingEvent"("campaignId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Export_campaignId_createdAt_idx" ON "Export"("campaignId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignJob" ADD CONSTRAINT "CampaignJob_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcessingEvent" ADD CONSTRAINT "ProcessingEvent_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProcessingEvent" ADD CONSTRAINT "ProcessingEvent_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Export" ADD CONSTRAINT "Export_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;
