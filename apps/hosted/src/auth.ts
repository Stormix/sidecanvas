import {
  base64url,
  createRemoteJWKSet,
  type JWTPayload,
  jwtVerify,
  SignJWT,
} from "jose";
import * as z from "zod";
import { errorMessage } from "@sidecanvas/shared/text";

export interface AuthEnv {
  APP_ORIGIN: string;
  SESSION_SECRET: string;
  DEV_AUTH?: string;
}

const SHOO = "https://shoo.dev";
const clientId = (env: AuthEnv) => `origin:${env.APP_ORIGIN}`;
const redirectUri = (env: AuthEnv) => `${env.APP_ORIGIN}/shoo/callback`;
const keys = createRemoteJWKSet(new URL("/.well-known/jwks.json", SHOO));
const lifetime = { login: 600, session: 3600 };
const tokenResponse = z.object({ id_token: z.string() });
/** What jose leaves unchecked: a single exact audience, a token ID and the pairwise user ID. */
const identityClaims = (audience: string) =>
  z
    .object({
      aud: z.literal(audience),
      sub: z.string(),
      pairwise_sub: z.string().min(1),
      jti: z.string().min(1),
    })
    .refine((claims) => claims.pairwise_sub === claims.sub, {
      message: "pairwise_sub must equal sub",
    });
type Cookie = keyof typeof lifetime;

export function devAuth(request: Request, env: AuthEnv): boolean {
  const origin = new URL(request.url).origin;
  return (
    env.DEV_AUTH === "1" &&
    (origin === "http://localhost:8787" || origin === "http://127.0.0.1:8787")
  );
}

function cookieName(env: AuthEnv, origin: string, name: Cookie) {
  return `${origin === env.APP_ORIGIN ? "__Host-" : ""}sidecanvas_${name}`;
}

function secret(env: AuthEnv) {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    throw new Error(
      "Set SESSION_SECRET to a random secret of at least 32 bytes.",
    );
  }
  return new TextEncoder().encode(env.SESSION_SECRET);
}

async function setCookie(
  headers: Headers,
  origin: string,
  env: AuthEnv,
  name: Cookie,
  claims?: JWTPayload,
) {
  const maxAge = claims ? lifetime[name] : 0;
  const token = claims
    ? await new SignJWT(claims)
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer(origin)
        .setAudience(name)
        .setIssuedAt()
        .setExpirationTime(`${maxAge}s`)
        .sign(secret(env))
    : "";
  headers.append(
    "Set-Cookie",
    `${cookieName(env, origin, name)}=${token}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax; Path=/${origin === env.APP_ORIGIN ? "; Secure" : ""}`,
  );
}

async function readCookie(request: Request, env: AuthEnv, name: Cookie) {
  const origin = new URL(request.url).origin;
  if (origin !== env.APP_ORIGIN && !devAuth(request, env)) return null;
  const prefix = `${cookieName(env, origin, name)}=`;
  const cookie = request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(prefix));
  if (!cookie) return null;
  const { payload } = await jwtVerify(
    cookie.slice(prefix.length),
    secret(env),
    {
      algorithms: ["HS256"],
      issuer: origin,
      audience: name,
      requiredClaims: ["exp", "iat"],
    },
  ).catch(() => ({ payload: null }));
  return payload;
}

export async function userSession(request: Request, env: AuthEnv) {
  const session = await readCookie(request, env, "session");
  if (!session?.sub || session.exp === undefined) return null;
  return { id: session.sub, expiresAt: session.exp * 1000 };
}

export async function userId(
  request: Request,
  env: AuthEnv,
): Promise<string | null> {
  const session = await userSession(request, env);
  return session?.id ?? null;
}

function returnPath(path: unknown) {
  return typeof path === "string" &&
    /^\/(?:me|b\/[a-zA-Z0-9-]{1,64})?$/.test(path)
    ? path
    : "/";
}

function redirect(headers: Headers, destination: string) {
  headers.set("Location", destination);
  return new Response(null, { status: 303, headers });
}

