import { z } from "zod";

export const paymentWebhookSchema = z.object({
  id: z.string().min(1).max(200),
  type: z.literal("payment.succeeded"),
  data: z.object({
    order_id: z.string().uuid(),
    amount: z.number().finite().min(0),
  }),
});

export type PaymentWebhookPayload = z.infer<typeof paymentWebhookSchema>;
