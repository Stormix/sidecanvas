import { createHash, randomUUID } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authRoute, userId, userSession } from "../src/auth";

const origin = "https://canvas.example.com";
const shoo = "https://shoo.dev";
const audience = "origin:" + origin;
const env = {
  APP_ORIGIN: origin,
  SESSION_SECRET: randomUUID(),
  DEV_AUTH: "1",
};
const subject = "ps_local_fixture";
const { publicKey, privateKey } = await generateKeyPair("ES256");
const key = { ...(await exportJWK(publicKey)), kid: "test", alg: "ES256" };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Only the two external endpoints are simulated. The Worker still verifies
// the PKCE handoff, signature, claims and its own session cookie.
async function startLogin(claims: JWTPayload = {}, signingKey = privateKey) {
  const token = await new SignJWT({
    iss: shoo,
    aud: audience,
    sub: subject,
    pairwise_sub: subject,
    jti: randomUUID(),
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 300,
    ...claims,
  })
    .setProtectedHeader({ alg: "ES256", kid: key.kid })
    .sign(signingKey);
  const exchange = vi.fn((_options: RequestInit) =>
    Response.json({ id_token: token }),
  );
  vi.stubGlobal("fetch", async (url: string, options: RequestInit) => {
    if (url === shoo + "/token") return exchange(options);
    if (url === shoo + "/.well-known/jwks.json")
      return Response.json({ keys: [key] });
    throw new Error("Unexpected outbound request");
  });

  const login = await authRoute(
    new Request(origin + "/auth/login?next=/me"),
    env,
  );
  const authorize = new URL(login.headers.get("location") ?? "");
  const params = authorize.searchParams;
  const cookie = login.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  const state = params.get("state");
  const callback = (query = `state=${state}&code=once`) =>
    authRoute(
      new Request(origin + "/shoo/callback?" + query, { headers: { cookie } }),
      env,
    );
  return { authorize, params, state, exchange, callback };
}

it("binds the Shoo code to this origin and issues an expiring session for the pairwise ID", async () => {
  const { authorize, params, exchange, callback } = await startLogin();
  expect(authorize.origin + authorize.pathname).toBe(shoo + "/authorize");
  expect(params.get("client_id")).toBe(audience);
  expect(params.get("redirect_uri")).toBe(origin + "/shoo/callback");
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("state")).toBeTruthy();

  const response = await callback();
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/me");
  const options = exchange.mock.calls[0]?.[0];
  expect(options).toMatchObject({ method: "POST", redirect: "manual" });
  const form = new URLSearchParams(String(options?.body));
  expect(form.get("grant_type")).toBe("authorization_code");
  expect(form.get("code")).toBe("once");
  expect(form.get("client_id")).toBe(audience);
  expect(form.get("redirect_uri")).toBe(params.get("redirect_uri"));
  const verifier = form.get("code_verifier") ?? "";
  expect(verifier).toMatch(/^[a-zA-Z0-9_-]{43}$/);
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
    params.get("code_challenge"),
  );

  const cookie = response.headers
    .getSetCookie()
    .find((c) => c.startsWith("__Host-sidecanvas_session="));
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Secure");
  const request = new Request(origin + "/api/me", {
    headers: { cookie: cookie?.split(";")[0] ?? "" },
  });
  const session = await userSession(request, env);
  if (!session) throw new Error("Expected a signed-in user");
  expect(session.id).toBe(subject);
  expect(session.expiresAt).toBeGreaterThan(Date.now());
  expect(await userId(request, env)).toBe(subject);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(session.expiresAt - 1);
  expect(await userId(request, env)).toBe(subject);
  vi.setSystemTime(session.expiresAt);
  expect(await userSession(request, env)).toBeNull();
});

it("rejects redirects from the token endpoint without forwarding the code", async () => {
  const { callback, exchange } = await startLogin();
  exchange.mockReturnValueOnce(
    Response.redirect("https://example.invalid/", 307),
  );
  const result = await callback();
  expect(result.status).toBe(401);
  expect(exchange).toHaveBeenCalledOnce();
  expect(exchange.mock.calls[0]?.[0].redirect).toBe("manual");
  expect(result.headers.get("set-cookie")).not.toContain("sidecanvas_session");
  expect(console.error).toHaveBeenCalledWith({
    event: "sign_in_failed",
    error: "Shoo code exchange returned HTTP 307",
  });
});

it("rejects mismatched state and ambiguous callbacks before the code exchange", async () => {
  const { callback, exchange, state } = await startLogin();
  for (const query of [
    "state=wrong&code=once",
    "error=denied",
    `state=${state}&code=a&code=b`,
  ]) {
    expect((await callback(query)).status).toBe(400);
  }
  expect(exchange).not.toHaveBeenCalled();
});

it.each([
  { iss: "https://another.invalid" },
  { aud: "origin:http://localhost:8787" },
  { aud: [audience, "origin:https://another.invalid"] },
  { pairwise_sub: "ps_other" },
  { exp: 1 },
  { iat: Math.floor(Date.now() / 1000) + 3600 },
  { jti: "" },
])("rejects invalid Shoo identity claims %j", async (claims) => {
  const { callback } = await startLogin(claims);
  const response = await callback();
  expect(response.status).toBe(401);
  expect(response.headers.get("set-cookie")).not.toContain(
    "sidecanvas_session",
  );
});

it("rejects a token signed with a different key", async () => {
  const other = await generateKeyPair("ES256");
  const { callback } = await startLogin({}, other.privateKey);
  expect((await callback()).status).toBe(401);
});
