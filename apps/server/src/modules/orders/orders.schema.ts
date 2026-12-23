import { z } from "zod";
import { ORDER_STATUSES } from "./orders.state.js";

export const orderItemInputSchema = z.object({
  menuItemId: z.string().uuid().optional(),
  name: z.string().min(1).max(200),
  qty: z.number().int().min(1).max(100),
  price: z.number().finite().min(0).max(100_000).optional(),
});

export const createOrderSchema = z.object({
  restaurant_id: z.string().uuid(),
  items: z.array(orderItemInputSchema).min(1).max(50),
  dropoff: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
    })
    .optional(),
});

export const updateOrderStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
});

export const orderIdParamSchema = z.object({
  id: z.string().uuid(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
