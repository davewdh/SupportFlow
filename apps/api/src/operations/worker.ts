import { Queue, Worker } from "bullmq";
import { Logger } from "@nestjs/common";
import { Redis } from "ioredis";
import { createMailTransport } from "../infra/mail-transport.js";
import { z } from "zod";
import type {
  OutboxEvent,
  Prisma,
  Ticket,
} from "../generated/prisma/client.js";
import { Database } from "../infra/database.js";
import { ticketCsv, reportFilters } from "./csv.js";
import type { LiveEvent } from "./events.js";
import { eventChannel, redis } from "./redis.js";

const logger = new Logger("OperationsWorker");
const openStatuses = new Set(["OPEN", "IN_PROGRESS", "WAITING_FOR_CUSTOMER"]);
const contextSchema = z.object({
  actorMemberId: z.uuid().optional(),
  details: z
    .object({
      next: z.uuid().nullable().optional(),
      commentId: z.uuid().optional(),
      visibility: z.string().optional(),
    })
    .optional(),
  dueAt: z.iso.datetime().optional(),
  replyTo: z.email().optional(),
});

function scheduleDeadlines(db: Prisma.TransactionClient) {
  // The unique key includes the deadline and event kind so repeats are safe even across workers.
  return db.$executeRaw`
    INSERT INTO "OutboxEvent" (id, "organizationId", kind, "resourceId", "dedupeKey", context)
    SELECT gen_random_uuid(), t."organizationId", event.kind, t.id, event.key,
           jsonb_build_object('dueAt', deadline.iso)
    FROM "Ticket" t
    CROSS JOIN LATERAL (SELECT to_char(t."dueAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS iso) deadline
    CROSS JOIN LATERAL (
      SELECT (CASE WHEN t."dueAt" <= CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
        THEN 'TICKET_OVERDUE' ELSE 'DEADLINE_REMINDER' END)::"EventKind" AS kind
    ) decision
    CROSS JOIN LATERAL (
      SELECT decision.kind AS kind, t.id || '/' || deadline.iso || '/' || decision.kind::text AS key
    ) event
    WHERE t."archivedAt" IS NULL
      AND t.status IN ('OPEN', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER')
      AND t."dueAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') + interval '24 hours'
      AND NOT EXISTS (SELECT 1 FROM "OutboxEvent" e WHERE e."dedupeKey" = event.key)
    ORDER BY t."dueAt", t.id
    LIMIT 250
    ON CONFLICT ("dedupeKey") DO NOTHING`;
}

function recipientFilter(
  event: OutboxEvent,
  ticket: Ticket,
  context: z.infer<typeof contextSchema>,
): Prisma.OrganizationMemberWhereInput {
  if (event.kind === "TICKET_CREATED") return {};
  if (event.kind === "ASSIGNMENT_CHANGED") {
    return { id: context.details?.next ?? { in: [] } };
  }
  const leaders: Prisma.OrganizationMemberWhereInput = {
    role: { in: ["OWNER", "ADMIN", "MANAGER"] },
  };
  if (!ticket.assigneeMemberId) return leaders;
  const assignee = { id: ticket.assigneeMemberId };
  return event.kind === "STATUS_CHANGED" || event.kind === "COMMENT_ADDED"
    ? { OR: [assignee, leaders] }
    : assignee;
}

async function generateReport(
  db: Prisma.TransactionClient,
  event: OutboxEvent,
) {
  const report = await db.report.findFirst({
    where: {
      id: event.resourceId,
      organizationId: event.organizationId,
      status: "PENDING",
      expiresAt: { gt: new Date() },
    },
  });
  if (!report) return;
  const member = await db.organizationMember.findFirst({
    where: {
      id: report.requesterMemberId,
      organizationId: event.organizationId,
      removedAt: null,
      role: { in: ["OWNER", "ADMIN", "MANAGER"] },
    },
  });
  const csv = member
    ? await ticketCsv(
        db,
        event.organizationId,
        reportFilters.parse(report.filters),
      )
    : null;
  await db.report.updateMany({
    where: {
      id: report.id,
      organizationId: event.organizationId,
      status: "PENDING",
    },
    data: { status: csv === null ? "FAILED" : "READY", csv },
  });
}

