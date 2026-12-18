import * as z from "zod";
import { okResponseSchema } from "@sidecanvas/shared/api";

/** Only the Worker inserts this marker. Local boards always use origin-relative paths. */
export const isHosted =
  document
    .querySelector('meta[name="sidecanvas-hosted"]')
    ?.getAttribute("content") === "1";
export const boardBase = isHosted
  ? (location.pathname
      .match(/^\/b\/[a-zA-Z0-9_-]+\/?$/)?.[0]
      .replace(/\/$/, "") ?? "")
  : "";
export const boardUrl = location.origin + boardBase;

/** What an agent's checkout runs to link itself to this hosted board. */
export function linkCommand(version: string): string {
  return `npx -y sidecanvas@${version} link ${boardUrl}`;
}

const boardRoleSchema = z.enum(["owner", "edit", "view"]);
export type BoardRole = z.infer<typeof boardRoleSchema>;

const grantRoleSchema = z.enum(["view", "edit", "agent"]);
export type GrantRole = z.infer<typeof grantRoleSchema>;

const accountSchema = z.object({
  id: z.string().nullable(),
  canCreate: z.boolean(),
  boards: z.array(z.object({ id: z.string(), name: z.string() })),
  devAuth: z.boolean(),
});
export type Account = z.infer<typeof accountSchema>;

const grantSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  role: grantRoleSchema,
});
export type Grant = z.infer<typeof grantSchema>;

/** The Worker's account and sharing routes, outside the board API in `API`. */
export const HOSTED = {
  me: { site: true, method: "GET", path: "/api/me", response: accountSchema },
  createBoard: {
    site: true,
    method: "POST",
    path: "/api/boards",
    response: z.object({ id: z.string() }),
  },
  logout: {
    site: true,
    method: "POST",
    path: "/auth/logout",
    response: okResponseSchema,
  },
  join: { method: "POST", path: "/api/join", response: okResponseSchema },
  access: {
    method: "GET",
    path: "/api/access",
    response: z.object({ role: boardRoleSchema }),
  },
  grants: {
    method: "GET",
    path: "/api/grants",
    response: z.object({ grants: z.array(grantSchema) }),
  },
  createGrant: {
    method: "POST",
    path: "/api/grants",
    response: z.object({ id: z.string(), token: z.string() }),
  },
} as const;

export function revokeGrantRoute(id: string) {
  return {
    method: "DELETE",
    path: `/api/grants/${encodeURIComponent(id)}`,
    response: okResponseSchema,
  } as const;
}
