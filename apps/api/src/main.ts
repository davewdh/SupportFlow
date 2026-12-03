import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createApp } from "./app.js";

config({
  path: fileURLToPath(new URL("../../../.env", import.meta.url)),
  quiet: true,
});
// Render supplies the HTTPS origin after the web service is provisioned.
if (
  process.env.RENDER === "true" &&
  !process.env.WEB_ORIGIN &&
  process.env.RENDER_EXTERNAL_URL
) {
  process.env.WEB_ORIGIN = process.env.RENDER_EXTERNAL_URL;
}
const app = await createApp();
app.enableShutdownHooks();
await app.listen(Number(process.env.PORT ?? 3000));
