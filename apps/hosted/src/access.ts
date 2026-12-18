import { createHash, randomBytes } from "node:crypto";
import * as z from "zod";
import { parseWith } from "@sidecanvas/server/http";
import { BOARD_ROLES, type BoardRole } from "@sidecanvas/shared/api";
import { body, deny, json, missing, signIn } from "./http";

const newGrant = z.object({ role: z.enum(BOARD_ROLES).exclude(["owner"]) });
const redemption = z.object({ token: z.string().min(1).max(128) });
type Grant = z.infer<typeof newGrant> & { id: string; createdAt: string };
export type Access = { role: BoardRole; grant: string | null };
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** A redeemed link remains a reference to its grant, so deletion also removes every redemption. */
export class Grants {
  constructor(private readonly sql: SqlStorage) {
    sql.exec(
      "CREATE TABLE IF NOT EXISTS grants (id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, role TEXT NOT NULL, createdAt TEXT NOT NULL)",
    );
    sql.exec(
      "CREATE TABLE IF NOT EXISTS members (user TEXT NOT NULL, grantId TEXT NOT NULL REFERENCES grants(id) ON DELETE CASCADE, PRIMARY KEY(user,grantId))",
    );
  }
  authorize(
    user: string | null,
    owner: string,
    authorization: string | null,
  ): Access {
    if (authorization !== null) {
      const token = /^Bearer ([\w-]{43})$/i.exec(authorization)?.[1];
      if (!token) signIn();
      const found = this.sql
        .exec<Grant>(
          "SELECT * FROM grants WHERE digest=? AND role='agent'",
          digest(token),
        )
        .toArray()[0];
      if (!found) signIn();
      return { role: "agent", grant: found.id };
    }
    if (!user) signIn();
    if (user === owner) return { role: "owner", grant: null };
    const match = this.sql
      .exec<Grant>(
        "SELECT id,role FROM grants JOIN members ON id=grantId WHERE user=? ORDER BY role='edit' DESC LIMIT 1",
        user,
      )
      .toArray()[0];
    if (!match) deny();
    return { role: match.role, grant: match.id };
  }

  check(id: string | null) {
    if (
      id !== null &&
      !this.sql.exec("SELECT 1 FROM grants WHERE id=?", id).toArray().length
    )
      deny();
  }

  async join(request: Request, user: string) {
    const { token } = parseWith(redemption, await body(request));
    const grant = this.sql
      .exec<Grant>(
        "SELECT id FROM grants WHERE digest=? AND role IN ('view','edit')",
        digest(token),
      )
      .toArray()[0];
    if (!grant) deny();
    this.sql.exec(
      "INSERT OR IGNORE INTO members (user,grantId) VALUES(?,?)",
      user,
      grant.id,
    );
    return json({ ok: true });
  }

  async manage(path: string, request: Request, revoke: (id: string) => void) {
    if (path === "/api/grants") {
      if (request.method === "GET") {
        const grants = this.sql
          .exec<Grant>(
            "SELECT id,role,createdAt FROM grants ORDER BY rowid DESC",
          )
          .toArray();
        return json({ grants });
      }
      if (request.method === "POST") {
        const { role } = parseWith(newGrant, await body(request));
        const token = randomBytes(32).toString("base64url");
        const id = crypto.randomUUID();
        this.sql.exec(
          "INSERT INTO grants VALUES(?,?,?,?)",
          id,
          digest(token),
          role,
          new Date().toISOString(),
        );
        return json({ id, token }, 201);
      }
    }
    const id = /^\/api\/grants\/([a-f0-9-]{36})$/.exec(path)?.[1];
    if (!id || request.method !== "DELETE") missing();
    this.sql.exec("DELETE FROM grants WHERE id=?", id);
    revoke(id);
    return json({ ok: true });
  }
}
