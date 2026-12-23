import { z } from "zod";

export const supportAskSchema = z.object({
  order_id: z.string().uuid(),
  question: z.string().min(1).max(600).transform((v) => v.trim()),
});

export const llmAnswerSchema = z.object({
  explanation: z.string().min(1).max(500),
  claimed_status: z.string().min(1),
  claimed_delay_reason: z.string().min(1),
});

export type SupportAskInput = z.infer<typeof supportAskSchema>;
