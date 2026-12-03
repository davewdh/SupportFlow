import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { uuid } from "./common/http.js";
import { Database } from "./infra/database.js";
import { replayFailedEvent } from "./operations/replay.js";

config({
  path: fileURLToPath(new URL("../../../.env", import.meta.url)),
  quiet: true,
});
const id = uuid.safeParse(process.argv[2]);
if (!id.success || !process.env.DATABASE_URL)
  throw new Error(
    "Supply a failed outbox event UUID and configure DATABASE_URL.",
  );
const database = new Database();
try {
  if (!(await replayFailedEvent(database, id.data)))
    throw new Error("No terminally failed event matched the supplied UUID.");
  console.log("Event is ready for the outbox relay.");
} finally {
  await database.onModuleDestroy();
}
