import { z } from "zod";

const base = z.object({
  PROXY_TRUST_HOPS: z.enum(["0", "1", "2", "3"]).default("0").transform(Number),
});
const production = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  JWT_SECRET: z.string().min(32),
  WEB_ORIGIN: z
    .url({ protocol: /^https$/ })
    .refine((value) => new URL(value).origin === value),
});

export function validateApiConfig(env: NodeJS.ProcessEnv = process.env) {
  const settings = base.safeParse(env);
  if (!settings.success)
    throw new Error("Invalid API configuration: PROXY_TRUST_HOPS");
  if (env.NODE_ENV === "production") {
    const result = production.safeParse(env);
    if (!result.success) {
      const missing = result.error.issues
        .map(({ path }) => path.join("."))
        .join(", ");
      throw new Error(`Invalid API configuration: ${missing}`);
    }
  }
  return { proxyHops: settings.data.PROXY_TRUST_HOPS };
}
