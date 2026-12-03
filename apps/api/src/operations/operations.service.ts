import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
} from "@nestjs/common";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { Database } from "../infra/database.js";
import {
  audit,
  requireRole,
  tenantWrite,
  type Member,
} from "../organizations/tenant.js";
import { paginate } from "../tickets/pagination.js";
import { page } from "../tickets/ticket.input.js";
import type { reportFilters } from "./csv.js";
import { redis } from "./redis.js";

export const notificationQuery = z.strictObject({
  ...page,
  unread: z.enum(["true", "false"]).optional(),
});
export const auditQuery = z.strictObject({
  ...page,
  action: z.string().max(60).optional(),
  actorId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
export const dashboardQuery = z
  .strictObject({ from: z.iso.date(), to: z.iso.date() })
  .refine(({ from, to }) => {
    const duration = Date.parse(to) - Date.parse(from);
    return duration > 0 && duration <= 366 * 86_400_000;
  }, "Use a date range between 1 and 366 days");

const sortNewest = [{ createdAt: "desc" }, { id: "desc" }] as const;
const reportSelect = {
  id: true,
  createdAt: true,
  expiresAt: true,
  status: true,
} as const;
const managers = ["OWNER", "ADMIN", "MANAGER"] as const;

@Injectable()
export class OperationsService implements OnModuleDestroy {
  private cache?: ReturnType<typeof redis>;

  constructor(private readonly database: Database) {}

  async notifications(
    member: Member,
    { unread, ...paging }: z.infer<typeof notificationQuery>,
  ) {
    const db = this.database.db;
    const owner = {
      organizationId: member.organizationId,
      recipientMemberId: member.id,
    };
    const where = { ...owner, readAt: unread === "true" ? null : undefined };
    const results = await paginate(
      paging,
      ["notifications", where],
      (take, id) =>
        db.notification.findMany({
          where,
          take,
          orderBy: [...sortNewest],
          ...(id ? { cursor: { id }, skip: 1 } : {}),
          select: {
            id: true,
            readAt: true,
            createdAt: true,
            event: { select: { kind: true, resourceId: true } },
          },
        }),
      (id) =>
        db.notification.findFirst({
          where: { ...where, id },
          select: { id: true },
        }),
    );
    return {
      ...results,
      meta: {
        ...results.meta,
        unreadCount: await db.notification.count({
          where: { ...owner, readAt: null },
        }),
      },
    };
  }

  markRead(member: Member, id: string) {
    return tenantWrite(this.database, member, async (tx, current) => {
      const where = {
        id,
        organizationId: current.organizationId,
        recipientMemberId: current.id,
      };
      await tx.notification.updateMany({
        where: { ...where, readAt: null },
        data: { readAt: new Date() },
      });
      const notification = await tx.notification.findFirst({
        where,
        select: { id: true, readAt: true },
      });
      if (!notification) throw new NotFoundException("Notification not found");
      return notification;
    });
  }

  auditLog(
    member: Member,
    { action, actorId, from, to, ...paging }: z.infer<typeof auditQuery>,
  ) {
    requireRole(member, "OWNER", "ADMIN");
    if (from && to && new Date(from) >= new Date(to))
      throw new BadRequestException("Invalid date range");
    const db = this.database.db;
    const where = {
      organizationId: member.organizationId,
      action,
      actorMemberId: actorId,
      createdAt: {
        gte: from ? new Date(from) : undefined,
        lt: to ? new Date(to) : undefined,
      },
    };
    return paginate(
      paging,
      ["audit", where],
      (take, id) =>
        db.auditLog.findMany({
          where,
          take,
          orderBy: [...sortNewest],
          ...(id ? { cursor: { id }, skip: 1 } : {}),
          include: {
            actor: { select: { user: { select: { displayName: true } } } },
          },
        }),
      (id) =>
        db.auditLog.findFirst({
          where: { ...where, id },
          select: { id: true },
        }),
    );
  }

  requestReport(member: Member, input: z.infer<typeof reportFilters>) {
    return tenantWrite(this.database, member, async (tx, current) => {
      requireRole(current, ...managers);
      const count = await tx.report.count({
        where: {
          organizationId: current.organizationId,
          requesterMemberId: current.id,
          createdAt: { gt: new Date(Date.now() - 60 * 60_000) },
        },
      });
      if (count >= 10)
        throw new ConflictException("Report limit reached. Try again later.");
      const report = await tx.report.create({
        data: {
          organizationId: current.organizationId,
          requesterMemberId: current.id,
          filters: JSON.parse(JSON.stringify(input)) as Prisma.InputJsonValue,
          expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
        },
        select: reportSelect,
      });
      await tx.outboxEvent.create({
        data: {
          organizationId: current.organizationId,
          kind: "REPORT_REQUESTED",
          resourceId: report.id,
          context: {},
        },
      });
      await audit(tx, current, "REPORT_REQUESTED", report.id);
      return report;
    });
  }

  reports(member: Member, paging: z.infer<z.ZodObject<typeof page>>) {
    requireRole(member, ...managers);
    const db = this.database.db;
    const where = {
      organizationId: member.organizationId,
      requesterMemberId: member.id,
    };
    return paginate(
      paging,
      ["reports", where],
      (take, id) =>
        db.report.findMany({
          where,
          take,
          orderBy: [...sortNewest],
          ...(id ? { cursor: { id }, skip: 1 } : {}),
          select: reportSelect,
        }),
      (id) =>
        db.report.findFirst({ where: { ...where, id }, select: { id: true } }),
    );
  }

  async report(member: Member, id: string, download: boolean) {
    requireRole(member, ...managers);
    const report = await this.database.db.report.findFirst({
      where: {
        id,
        organizationId: member.organizationId,
        requesterMemberId: member.id,
      },
      select: { ...reportSelect, csv: download },
    });
    if (!report) throw new NotFoundException("Report not found");
    if (download) {
      if (report.expiresAt <= new Date())
        throw new GoneException("Report expired");
      if (
        report.status !== "READY" ||
        report.csv === null ||
        report.csv === undefined
      )
        throw new ConflictException("Report is not ready");
    }
    return report;
  }

  async dashboard(
    member: Member,
    { from, to }: z.infer<typeof dashboardQuery>,
  ) {
    requireRole(member, ...managers);
    const db = this.database.db;
    const organization = await db.organization.findUniqueOrThrow({
      where: { id: member.organizationId },
      select: { timeZone: true },
    });
    const key = `${process.env.QUEUE_PREFIX ?? "supportflow"}:analytics:${member.organizationId}:${organization.timeZone}:${from}:${to}`;
    const cache = this.getCache();
    const saved = await cache?.get(key).catch(() => null);
    if (saved) {
      try {
        return JSON.parse(saved) as unknown;
      } catch {
        /* regenerate malformed cache values */
      }
    }
    const tz = organization.timeZone;
    const cohort = Prisma.sql`"organizationId" = ${member.organizationId}::uuid AND "archivedAt" IS NULL
      AND "createdAt" >= (${from}::date::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC'
      AND "createdAt" < (${to}::date::timestamp AT TIME ZONE ${tz}) AT TIME ZONE 'UTC'`;
    const [totals, statuses, priorities, volume, agents] =
      await db.$transaction(
        [
          db.$queryRaw<
            Array<{
              total: number;
              open: number;
              resolved: number;
              overdue: number;
              averageResolutionMinutes: number | null;
            }>
          >`
        SELECT count(*)::int AS total,
          count(*) FILTER (WHERE status IN ('OPEN','IN_PROGRESS','WAITING_FOR_CUSTOMER'))::int AS open,
          count(*) FILTER (WHERE status IN ('RESOLVED','CLOSED'))::int AS resolved,
          count(*) FILTER (WHERE status IN ('OPEN','IN_PROGRESS','WAITING_FOR_CUSTOMER') AND "dueAt" < CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::int AS overdue,
          avg(extract(epoch FROM "resolvedAt" - "createdAt") / 60)
            FILTER (WHERE status IN ('RESOLVED','CLOSED'))::float8 AS "averageResolutionMinutes"
        FROM "Ticket" WHERE ${cohort}`,
          db.$queryRaw<Array<{ name: string; count: number }>>`
        SELECT status::text AS name, count(*)::int AS count FROM "Ticket" WHERE ${cohort} GROUP BY status ORDER BY status`,
          db.$queryRaw<Array<{ name: string; count: number }>>`
        SELECT priority::text AS name, count(*)::int AS count FROM "Ticket" WHERE ${cohort} GROUP BY priority ORDER BY priority`,
          db.$queryRaw<Array<{ day: string; count: number }>>`
        WITH counts AS (
          SELECT (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${tz})::date AS day, count(*)::int AS count
          FROM "Ticket" WHERE ${cohort} GROUP BY 1
        )
        SELECT to_char(days.day, 'YYYY-MM-DD') AS day, coalesce(count, 0)::int AS count
        FROM generate_series(${from}::date::timestamp, (${to}::date - 1)::timestamp, interval '1 day') AS days(day)
        LEFT JOIN counts c ON c.day = days.day::date ORDER BY days.day`,
          db.$queryRaw<
            Array<{ memberId: string; name: string; resolved: number }>
          >`
        SELECT m.id AS "memberId", u."displayName" AS name, count(*)::int AS resolved
        FROM (
          SELECT "resolvedByMemberId" FROM "Ticket" WHERE ${cohort} AND status IN ('RESOLVED','CLOSED')
        ) as resolved
        JOIN "OrganizationMember" m ON m.id = resolved."resolvedByMemberId" AND m."organizationId" = ${member.organizationId}::uuid
        JOIN "User" u ON u.id = m."userId"
        GROUP BY m.id, u."displayName" ORDER BY count(*) DESC, u."displayName", m.id`,
        ],
        { isolationLevel: "RepeatableRead" },
      );
    const result = {
      ...totals[0],
      statuses,
      priorities,
      volume,
      agents,
      timeZone: tz,
    };
    await cache
      ?.set(key, JSON.stringify(result), "EX", 15)
      .catch(() => undefined);
    return result;
  }

  private getCache() {
    const url = process.env.CACHE_REDIS_URL ?? process.env.REDIS_URL;
    if (!url) return undefined;
    if (!this.cache) {
      this.cache = redis(url);
      this.cache.on("error", () => undefined);
      void this.cache.connect().catch(() => undefined);
    }
    return this.cache;
  }

  onModuleDestroy() {
    this.cache?.disconnect();
  }
}
