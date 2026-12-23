import pino, { type Logger } from "pino";

export function createLogger(level: string): Logger {
  return pino({
    level,
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "req.headers['x-signature']",
        "password",
        "password_hash",
        "token",
        "jwt",
        "JWT_SECRET",
        "WEBHOOK_SECRET",
        "LLM_API_KEY",
      ],
      censor: "[REDACTED]",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    base: { service: "tomato-live" },
  });
}
