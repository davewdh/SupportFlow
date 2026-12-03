import { createHash } from "node:crypto";
import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { Database } from "../infra/database.js";

const windowMs = 15 * 60 * 1000;
export const accountLimits = { login: 10, mail: 5, token: 8 } as const;

@Injectable()
export class AccountRateLimit {
  constructor(private readonly database: Database) {}

  async consume(action: keyof typeof accountLimits, identity: string) {
    const key = createHash("sha256")
      .update(action)
      .update("\0")
      .update(identity)
      .digest("hex");
    const window = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    const expiresAt = new Date(window.getTime() + windowMs);
    const limit = accountLimits[action];
    // Cap the row at limit + 1 and avoid extra writes once the bucket is blocked.
    const [row] = await this.database.db.$queryRaw<{ attempts: number }[]>`
      INSERT INTO "AuthRateWindow" ("key", "window", "expiresAt") VALUES (${key}, ${window}, ${expiresAt})
      ON CONFLICT ("key", "window") DO UPDATE SET attempts = "AuthRateWindow".attempts + 1
      WHERE "AuthRateWindow".attempts <= ${limit}
      RETURNING attempts`;
    if (!row || row.attempts > limit)
      throw new HttpException(
        "Too many attempts. Try again later.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }
}
