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

export const authResponseSchema = z.object({
  token: z.string(),
  user: z.object({
    id: z.string().uuid(),
    role: z.enum(["customer", "restaurant", "rider", "admin"]),
    email: z.string().email(),
    name: z.string(),
    lat: z.number().nullable(),
    lng: z.number().nullable(),
  }),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
