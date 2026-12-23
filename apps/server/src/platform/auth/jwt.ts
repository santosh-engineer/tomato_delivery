import { SignJWT, jwtVerify } from "jose";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Errors } from "../errors/app-error.js";

export type UserRole = "customer" | "restaurant" | "rider" | "admin";

export interface AuthUser {
  id: string;
  role: UserRole;
  email: string;
  name: string;
}

declare module "fastify" {
  interface FastifyRequest {
    authUser?: AuthUser;
    rawBody?: Buffer;
  }
}

export class JwtService {
  private readonly secretKey: Uint8Array;
  private readonly expiresIn: string;

  constructor(secret: string, expiresIn: string) {
    this.secretKey = new TextEncoder().encode(secret);
    this.expiresIn = expiresIn;
  }

  async sign(user: AuthUser): Promise<string> {
    return new SignJWT({
      role: user.role,
      email: user.email,
      name: user.name,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(this.expiresIn)
      .sign(this.secretKey);
  }

  async verify(token: string): Promise<AuthUser> {
    try {
      const { payload } = await jwtVerify(token, this.secretKey, { algorithms: ["HS256"] });
      const id = payload.sub;
      const role = payload.role;
      const email = payload.email;
      const name = payload.name;
      if (
        typeof id !== "string" ||
        (role !== "customer" && role !== "restaurant" && role !== "rider" && role !== "admin") ||
        typeof email !== "string" ||
        typeof name !== "string"
      ) {
        throw Errors.unauthorized("Invalid token claims");
      }
      return { id, role, email, name };
    } catch {
      throw Errors.unauthorized("Invalid or expired token");
    }
  }
}

export function extractBearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) return null;
  const parts = header.split(" ");
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== "bearer" || !parts[1]) return null;
  return parts[1];
}

export function makeAuthGuard(jwt: JwtService, allowedRoles?: UserRole[]) {
  return async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const token = extractBearerToken(request);
    if (!token) throw Errors.unauthorized("Missing Bearer token");
    const user = await jwt.verify(token);
    request.authUser = user;
    if (allowedRoles && !allowedRoles.includes(user.role)) {
      throw Errors.forbidden(`Role '${user.role}' is not permitted for this resource`);
    }
  };
}

export function requireUser(request: FastifyRequest): AuthUser {
  if (!request.authUser) throw Errors.unauthorized();
  return request.authUser;
}
