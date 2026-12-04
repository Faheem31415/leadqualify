import { z } from 'zod';

export const generatedPromptsSchema = z.object({
  companyFitPrompt: z.string().min(20),
  titleFitPrompt: z.string().min(20),
});

export const fitDecisionItemSchema = z.object({
  leadId: z.string().min(1),
  decision: z.enum(['fit', 'no_fit']),
  reason: z.string().min(1).max(500),
});

export const fitDecisionBatchSchema = z.object({
  results: z.array(fitDecisionItemSchema),
});

export type GeneratedPromptsOutput = z.infer<typeof generatedPromptsSchema>;
export type FitDecisionItemOutput = z.infer<typeof fitDecisionItemSchema>;
export type FitDecisionBatchOutput = z.infer<typeof fitDecisionBatchSchema>;
