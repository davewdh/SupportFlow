import { describe, expect, test } from "@jest/globals";
import { validateApiConfig } from "../dist/infra/config.js";

describe("production configuration", () => {
  test("requires database, broker, signing secret and an exact HTTPS browser origin", () => {
    expect(() => validateApiConfig({ NODE_ENV: "production" })).toThrow(
      "DATABASE_URL, REDIS_URL, JWT_SECRET, WEB_ORIGIN",
    );
    const env = {
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://localhost:5432/test",
      REDIS_URL: "redis://localhost:6379",
      JWT_SECRET: "x".repeat(64),
      WEB_ORIGIN: "https://supportflow.example.test",
    };
    expect(validateApiConfig(env)).toEqual({ proxyHops: 0 });
    expect(validateApiConfig({ ...env, PROXY_TRUST_HOPS: "1" })).toEqual({
      proxyHops: 1,
    });
    for (const origin of [
      "http://supportflow.example.test",
      "https://supportflow.example.test/path",
    ]) {
      expect(() => validateApiConfig({ ...env, WEB_ORIGIN: origin })).toThrow(
        "WEB_ORIGIN",
      );
    }
    expect(() =>
      validateApiConfig({ ...env, PROXY_TRUST_HOPS: "true" }),
    ).toThrow("PROXY_TRUST_HOPS");
  });
});
