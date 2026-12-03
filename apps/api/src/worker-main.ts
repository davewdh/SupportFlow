import { Logger } from "@nestjs/common";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Database } from "./infra/database.js";
import { startOperationsWorker } from "./operations/worker.js";

config({
  path: fileURLToPath(new URL("../../../.env", import.meta.url)),
  quiet: true,
});
const database = new Database();
const stop = await startOperationsWorker(database);
new Logger("Worker").log("Operations worker ready");
async function shutdown() {
  await stop();
  await database.onModuleDestroy();
}
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
