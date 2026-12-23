import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details: unknown;
    request_id: string;
  };
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details: unknown;

  constructor(statusCode: number, code: string, message: string, details: unknown = null) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const Errors = {
  validation: (message: string, details: unknown = null) =>
    new AppError(400, "VALIDATION_ERROR", message, details),
  unauthorized: (message = "Authentication required") =>
    new AppError(401, "UNAUTHORIZED", message),
  invalidSignature: (message = "Invalid webhook signature") =>
    new AppError(401, "INVALID_SIGNATURE", message),
  forbidden: (message = "Forbidden") => new AppError(403, "FORBIDDEN", message),
  notFound: (message = "Resource not found") => new AppError(404, "NOT_FOUND", message),
  conflict: (code: string, message: string, details: unknown = null) =>
    new AppError(409, code, message, details),
  tooManyRequests: (message = "Too many requests") =>
    new AppError(429, "RATE_LIMITED", message),
};

export function sendError(
  reply: FastifyReply,
  request: FastifyRequest,
  statusCode: number,
  code: string,
  message: string,
  details: unknown = null
): void {
  const payload: ErrorEnvelope = {
    error: {
      code,
      message,
      details,
      request_id: request.id,
    },
  };
  void reply.status(statusCode).send(payload);
}

export function buildErrorHandler() {
  return (error: FastifyError | AppError | ZodError, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof AppError) {
      sendError(reply, request, error.statusCode, error.code, error.message, error.details);
      return;
    }

    if (error instanceof ZodError) {
      sendError(
        reply,
        request,
        400,
        "VALIDATION_ERROR",
        "Request validation failed",
        error.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
      );
      return;
    }

    const fastifyErr = error as FastifyError;
    if (fastifyErr.validation) {
      sendError(
        reply,
        request,
        400,
        "VALIDATION_ERROR",
        fastifyErr.message || "Request validation failed",
        fastifyErr.validation
      );
      return;
    }

    if (fastifyErr.statusCode === 429) {
      sendError(reply, request, 429, "RATE_LIMITED", "Too many requests, please slow down");
      return;
    }

    if (fastifyErr.statusCode === 413) {
      sendError(reply, request, 413, "PAYLOAD_TOO_LARGE", "Request body exceeds size limit");
      return;
    }

    if (
      typeof fastifyErr.statusCode === "number" &&
      fastifyErr.statusCode >= 400 &&
      fastifyErr.statusCode < 500
    ) {
      sendError(
        reply,
        request,
        fastifyErr.statusCode,
        fastifyErr.code || "BAD_REQUEST",
        fastifyErr.message || "Bad request"
      );
      return;
    }

    request.log.error({ err: error }, "Unhandled server error");
    sendError(reply, request, 500, "INTERNAL_ERROR", "An unexpected error occurred");
  };
}
