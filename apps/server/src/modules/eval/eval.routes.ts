import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { AppConfig } from "../../config.js";
import type { EvalService } from "./eval.service.js";
import { createEvalActorsSchema, evalActorsResponseSchema } from "./eval.schema.js";

export interface EvalRoutesDeps {
  evalService: EvalService;
  config: AppConfig;
}

export const evalRoutes: FastifyPluginAsync<EvalRoutesDeps> = async (fastify, deps) => {
  if (!deps.config.EVAL_HOOKS) {
    return;
  }
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    "/api/eval/actors",
    {
      schema: {
        tags: ["Eval"],
        summary: "Provision test riders, restaurants, and customers (requires EVAL_HOOKS=true)",
        body: createEvalActorsSchema,
        response: { 200: evalActorsResponseSchema },
      },
    },
    async (request) => {
      return deps.evalService.createActors(request.body);
    }
  );
};
