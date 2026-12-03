import { afterAll, beforeAll, test } from "@jest/globals";
import request from "supertest";
import { createApp } from "../dist/app.js";

let app;
beforeAll(async () => {
  app = await createApp();
  await app.init();
});
afterAll(async () => {
  await app?.close();
});
test("serves the versioned liveness route", async () => {
  await request(app.getHttpServer())
    .get("/api/v1/health/live")
    .expect(200, { data: { status: "ok" } });
});