export async function startOperationsWorker(database: Database) {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("REDIS_URL is required");
  const prefix = process.env.QUEUE_PREFIX ?? "supportflow";
  const producer = redis(url);
  const consumer = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
    connectTimeout: 4000,
  });
  producer.on("error", () => logger.warn("Redis producer unavailable"));
  consumer.on("error", () => logger.warn("Redis consumer unavailable"));
  try {
    await Promise.all([producer.connect(), consumer.connect()]);
  } catch (error) {
    producer.disconnect();
    consumer.disconnect();
    throw error;
  }
  const queue = new Queue<{ eventId: string; generation?: number }>(
    "operations",
    {
      prefix,
      connection: producer,
    },
  );
  const db = database.db;
  let transport: ReturnType<typeof createMailTransport> | undefined;

  async function deliver(
    event: OutboxEvent,
    to: string | string[],
    subject: string,
    text: string,
  ) {
    if (event.emailSentAt || to.length === 0) return;
    const { SMTP_URL, MAIL_FROM } = process.env;
    if (!SMTP_URL || !MAIL_FROM)
      throw new Error("SMTP configuration unavailable");
    transport ??= createMailTransport(SMTP_URL);
    await transport.sendMail({
      from: MAIL_FROM,
      to,
      subject,
      text,
      messageId: `<${event.id}@supportflow.local>`,
    });
    await db.outboxEvent.update({
      where: { id: event.id },
      data: { emailSentAt: new Date() },
    });
  }

  const worker = new Worker<{ eventId: string; generation?: number }>(
    "operations",
    async ({ data }) => {
      const event = await db.outboxEvent.findUnique({
        where: { id: data.eventId },
      });
      if (
        !event ||
        event.processedAt ||
        event.failedAt ||
        event.generation !== (data.generation ?? 0)
      )
        return;
      if (event.kind === "REPORT_REQUESTED") {
        await db.$transaction(async (tx) => {
          await generateReport(tx, event);
          await tx.outboxEvent.update({
            where: { id: event.id },
            data: { processedAt: new Date() },
          });
        });
        return;
      }

      const context = contextSchema.parse(event.context);
      const ticket = await db.ticket.findUnique({
        where: {
          organizationId_id: {
            organizationId: event.organizationId,
            id: event.resourceId,
          },
        },
      });
      const now = Date.now();
      const deadline =
        event.kind === "DEADLINE_REMINDER" || event.kind === "TICKET_OVERDUE";
      const due = ticket?.dueAt?.getTime();
      const staleDeadline =
        deadline &&
        (!ticket ||
          !openStatuses.has(ticket.status) ||
          ticket.archivedAt ||
          ticket.dueAt?.toISOString() !== context.dueAt ||
          due === undefined ||
          (event.kind === "DEADLINE_REMINDER"
            ? due <= now || due - now > 86_400_000
            : due > now));
      if (!ticket || staleDeadline) {
        await db.outboxEvent.update({
          where: { id: event.id },
          data: { processedAt: new Date() },
        });
        return;
      }
      const recipients = await db.organizationMember.findMany({
        where: {
          organizationId: event.organizationId,
          removedAt: null,
          AND: [
            recipientFilter(event, ticket, context),
            { id: { not: context.actorMemberId } },
          ],
        },
        select: { id: true, user: { select: { email: true } } },
      });
      const notifications = await db.notification.createManyAndReturn({
        data: recipients.map(({ id }) => ({
          organizationId: event.organizationId,
          eventId: event.id,
          recipientMemberId: id,
        })),
        skipDuplicates: true,
      });
      for (const notification of notifications) {
        const message: LiveEvent = {
          organizationId: event.organizationId,
          recipientMemberId: notification.recipientMemberId,
          notificationId: notification.id,
          resourceId: event.resourceId,
          kind: event.kind,
        };
        await producer
          .publish(eventChannel(), JSON.stringify(message))
          .catch(() => logger.warn("Live notification publish failed"));
      }
      if (
        context.replyTo &&
        context.details?.visibility === "PUBLIC" &&
        context.details.commentId
      ) {
        const comment = await db.ticketComment.findFirst({
          where: {
            id: context.details.commentId,
            organizationId: event.organizationId,
            ticketId: ticket.id,
            visibility: "PUBLIC",
          },
        });
        if (comment)
          await deliver(
            event,
            context.replyTo,
            `Support ticket #${ticket.number}`,
            comment.body,
          );
      }
      if (deadline) {
        const label =
          event.kind === "TICKET_OVERDUE"
            ? "is overdue"
            : "is due within 24 hours";
        await deliver(
          event,
          recipients.map(({ user }) => user.email),
          `Ticket #${ticket.number} ${label}`,
          `SupportFlow ticket #${ticket.number} ${label}. Open the workspace to review it.`,
        );
      }
      await db.outboxEvent.update({
        where: { id: event.id },
        data: { processedAt: new Date(), context: {} },
      });
    },
    { prefix, connection: consumer, concurrency: 4 },
  );

  worker.on("error", () => logger.warn("Queue worker unavailable"));
  worker.on("failed", (job) =>
    logger.warn({
      message: "Operations job failed",
      jobId: job?.id,
      eventId: job?.data.eventId,
      attempt: job?.attemptsMade,
    }),
  );
  let dispatch: Promise<void> | undefined;
  let maintenanceAt = 0;
  async function relay() {
    if (Date.now() >= maintenanceAt) {
      maintenanceAt = Date.now() + 30_000;
      await Promise.all([
        scheduleDeadlines(db),
        db.report.updateMany({
          where: { expiresAt: { lte: new Date() }, csv: { not: null } },
          data: { csv: null },
        }),
        db.authRateWindow.deleteMany({
          where: { expiresAt: { lte: new Date() } },
        }),
      ]).catch(() => logger.warn("Operations maintenance failed"));
    }
    const events = await db.outboxEvent.findMany({
      where: { processedAt: null, failedAt: null },
      orderBy: { createdAt: "asc" },
      take: 100,
      select: {
        id: true,
        kind: true,
        resourceId: true,
        organizationId: true,
        generation: true,
      },
    });
    for (const event of events) {
      const job = await queue.add(
        event.kind,
        { eventId: event.id, generation: event.generation },
        {
          jobId:
            event.generation === 0
              ? event.id
              : `${event.id}-${event.generation}`,
          attempts: 5,
          backoff: { type: "exponential", delay: 1000 },
          removeOnComplete: { age: 3600 },
          removeOnFail: { age: 7 * 24 * 3600 },
        },
      );
      if ((await job.getState()) === "failed") {
        await db.$transaction(async (tx) => {
          const marked = await tx.outboxEvent.updateMany({
            where: {
              id: event.id,
              processedAt: null,
              failedAt: null,
              generation: event.generation,
            },
            data: { failedAt: new Date() },
          });
          if (marked.count && event.kind === "REPORT_REQUESTED")
            await tx.report.updateMany({
              where: {
                id: event.resourceId,
                organizationId: event.organizationId,
                status: "PENDING",
              },
              data: { status: "FAILED" },
            });
        });
      }
    }
  }
  const tick = () => {
    dispatch ??= relay()
      .catch(() => logger.warn("Operations outbox relay failed"))
      .finally(() => {
        dispatch = undefined;
      });
  };
  const timer = setInterval(tick, 1000);
  tick();
  return async () => {
    clearInterval(timer);
    await dispatch;
    await worker.close();
    await queue.close();
    producer.disconnect();
    consumer.disconnect();
    transport?.close();
  };
}
