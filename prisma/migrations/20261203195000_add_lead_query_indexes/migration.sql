CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "Lead_campaignId_processingStatus_id_idx"
  ON "Lead"("campaignId", "processingStatus", "id");
CREATE INDEX IF NOT EXISTS "Lead_campaignId_processingStatus_companyFitDecision_id_idx"
  ON "Lead"("campaignId", "processingStatus", "companyFitDecision", "id");
CREATE INDEX IF NOT EXISTS "Lead_campaignId_processingStatus_titleFitDecision_id_idx"
  ON "Lead"("campaignId", "processingStatus", "titleFitDecision", "id");
CREATE INDEX IF NOT EXISTS "Lead_campaignId_isQualified_id_idx"
  ON "Lead"("campaignId", "isQualified", "id");
CREATE INDEX IF NOT EXISTS "Lead_campaignId_createdAt_id_idx"
  ON "Lead"("campaignId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "Lead_campaignId_updatedAt_id_idx"
  ON "Lead"("campaignId", "updatedAt", "id");
CREATE INDEX IF NOT EXISTS "Lead_campaignId_normalizedName_id_idx"
  ON "Lead"("campaignId", "normalizedName", "id");
CREATE INDEX IF NOT EXISTS "Lead_campaignId_normalizedCompanyName_id_idx"
  ON "Lead"("campaignId", "normalizedCompanyName", "id");

CREATE INDEX IF NOT EXISTS "Lead_normalizedName_trgm_idx"
  ON "Lead" USING GIN ("normalizedName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Lead_firstName_trgm_idx"
  ON "Lead" USING GIN ("firstName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Lead_lastName_trgm_idx"
  ON "Lead" USING GIN ("lastName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Lead_normalizedEmail_trgm_idx"
  ON "Lead" USING GIN ("normalizedEmail" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Lead_companyName_trgm_idx"
  ON "Lead" USING GIN ("companyName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Lead_normalizedCompanyName_trgm_idx"
  ON "Lead" USING GIN ("normalizedCompanyName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "Lead_jobTitle_trgm_idx"
  ON "Lead" USING GIN ("jobTitle" gin_trgm_ops);