// Shoo uses a one-time authorization code, S256 PKCE and state. No browser token is accepted.
async function startLogin(headers: Headers, env: AuthEnv, next: string) {
  const state = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  await setCookie(headers, env.APP_ORIGIN, env, "login", {
    state,
    verifier,
    next,
  });
  const params = new URLSearchParams({
    client_id: clientId(env),
    redirect_uri: redirectUri(env),
    state,
    code_challenge: base64url.encode(new Uint8Array(hash)),
    code_challenge_method: "S256",
  });
  return redirect(headers, `${SHOO}/authorize?${params}`);
}

async function exchangeCode(env: AuthEnv, code: string, verifier: string) {
  const response = await fetch(`${SHOO}/token`, {
    method: "POST",
    // Workers supports manual redirects. Reject 3xx below without forwarding the code.
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId(env),
      redirect_uri: redirectUri(env),
      code,
      code_verifier: verifier,
    }),
  });
  if (!response.ok)
    throw new Error(`Shoo code exchange returned HTTP ${response.status}`);
  const { id_token } = tokenResponse.parse(await response.json());
  const { payload } = await jwtVerify(id_token, keys, {
    algorithms: ["ES256"],
    issuer: SHOO,
    audience: clientId(env),
    requiredClaims: ["sub", "pairwise_sub", "exp", "iat", "jti"],
    maxTokenAge: lifetime.login,
    clockTolerance: 60,
  });
  return identityClaims(clientId(env)).parse(payload).pairwise_sub;
}

export async function authRoute(
  request: Request,
  env: AuthEnv,
): Promise<Response> {
  const { pathname, searchParams, origin } = new URL(request.url);
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });
  const local = devAuth(request, env);
  if (origin !== env.APP_ORIGIN && !local) {
    return new Response("Sign-in is unavailable on this origin.", {
      status: 403,
      headers,
    });
  }
  if (pathname === "/auth/logout" && request.method === "POST") {
    if (request.headers.get("Origin") !== origin) {
      return new Response("Invalid origin.", { status: 403, headers });
    }
    await setCookie(headers, origin, env, "login");
    await setCookie(headers, origin, env, "session");
    return Response.json({ ok: true }, { headers });
  }
  if (pathname === "/auth/login" && request.method === "GET") {
    const next = returnPath(searchParams.get("next"));
    if (!local) return startLogin(headers, env, next);
    const sub =
      searchParams.get("user") === "dev-guest" ? "dev-guest" : "dev-owner";
    await setCookie(headers, origin, env, "session", { sub });
    return redirect(headers, next);
  }
  if (
    pathname !== "/shoo/callback" ||
    request.method !== "GET" ||
    origin !== env.APP_ORIGIN
  ) {
    return new Response("Not found.", { status: 404, headers });
  }
  const login = await readCookie(request, env, "login");
  if (
    !login ||
    typeof login.verifier !== "string" ||
    !login.state ||
    searchParams.getAll("state").length !== 1 ||
    searchParams.get("state") !== login.state
  ) {
    return new Response("Sign-in expired. Start again from sidecanvas.", {
      status: 400,
      headers,
    });
  }
  await setCookie(headers, env.APP_ORIGIN, env, "login");
  if (searchParams.has("error")) return redirect(headers, "/");
  const code = searchParams.get("code");
  if (!code || searchParams.getAll("code").length !== 1) {
    return new Response("Invalid sign-in callback.", { status: 400, headers });
  }
  const sub = await exchangeCode(env, code, login.verifier).catch(
    (error: unknown) => {
      console.error({ event: "sign_in_failed", error: errorMessage(error) });
      return null;
    },
  );
  if (!sub) {
    return new Response("Shoo sign-in failed. Try again from sidecanvas.", {
      status: 401,
      headers,
    });
  }
  await setCookie(headers, env.APP_ORIGIN, env, "session", { sub });
  return redirect(headers, returnPath(login.next));
}
