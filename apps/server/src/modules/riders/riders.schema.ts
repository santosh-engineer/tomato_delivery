import { z } from "zod";

export const riderIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const riderOfferParamSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
});

export const locationPingSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});

export const riderOnlineSchema = z.object({
  online: z.boolean(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
});

export type LocationPingInput = z.infer<typeof locationPingSchema>;
