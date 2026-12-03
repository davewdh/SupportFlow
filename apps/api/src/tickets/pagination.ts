import { createHash } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

type Page = { cursor?: string; limit?: number };
const cursorPayload = z.tuple([z.uuid(), z.string()]);

export async function paginate<T extends { id: string }>(
  { cursor, limit = 25 }: Page,
  scope: unknown,
  load: (limit: number, cursorId?: string) => Promise<T[]>,
  exists: (cursorId: string) => Promise<unknown>,
) {
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(scope))
    .digest("base64url");
  let cursorId: string | undefined;
  if (cursor) {
    try {
      const [id, hash] = cursorPayload.parse(
        JSON.parse(Buffer.from(cursor, "base64url").toString()),
      );
      if (hash !== fingerprint || !(await exists(id)))
        throw new BadRequestException("Invalid cursor");
      cursorId = id;
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof z.ZodError)
        throw new BadRequestException("Invalid cursor");
      throw error;
    }
  }
  const rows = await load(limit + 1, cursorId);
  const data = rows.slice(0, limit);
  const last = rows.length > limit ? data.at(-1) : undefined;
  return {
    data,
    meta: {
      nextCursor: last
        ? Buffer.from(JSON.stringify([last.id, fingerprint])).toString(
            "base64url",
          )
        : null,
    },
  };
}
