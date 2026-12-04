-- Prevent the same source CSV row from being inserted more than once per campaign.
CREATE UNIQUE INDEX "Lead_campaignId_sourceRowNumber_key" ON "Lead"("campaignId", "sourceRowNumber");
