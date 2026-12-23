import { config as loadDotenv } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";

loadDotenv({ path: resolve(process.cwd(), ".env") });
loadDotenv({ path: resolve(process.cwd(), "../../.env") });

const boolFromEnv = z
  .string()
  .optional()
  .transform((val) => val === "true" || val === "1");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().min(1).default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    ROLE: z.enum(["all", "api", "worker"]).default("all"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    CORS_ORIGIN: z.string().default("http://localhost:5173"),

    DATABASE_URL: z.string().url("DATABASE_URL must be a valid connection URL"),
    REDIS_URL: z.string().min(1, "REDIS_URL is required"),

    JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
    JWT_EXPIRES_IN: z.string().min(1).default("24h"),

    ADMIN_EMAIL: z.string().email().default("admin@tomato.local"),
    ADMIN_PASSWORD: z.string().min(8).default("admin-change-me-123"),
    ADMIN_NAME: z.string().min(1).default("Tomato Admin"),

    WEBHOOK_SECRET: z.string().min(1, "WEBHOOK_SECRET is required"),

    EVAL_HOOKS: boolFromEnv,
    DEMO_ACCOUNTS_ENABLED: z
      .string()
      .optional()
      .transform((val) => val === undefined || val === "" || val === "true" || val === "1"),
    SURGE_ENABLED: z
      .string()
      .optional()
      .transform((val) => val === undefined || val === "" || val === "true" || val === "1"),
    BATCHING_ENABLED: boolFromEnv,

    DISPATCH_RADIUS_M: z.coerce.number().positive().default(5000),
    DISPATCH_MAX_RADIUS_M: z.coerce.number().positive().default(15000),
    OFFER_TIMEOUT_SECONDS: z.coerce.number().positive().default(30),
    RIDER_OFFLINE_SECONDS: z.coerce.number().positive().default(60),
    RECONCILER_INTERVAL_MS: z.coerce.number().int().positive().default(5000),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(500),
    SWEEPER_INTERVAL_MS: z.coerce.number().int().positive().default(10000),

    RIDER_SPEED_MPS: z.coerce.number().positive().default(8.33),
    ROAD_FACTOR: z.coerce.number().positive().default(1.35),
    DEFAULT_PREP_MINUTES: z.coerce.number().positive().default(15),

    DELAY_PAYMENT_PENDING_MIN: z.coerce.number().positive().default(5),
    DELAY_RESTAURANT_ACCEPT_MIN: z.coerce.number().positive().default(5),
    DELAY_KITCHEN_PREP_MIN: z.coerce.number().positive().default(20),
    DELAY_NO_RIDER_MIN: z.coerce.number().positive().default(3),
    DELAY_PICKUP_MIN: z.coerce.number().positive().default(12),
    DELAY_TRAVEL_MIN: z.coerce.number().positive().default(30),

    LLM_PROVIDER: z.enum(["none", "gemini", "openai"]).default("none"),
    LLM_API_KEY: z.string().optional().default(""),
    LLM_MODEL: z.string().optional().default(""),
    LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(6000),

    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
    RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(40),
    RATE_LIMIT_SUPPORT_MAX: z.coerce.number().int().positive().default(30),
    RATE_LIMIT_GENERAL_MAX: z.coerce.number().int().positive().default(2000),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV === "production" && cfg.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be at least 32 characters in production",
      });
    }
    if (cfg.DISPATCH_MAX_RADIUS_M < cfg.DISPATCH_RADIUS_M) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DISPATCH_MAX_RADIUS_M"],
        message: "DISPATCH_MAX_RADIUS_M must be >= DISPATCH_RADIUS_M",
      });
    }
  });

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }
  return parsed.data;
}
