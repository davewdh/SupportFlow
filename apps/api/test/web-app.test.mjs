import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, test } from "@jest/globals";
import request from "supertest";
import { createApp } from "../dist/app.js";

let app;
let directory;
const originalDirectory = process.env.WEB_DIST_DIR;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "supportflow-web-test-"));
  await mkdir(join(directory, "assets"));
  await writeFile(
    join(directory, "index.html"),
    "<html><title>SupportFlow</title></html>",
  );
  await writeFile(
    join(directory, "assets", "app-cafe.js"),
    "console.info('frontend fixture');",
  );
  process.env.WEB_DIST_DIR = directory;
  app = await createApp();
  await app.init();
});

afterAll(async () => {
  if (originalDirectory === undefined) delete process.env.WEB_DIST_DIR;
  else process.env.WEB_DIST_DIR = originalDirectory;
  await app?.close();
  if (directory) await rm(directory, { recursive: true });
});

test("serves deep links and caches built assets without swallowing API or asset failures", async () => {
  const api = request(app.getHttpServer());
  await api
    .get("/w/example/tickets/123")
    .accept("html")
    .expect(200)
    .expect("Cache-Control", "no-cache")
    .expect(/SupportFlow/);
  await api
    .get("/assets/app-cafe.js")
    .expect(200)
    .expect("Cache-Control", "public, max-age=31536000, immutable");
  await api.get("/assets/missing.js").expect(404);
  await api
    .get("/api/v1/unrecognized")
    .accept("html")
    .expect(404)
    .expect("Content-Type", /json/);
  await api.get("/api/v1/health/live").expect(200, { data: { status: "ok" } });
});
