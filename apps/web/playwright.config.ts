import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const origin = "http://127.0.0.1:4373";
const apiOrigin = "http://127.0.0.1:4380";
const database = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const queuePrefix = `supportflow-e2e-${randomBytes(8).toString("hex")}`;
if (!database || !new URL(database).pathname.endsWith("_test")) {
  throw new Error(
    "Set TEST_DATABASE_URL to a migrated database whose name ends in _test.",
  );
}

export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  use: {
    actionTimeout: 8_000,
    baseURL: origin,
    browserName: "chromium",
    trace: "retain-on-failure",
  },
  webServer: [
    {
      cwd: root,
      command: "npm run start -w @supportflow/api",
      url: `${apiOrigin}/api/v1/health/ready`,
      env: {
        NODE_ENV: "test",
        PORT: "4380",
        WEB_ORIGIN: origin,
        DATABASE_URL: database,
        JWT_SECRET: randomBytes(32).toString("hex"),
        SMTP_URL: "smtp://127.0.0.1:1025",
        MAIL_FROM: "supportflow@example.test",
        REDIS_URL: redisUrl ?? "",
        QUEUE_PREFIX: queuePrefix,
      },
    },
    {
      cwd: root,
      command:
        "npm run dev -w @supportflow/web -- --host 127.0.0.1 --port 4373 --strictPort",
      url: origin,
      env: { API_PROXY_TARGET: apiOrigin },
    },
    ...(redisUrl
      ? [
          {
            cwd: root,
            command: "npm run start:worker -w @supportflow/api",
            wait: { stdout: /Operations worker ready/ },
            env: {
              DATABASE_URL: database,
              REDIS_URL: redisUrl,
              QUEUE_PREFIX: queuePrefix,
              SMTP_URL: "smtp://127.0.0.1:1025",
              MAIL_FROM: "supportflow@example.test",
            },
          },
        ]
      : []),
  ],
});
