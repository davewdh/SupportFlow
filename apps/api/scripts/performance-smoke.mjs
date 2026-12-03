import { randomBytes, randomUUID } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { createApp } from "../dist/app.js";
import { AuthService } from "../dist/auth/auth.service.js";
import { Database } from "../dist/infra/database.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_test")) {
  throw new Error(
    "Set TEST_DATABASE_URL to a migrated, disposable database ending in _test.",
  );
}
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: databaseUrl,
  JWT_SECRET: randomBytes(32).toString("hex"),
  QUEUE_PREFIX: `supportflow-benchmark-${randomUUID()}`,
  REDIS_URL: process.env.TEST_REDIS_URL ?? "",
});

const app = await createApp();
const db = app.get(Database).db;
const ids = [randomUUID(), randomUUID()];
const email = `performance.${ids[0]}@example.test`;
const password = randomBytes(24).toString("base64url");
const ticketsPerWorkspace = 5000;
let userId;
try {
  const user = await db.user.create({
    data: {
      email,
      displayName: "Performance fixture",
      passwordHash: await hash(password),
      verifiedAt: new Date(),
    },
  });
  userId = user.id;
  await db.$transaction(async (tx) => {
    for (const id of ids) {
      await tx.organization.create({
        data: {
          id,
          name: "Performance fixture",
          timeZone: "UTC",
          nextTicketNumber: ticketsPerWorkspace + 1,
        },
      });
      await tx.$executeRaw`
        INSERT INTO "Ticket" (id, "organizationId", number, subject, description,
          "requesterEmail", "requesterName", status, priority, "createdAt", "updatedAt")
        SELECT gen_random_uuid(), ${id}::uuid, n, 'Inbox request ' || n, 'Synthetic benchmark',
          'customer@example.test', 'Test request', CASE WHEN n % 4 = 0 THEN 'RESOLVED'::"TicketStatus" ELSE 'OPEN'::"TicketStatus" END,
          'MEDIUM'::"Priority", now() - (n || ' minutes')::interval, now()
        FROM generate_series(1, ${ticketsPerWorkspace}::int) AS n`;
    }
    await tx.organizationMember.create({
      data: { organizationId: ids[0], userId, role: "OWNER" },
    });
  });
  await app.listen(0, "127.0.0.1");
  const url = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1/organizations/${ids[0]}`;
  const { accessToken } = await app.get(AuthService).login(email, password);
  const authorization = `Bearer ${accessToken}`;
  const paths = {
    summary: "/analytics/summary",
    queue: "/tickets?status=OPEN&q=Inbox&limit=25",
  };
  const run = async (path, name) => {
    const start = performance.now();
    const response = await fetch(url + path, { headers: { authorization } });
    if (!response.ok)
      throw new Error(`Unexpected ${name} status ${response.status}`);
    const { data } = await response.json();
    if (
      name === "summary"
        ? data.total !== ticketsPerWorkspace
        : data.length !== 25 ||
          data.some((row) => row.organizationId !== ids[0])
    ) {
      throw new Error(`Unexpected ${name} results`);
    }
    return performance.now() - start;
  };
  console.log(
    `Fixture size: ${ticketsPerWorkspace} tickets per workspace, ${ids.length} workspaces`,
  );
  for (const [name, path] of Object.entries(paths)) {
    await run(path, name);
    const timings = [];
    for (let batch = 0; batch < 10; batch++) {
      timings.push(
        ...(await Promise.all(
          Array.from({ length: 5 }, () => run(path, name)),
        )),
      );
    }
    timings.sort((a, b) => a - b);
    const percentile = (p) =>
      timings[Math.ceil(timings.length * p) - 1].toFixed(1);
    console.log(
      `${name}: ${timings.length} requests, concurrency 5, p50 ${percentile(0.5)} ms, p95 ${percentile(0.95)} ms`,
    );
  }
} finally {
  try {
    await db.$transaction([
      db.ticket.deleteMany({ where: { organizationId: { in: ids } } }),
      db.organizationMember.deleteMany({
        where: { organizationId: { in: ids } },
      }),
      db.organization.deleteMany({ where: { id: { in: ids } } }),
      ...(userId ? [db.user.delete({ where: { id: userId } })] : []),
    ]);
  } finally {
    await app.close();
  }
}
