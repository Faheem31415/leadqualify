ALTER TABLE "Campaign"
  ADD COLUMN "postProcessingProcessedCount" INTEGER NOT NULL DEFAULT 0;

UPDATE "Campaign" AS campaign
SET "postProcessingProcessedCount" = (
  SELECT COUNT(*)::INTEGER
  FROM "Lead" AS lead
  WHERE lead."campaignId" = campaign."id"
    AND lead."titleFitDecision" = 'fit'
    AND lead."processingStatus" IN ('QUALIFIED', 'DROPPED')
);
