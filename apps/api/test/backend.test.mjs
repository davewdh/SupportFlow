import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";
import { hash } from "@node-rs/argon2";
import { io } from "socket.io-client";
import { AccountRateLimit, accountLimits } from "../dist/auth/rate-limit.js";
import { replayFailedEvent } from "../dist/operations/replay.js";
import { AuthService } from "../dist/auth/auth.service.js";
import { startOperationsWorker } from "../dist/operations/worker.js";
import { SMTPServer } from "smtp-server";
import request from "supertest";
import { createApp } from "../dist/app.js";
import { Database } from "../dist/infra/database.js";

const databaseUrl = process.env.TEST_DATABASE_URL;
const origin = "http://localhost:5173";
const password = "a long test passphrase";
const testRunId = randomUUID();
const mbox = new Map();

describe("backend core against PostgreSQL", () => {
  let app;
  let api;
  let smtp;
  let replyAttempts = 0;

  jest.setTimeout(30_000);
  beforeAll(async () => {
    if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith("_test")) {
      throw new Error(
        "Set TEST_DATABASE_URL to a migrated database whose name ends in _test.",
      );
    }
    smtp = new SMTPServer({
      authOptional: true,
      disabledCommands: ["STARTTLS"],
      onData(stream, session, callback) {
        let message = "";
        stream.on("data", (chunk) => {
          message += chunk.toString();
        });
        stream.on("end", () => {
          if (
            message.includes("Phase 5 delivery check") &&
            ++replyAttempts === 1
          ) {
            const temporary = Object.assign(
              new Error("Temporary SMTP failure"),
              { responseCode: 451 },
            );
            callback(temporary);
            return;
          }
          for (const { address } of session.envelope.rcptTo)
            mbox.set(address, message);
          callback();
        });
        stream.on("error", callback);
      },
    });
    await new Promise((resolve, reject) => {
      smtp.once("error", reject);
      smtp.listen(0, "127.0.0.1", resolve);
    });
    Object.assign(process.env, {
      DATABASE_URL: databaseUrl,
      JWT_SECRET: randomBytes(48).toString("hex"),
      WEB_ORIGIN: origin,
      SMTP_URL: `smtp://127.0.0.1:${smtp.server.address().port}`,
      MAIL_FROM: "supportflow@example.test",
      ...(process.env.TEST_REDIS_URL
        ? {
            REDIS_URL: process.env.TEST_REDIS_URL,
            QUEUE_PREFIX: `supportflow-test-${testRunId}`,
          }
        : {}),
    });
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    api = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app?.close();
    if (smtp?.server.listening)
      await new Promise((resolve) => smtp.close(resolve));
  });

  function mailToken(email, kind) {
    const message = mbox
      .get(email)
      ?.replace(/=\r?\n/g, "")
      .replace(/=3D/gi, "=");
    const link = message
      ?.split(/\s/)
      .find((word) => word.includes(`/${kind}#token=`));
    expect(link).toBeTruthy();
    return new URLSearchParams(new URL(link).hash.slice(1)).get("token");
  }

  function auth(path) {
    return `/api/v1/auth/${path}`;
  }

  async function register(label) {
    const email = `${label}.${testRunId}@example.test`;
    await api
      .post(auth("register"))
      .send({ email: email.toUpperCase(), displayName: label, password })
      .expect(202);
    return email;
  }

  async function verify(email) {
    const token = mailToken(email, "verify-email");
    await api.post(auth("verify-email")).send({ token, password }).expect(204);
    return token;
  }

  function login(email, secret = password) {
    return api
      .post(auth("login"))
      .set("Origin", origin)
      .send({ email, password: secret });
  }

  function credentials(response) {
    return {
      token: response.body.data.accessToken,
      cookie: response.headers["set-cookie"][0].split(";")[0],
    };
  }

  async function account(label) {
    const email = await register(label);
    await verify(email);
    return { email, ...credentials(await login(email).expect(200)) };
  }

  function bearer(user) {
    return `Bearer ${user.token}`;
  }

  test("verifies an email with the registration password, rotates refresh tokens, and revokes a replayed family", async () => {
    const email = await register("auth");
    await login(email).expect(401);
    const initial = mailToken(email, "verify-email");
    await api
      .post(auth("verify-email"))
      .send({ token: initial, password: "wrong-passphrase" })
      .expect(400);
    await verify(email);
    await api
      .post(auth("verify-email"))
      .send({ token: initial, password })
      .expect(400);
    const loggedIn = await login(email).expect(200);
    expect(loggedIn.headers["set-cookie"][0]).toMatch(
      /HttpOnly; SameSite=Strict/,
    );
    expect(loggedIn.headers["cache-control"]).toBe("no-store");
    const old = credentials(loggedIn);
    await api.post(auth("refresh")).set("Cookie", old.cookie).expect(403);
    const rotated = credentials(
      await api
        .post(auth("refresh"))
        .set("Origin", origin)
        .set("Cookie", old.cookie)
        .expect(200),
    );
    expect(rotated.cookie).not.toBe(old.cookie);
    await api
      .get("/api/v1/users/me")
      .set("Authorization", bearer(rotated))
      .expect(200);
    await api
      .post(auth("refresh"))
      .set("Origin", origin)
      .set("Cookie", old.cookie)
      .expect(401);
    await api
      .get("/api/v1/users/me")
      .set("Authorization", bearer(rotated))
      .expect(401);
  });

  test("resets a password, revokes previous access, and logs out a new session", async () => {
    const user = await account("reset");
    await api
      .post(auth("forgot-password"))
      .send({ email: user.email })
      .expect(202);
    const token = mailToken(user.email, "reset-password");
    const replacement = "another long passphrase";
    await api
      .post(auth("reset-password"))
      .send({ token, password: replacement })
      .expect(204);
    await api
      .post(auth("reset-password"))
      .send({ token, password })
      .expect(400);
    await login(user.email).expect(401);
    await api
      .get("/api/v1/users/me")
      .set("Authorization", bearer(user))
      .expect(401);
    const renewed = credentials(
      await login(user.email, replacement).expect(200),
    );
    await api
      .post(auth("logout"))
      .set("Origin", origin)
      .set("Cookie", renewed.cookie)
      .expect(204);
    await api
      .get("/api/v1/users/me")
      .set("Authorization", bearer(renewed))
      .expect(401);
  });

  test("enforces tenant isolation, role restrictions, one winning claim, and consistent history", async () => {
    const owner = await account("owner");
    const outsider = await account("outsider");
    const agent1 = await account("agent1");
    const agent2 = await account("agent2");
    const create = (user, name) =>
      api
        .post("/api/v1/organizations")
        .set("Authorization", bearer(user))
        .send({ name })
        .expect(201);
    const firstOrg = (await create(owner, "First org")).body.data.id;
    const secondOrg = (await create(outsider, "Second org")).body.data.id;
    const orgPath = (orgId) => `/api/v1/organizations/${orgId}`;
    const first = orgPath(firstOrg);
    const second = orgPath(secondOrg);
    const get = (user, path) =>
      api.get(path).set("Authorization", bearer(user));
    const post = (user, path, data) =>
      api.post(path).set("Authorization", bearer(user)).send(data);
    const put = (user, path, data) =>
      api.put(path).set("Authorization", bearer(user)).send(data);
    const patch = (user, path, data) =>
      api.patch(path).set("Authorization", bearer(user)).send(data);
    const payload = {
      subject: "Mailbox % access",
      description: "Customer cannot open a mailbox",
      requesterEmail: "customer@example.test",
      requesterName: "Customer",
      priority: "HIGH",
      dueAt: "2026-01-01T00:00:00Z",
    };

    for (const user of [agent1, agent2]) {
      await post(owner, `${first}/invitations`, {
        email: user.email,
        role: "AGENT",
      }).expect(201);
      const token = mailToken(user.email, "accept-invitation");
      await post(outsider, "/api/v1/invitations/accept", { token }).expect(400);
      await post(user, "/api/v1/invitations/accept", { token }).expect(200);
      await post(user, "/api/v1/invitations/accept", { token }).expect(400);
    }

    const members = (await get(owner, `${first}/members`).expect(200)).body
      .data;
    const agentIds = [agent1, agent2].map(
      (user) => members.find((member) => member.user.email === user.email).id,
    );
    await get(outsider, `${first}/tickets`).expect(404);
    await post(agent1, `${first}/invitations`, {
      email: "nobody@example.test",
      role: "ADMIN",
    }).expect(403);
    await patch(agent1, `${first}/members/${agentIds[1]}`, {
      role: "ADMIN",
    }).expect(403);
    await post(owner, `${first}/tickets`, {
      ...payload,
      organizationId: secondOrg,
    }).expect(400);
    await post(owner, `${first}/tickets`, {
      ...payload,
      priority: "INVALID",
    }).expect(400);
    const foreignTag = (
      await post(outsider, `${second}/tags`, { name: "Private tag" }).expect(
        201,
      )
    ).body.data.id;
    await post(owner, `${first}/tickets`, {
      ...payload,
      tagIds: [foreignTag],
    }).expect(404);
    const ownTag = (
      await post(owner, `${first}/tags`, { name: "Mail" }).expect(201)
    ).body.data.id;
    const ticket = (
      await post(owner, `${first}/tickets`, {
        ...payload,
        tagIds: [ownTag],
      }).expect(201)
    ).body.data;
    expect(ticket.number).toBe(1);
    expect(ticket.tags[0].tag.id).toBe(ownTag);
    const path = `${first}/tickets/${ticket.id}`;

    await get(outsider, `${second}/tickets/${ticket.id}`).expect(404);
    await patch(outsider, `${second}/tickets/${ticket.id}`, {
      subject: "Cross tenant",
      version: 1,
    }).expect(404);
    await post(outsider, `${second}/tickets/${ticket.id}/comments`, {
      body: "Cross tenant",
      visibility: "INTERNAL",
    }).expect(404);
    await put(outsider, `${second}/tickets/${ticket.id}/status`, {
      status: "IN_PROGRESS",
      version: 1,
    }).expect(404);
    await patch(agent1, path, { subject: "Not assigned", version: 1 }).expect(
      403,
    );

    const claims = await Promise.all(
      [agent1, agent2].map((user, index) =>
        put(user, `${path}/assignee`, {
          version: 1,
          assigneeMemberId: agentIds[index],
        }),
      ),
    );
    expect(claims.map((claim) => claim.status).sort()).toEqual([200, 409]);
    const winner = claims[0].status === 200 ? agent1 : agent2;
    const winningMember = claims.find((claim) => claim.status === 200).body.data
      .assigneeMemberId;

    await put(winner, `${path}/status`, {
      version: 2,
      status: "CLOSED",
    }).expect(409);
    const editing = (
      await patch(winner, path, {
        version: 2,
        subject: "Updated % mailbox access",
      }).expect(200)
    ).body.data;
    expect(editing.version).toBe(3);
    await post(winner, `${path}/comments`, {
      visibility: "INTERNAL",
      body: "Private note",
    }).expect(201);
    await post(winner, `${path}/comments`, {
      visibility: "PUBLIC",
      body: "We are investigating",
    }).expect(201);
    const summary = (await get(owner, `${first}/analytics/summary`).expect(200))
      .body.data;
    expect(summary).toEqual({ total: 1, open: 1, resolved: 0, overdue: 1 });
    await put(winner, `${path}/status`, {
      version: 3,
      status: "RESOLVED",
    }).expect(200);
    const archived = (
      await post(owner, `${path}/archive`, { version: 4 }).expect(200)
    ).body.data;
    expect(archived.archivedAt).toBeTruthy();
    await post(winner, `${path}/comments`, {
      visibility: "INTERNAL",
      body: "Archived",
    }).expect(409);
    await post(owner, `${path}/restore`, { version: 5 }).expect(200);
    await get(owner, `${first}/tickets?q=%25&tagId=${ownTag}`).expect(
      ({ body }) => {
        expect(body.data.map(({ id }) => id)).toEqual([ticket.id]);
      },
    );
    await post(owner, `${first}/tickets`, {
      ...payload,
      subject: "Separate queue item",
    }).expect(201);
    const firstPage = (await get(owner, `${first}/tickets?limit=1`).expect(200))
      .body;
    const secondPage = (
      await get(
        owner,
        `${first}/tickets?limit=1&cursor=${firstPage.meta.nextCursor}`,
      ).expect(200)
    ).body;
    expect(secondPage.data[0].id).not.toBe(firstPage.data[0].id);
    await get(
      owner,
      `${first}/tickets?limit=1&status=OPEN&cursor=${firstPage.meta.nextCursor}`,
    ).expect(400);

    const timeline = (await get(owner, `${path}/activity`).expect(200)).body
      .data;
    expect(
      timeline.filter(({ type }) => type === "ASSIGNMENT_CHANGED"),
    ).toHaveLength(1);
    expect(
      timeline
        .filter(({ comment }) => comment)
        .map(({ comment }) => comment.visibility)
        .sort(),
    ).toEqual(["INTERNAL", "PUBLIC"]);
    const db = app.get(Database).db;
    const history = await db.ticketAssignmentHistory.findMany({
      where: { organizationId: firstOrg, ticketId: ticket.id },
    });
    expect(history.map(({ nextMemberId }) => nextMemberId)).toEqual([
      winningMember,
    ]);
    await api
      .delete(`${first}/members/${winningMember}`)
      .set("Authorization", bearer(owner))
      .expect(204);
    await get(winner, path).expect(404);
    const remaining = winner === agent1 ? agent2 : agent1;
    const remainingId = agentIds.find((id) => id !== winningMember);
    await post(owner, `${first}/ownership-transfer`, {
      memberId: remainingId,
    }).expect(200);
    await post(owner, `${first}/ownership-transfer`, {
      memberId: remainingId,
    }).expect(403);
    const updated = (await get(remaining, `${first}/members`).expect(200)).body
      .data;
    expect(
      updated.filter(({ role }) => role === "OWNER").map(({ id }) => id),
    ).toEqual([remainingId]);
  });

  const operationsTest = process.env.TEST_REDIS_URL ? test : test.skip;
  operationsTest(
    "delivers authorized live events, retries mail, detects overdue tickets, and generates scoped reports",
    async () => {
      const verifiedAccount = async (name) => {
        const email = `${name}.${testRunId}@example.test`;
        await app.get(Database).db.user.create({
          data: {
            email,
            displayName: name,
            passwordHash: await hash(password),
            verifiedAt: new Date(),
          },
        });
        const { accessToken: token } = await app
          .get(AuthService)
          .login(email, password);
        return { email, token };
      };
      const owner = await verifiedAccount("opsowner");
      const agent = await verifiedAccount("opsagent");
      const outsider = await verifiedAccount("opsoutsider");
      const headers = (user) => ({ Authorization: bearer(user) });
      const createOrg = async (user, name) =>
        (
          await api
            .post("/api/v1/organizations")
            .set(headers(user))
            .send({ name })
            .expect(201)
        ).body.data.id;
      const orgId = await createOrg(owner, "Operations");
      const otherId = await createOrg(outsider, "Other queue");
      const base = `/api/v1/organizations/${orgId}`;
      await api
        .post(`${base}/invitations`)
        .set(headers(owner))
        .send({ email: agent.email, role: "AGENT" })
        .expect(201);
      await api
        .post("/api/v1/invitations/accept")
        .set(headers(agent))
        .send({ token: mailToken(agent.email, "accept-invitation") })
        .expect(200);
      const member = (
        await api.get(`${base}/members`).set(headers(owner)).expect(200)
      ).body.data.find(({ user }) => user.email === agent.email);
      const socketURL = `http://127.0.0.1:${app.getHttpServer().address().port}`;
      const socket = (user) =>
        io(socketURL, {
          transports: ["websocket"],
          autoConnect: false,
          reconnection: false,
          extraHeaders: { Origin: origin },
          auth: { accessToken: user.token, organizationId: orgId },
        });
      const agentSocket = socket(agent);
      const outsiderSocket = socket(outsider);
      const messages = [];
      agentSocket.on("notification.created", (payload) =>
        messages.push(payload),
      );
      const db = app.get(Database);
      let stop;
      async function until(find) {
        for (let count = 0; count < 120; count += 1) {
          const result = await find();
          if (result) return result;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error("Expected operation did not complete");
      }
      try {
        const denied = new Promise((resolve) =>
          outsiderSocket.once("connect_error", resolve),
        );
        outsiderSocket.connect();
        expect((await denied).message).toBe("Unauthorized");
        const connected = new Promise((resolve, reject) => {
          agentSocket.once("connect", resolve);
          agentSocket.once("connect_error", reject);
        });
        agentSocket.connect();
        await connected;
        const requesterEmail = `customer.${testRunId}@example.test`;
        const ticket = (
          await api
            .post(`${base}/tickets`)
            .set(headers(owner))
            .send({
              subject: "=1+1",
              description: "Operations",
              requesterEmail,
              requesterName: "Customer",
              priority: "URGENT",
              dueAt: new Date(Date.now() - 1000).toISOString(),
            })
            .expect(201)
        ).body.data;
        const path = `${base}/tickets/${ticket.id}`;
        await api
          .put(`${path}/assignee`)
          .set(headers(owner))
          .send({ version: 1, assigneeMemberId: member.id })
          .expect(200);
        await api
          .post(`${path}/comments`)
          .set(headers(owner))
          .send({ visibility: "INTERNAL", body: "Internal secret" })
          .expect(201);
        await api
          .post(`${path}/comments`)
          .set(headers(owner))
          .send({ visibility: "PUBLIC", body: "Phase 5 delivery check" })
          .expect(201);
        stop = await startOperationsWorker(db);
        const assignment = await until(() =>
          messages.find(
            ({ kind, resourceId }) =>
              kind === "ASSIGNMENT_CHANGED" && resourceId === ticket.id,
          ),
        );
        await until(() =>
          messages.some(
            ({ kind, resourceId }) =>
              kind === "TICKET_OVERDUE" && resourceId === ticket.id,
          ),
        );
        await until(() =>
          mbox.get(requesterEmail)?.includes("Phase 5 delivery check"),
        );
        expect(replyAttempts).toBe(2);
        expect(mbox.get(requesterEmail)).not.toContain("Internal secret");

        const inbox = (
          await api.get(`${base}/notifications`).set(headers(agent)).expect(200)
        ).body;
        expect(
          inbox.data.filter(({ id }) => id === assignment.notificationId),
        ).toHaveLength(1);
        await api
          .patch(`${base}/notifications/${assignment.notificationId}`)
          .set(headers(owner))
          .expect(404);
        await api
          .patch(`${base}/notifications/${assignment.notificationId}`)
          .set(headers(agent))
          .expect(200);
        await api
          .get(`${base}/notifications`)
          .set(headers(outsider))
          .expect(404);
        await api.get(`${base}/audit-logs`).set(headers(agent)).expect(403);
        await api
          .get(`${base}/audit-logs?action=ASSIGNMENT_CHANGED`)
          .set(headers(owner))
          .expect(200)
          .expect(({ body }) => {
            expect(body.data.map(({ resourceId }) => resourceId)).toEqual([
              ticket.id,
            ]);
          });
        const from = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
        const to = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
        await api
          .get(`${base}/analytics/dashboard?from=${from}&to=${to}`)
          .set(headers(owner))
          .expect(200)
          .expect(({ body }) => {
            expect(body.data.total).toBe(1);
            expect(body.data.overdue).toBe(1);
            expect(
              body.data.volume.reduce((total, entry) => total + entry.count, 0),
            ).toBe(1);
          });
        const report = (
          await api
            .post(`${base}/reports`)
            .set(headers(owner))
            .send({ priority: "URGENT" })
            .expect(202)
        ).body.data;
        await until(
          async () =>
            (await db.db.report.findUnique({ where: { id: report.id } }))
              ?.status === "READY",
        );
        await api
          .get(`/api/v1/organizations/${otherId}/reports/${report.id}/download`)
          .set(headers(outsider))
          .expect(404);
        const csv = await api
          .get(`${base}/reports/${report.id}/download`)
          .set(headers(owner))
          .expect(200);
        expect(csv.text).toContain("'=1+1");
        expect(csv.text).not.toContain("Internal secret");
        const ownerMember = await db.db.organizationMember.findFirstOrThrow({
          where: { organizationId: orgId, role: "OWNER" },
        });
        const failedReport = await db.db.report.create({
          data: {
            organizationId: orgId,
            requesterMemberId: ownerMember.id,
            status: "FAILED",
            filters: { priority: "URGENT" },
            expiresAt: new Date(Date.now() + 60_000),
          },
        });
        const failedEvent = await db.db.outboxEvent.create({
          data: {
            organizationId: orgId,
            kind: "REPORT_REQUESTED",
            resourceId: failedReport.id,
            context: {},
            failedAt: new Date(),
          },
        });
        expect(
          (
            await Promise.all([
              replayFailedEvent(db, failedEvent.id),
              replayFailedEvent(db, failedEvent.id),
            ])
          ).sort(),
        ).toEqual([false, true]);
        await until(
          async () =>
            (await db.db.report.findUnique({ where: { id: failedReport.id } }))
              ?.status === "READY",
        );
        await api
          .get(`${base}/reports/${failedReport.id}/download`)
          .set(headers(owner))
          .expect(200);
        expect(await replayFailedEvent(db, failedEvent.id)).toBe(false);

        expect(
          await db.db.outboxEvent.findMany({
            where: {
              organizationId: orgId,
              resourceId: ticket.id,
              kind: "TICKET_OVERDUE",
            },
          }),
        ).toHaveLength(1);
        await api
          .post(auth("logout"))
          .set("Origin", origin)
          .set(headers(agent))
          .expect(204);
        const disconnected = new Promise((resolve) =>
          agentSocket.once("disconnect", resolve),
        );
        const nextTicket = (
          await api
            .post(`${base}/tickets`)
            .set(headers(owner))
            .send({
              subject: "After sign-out",
              description: "Session revocation check",
              requesterEmail,
              requesterName: "Customer",
              priority: "LOW",
            })
            .expect(201)
        ).body.data;
        await expect(disconnected).resolves.toBe("io server disconnect");
        expect(
          messages.some(({ resourceId }) => resourceId === nextTicket.id),
        ).toBe(false);
      } finally {
        agentSocket.disconnect();
        outsiderSocket.disconnect();
        await stop?.();
      }
    },
    40_000,
  );

  test("enforces account-wide limits atomically and rejects oversized or malformed JSON", async () => {
    const limiter = app.get(AccountRateLimit);
    const email = `rate.${testRunId}@example.test`;
    const attempts = await Promise.allSettled(
      Array.from({ length: accountLimits.login + 4 }, () =>
        limiter.consume("login", email),
      ),
    );
    expect(
      attempts.filter(({ status }) => status === "fulfilled"),
    ).toHaveLength(accountLimits.login);
    // HTTP uses the same normalized bucket. The address need not exist as an account.
    const blocked = await login(email.toUpperCase()).expect(429);
    expect(blocked.body.error.code).toBe("HTTP_429");
    expect(blocked.headers["cache-control"]).toBe("no-store");

    const oversized = await api
      .post(auth("register"))
      .type("json")
      .send(
        JSON.stringify({ email, displayName: "x".repeat(70_000), password }),
      )
      .expect(413);
    expect(oversized.body.error.code).toBe("HTTP_413");
    const malformed = await api
      .post(auth("register"))
      .type("json")
      .send('{"email":')
      .expect(400);
    expect(malformed.body.error.code).toBe("HTTP_400");
    expect(malformed.body.error.message).not.toContain('{"email"');
    const logout = await api
      .post(auth("logout"))
      .set("Origin", origin)
      .set("Authorization", "Bearer invalid")
      .expect(204);
    expect(logout.headers["set-cookie"][0]).toMatch(/supportflow_refresh=;/);
  });

  test("serves body schemas in OpenAPI", async () => {
    const schema = (await api.get("/api/openapi.json").expect(200)).body;
    expect(
      schema.paths["/api/v1/auth/login"].post.requestBody.content[
        "application/json"
      ].schema.required,
    ).toContain("password");
  });
});
