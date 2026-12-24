import { z } from "zod";

export const publicRoleSchema = z.enum(["customer", "restaurant", "rider"]);

export const registerSchema = z.object({
  email: z.string().email().max(255).transform((v) => v.trim().toLowerCase()),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  name: z.string().min(1).max(120).transform((v) => v.trim()),
  role: publicRoleSchema,
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  cuisine: z.string().max(80).optional(),
  capacity: z.number().int().min(1).max(10).optional(),
});

export const loginSchema = z.object({
  email: z.string().email().transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1).max(128),
});

export const updateProfileSchema = z.object({
  name: z.string().min(1).max(120).transform((v) => v.trim()).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  cuisine: z.string().max(80).transform((v) => v.trim()).optional(),
  prep_minutes: z.number().int().min(1).max(180).optional(),
  capacity: z.number().int().min(1).max(10).optional(),
});

export const createMenuItemSchema = z.object({
  name: z.string().min(1).max(120).transform((v) => v.trim()),
  description: z.string().max(400).transform((v) => v.trim()).optional(),
  price: z.number().finite().positive().max(100_000),
  available: z.boolean().optional().default(true),
});

export const updateMenuItemSchema = z.object({
  name: z.string().min(1).max(120).transform((v) => v.trim()).optional(),
  description: z.string().max(400).transform((v) => v.trim()).nullable().optional(),
  price: z.number().finite().positive().max(100_000).optional(),
  available: z.boolean().optional(),
});

export const publicUserSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(["customer", "restaurant", "rider", "admin"]),
  email: z.string().email(),
  name: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  cuisine: z.string().nullable().optional(),
  prep_minutes: z.number().int().optional(),
  capacity: z.number().int().optional(),
});

export const authResponseSchema = z.object({
  token: z.string(),
  user: publicUserSchema,
});

export const menuItemResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable(),
  price: z.number(),
  available: z.boolean(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;
