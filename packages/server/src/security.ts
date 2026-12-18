import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import {
  AUTH_HEADER,
  AUTH_SCHEME,
  HOST,
  SESSION_COOKIE,
} from "@sidecanvas/shared/constants";

export function newSecret(): string {
  return randomBytes(32).toString("hex");
}

/** Constant-time string equality; hashing first makes the inputs equal length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Cookies are scoped by host, not port, so two boards on 127.0.0.1 would overwrite each other's
 * cookie under one name. The port suffix keeps every board's session separate.
 */
export function sessionCookieName(port: number): string {
  return `${SESSION_COOKIE}_${port}`;
}

export function sessionCookieHeader(port: number, value: string): string {
  return `${sessionCookieName(port)}=${value}; HttpOnly; SameSite=Strict; Path=/`;
}

export function readCookie(
  headers: IncomingHttpHeaders,
  name: string,
): string | null {
  const header = headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export function readBearer(headers: IncomingHttpHeaders): string | null {
  const header = headers[AUTH_HEADER];
  if (typeof header !== "string") return null;
  const [scheme, value] = header.trim().split(/\s+/, 2);
  return scheme?.toLowerCase() === AUTH_SCHEME.toLowerCase() && value
    ? value
    : null;
}

export type Gate = {
  port: number;
  token: string;
  sessionSecret: string;
  /** Extra trusted browser origin (the Vite dev server), or null. */
  devOrigin: string | null;
};

/** Host must name this server on loopback; anything else is DNS rebinding or a stray client. */
export function isAllowedHost(
  headers: IncomingHttpHeaders,
  port: number,
): boolean {
  const host = headers.host?.toLowerCase();
  return host === `${HOST}:${port}` || host === `localhost:${port}`;
}

/** The board's own origins, plus the Vite dev server's only when SIDECANVAS_DEV_ORIGIN is set. */
export function allowedOrigins(gate: Gate): string[] {
  const own = [`http://${HOST}:${gate.port}`, `http://localhost:${gate.port}`];
  return gate.devOrigin ? [...own, gate.devOrigin] : own;
}

/** An Origin that is present but not ours (including the opaque "null") is foreign. */
export function originVerdict(
  headers: IncomingHttpHeaders,
  gate: Gate,
): "absent" | "ok" | "foreign" {
  const origin = headers.origin;
  if (origin === undefined) return "absent";
  return allowedOrigins(gate).includes(origin.toLowerCase()) ? "ok" : "foreign";
}

/** Browsers label cross-origin subresource requests; refuse them on the API even without Origin. */
export function isCrossSiteFetch(headers: IncomingHttpHeaders): boolean {
  const site = headers["sec-fetch-site"];
  return site === "cross-site" || site === "same-site";
}

export function hasValidToken(
  headers: IncomingHttpHeaders,
  gate: Gate,
): boolean {
  const bearer = readBearer(headers);
  return bearer !== null && safeEqual(bearer, gate.token);
}

export function isAuthorized(
  headers: IncomingHttpHeaders,
  gate: Gate,
): boolean {
  if (hasValidToken(headers, gate)) return true;
  const cookie = readCookie(headers, sessionCookieName(gate.port));
  return cookie !== null && safeEqual(cookie, gate.sessionSecret);
}
