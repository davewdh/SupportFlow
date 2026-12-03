import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { z } from "zod";
import type {
  Prisma,
  Ticket,
  TicketStatus,
} from "../generated/prisma/client.js";
import { Database } from "../infra/database.js";
import {
  audit,
  requireRole,
  tenantWrite,
  type Member,
} from "../organizations/tenant.js";
import { ticketWhere } from "./ticket-filters.js";
import { paginate } from "./pagination.js";
import type {
  addComment,
  createTicket,
  dateRange,
  editTicket,
  listPage,
  listTickets,
} from "./ticket.input.js";

const ticketInclude = {
  tags: { select: { tag: { select: { id: true, name: true } } } },
} as const;
const commentInclude = {
  author: { select: { id: true, user: { select: { displayName: true } } } },
} as const;
const transitions: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  OPEN: ["IN_PROGRESS", "RESOLVED"],
  IN_PROGRESS: ["WAITING_FOR_CUSTOMER", "RESOLVED"],
  WAITING_FOR_CUSTOMER: ["IN_PROGRESS", "RESOLVED"],
  RESOLVED: ["CLOSED", "IN_PROGRESS"],
  CLOSED: ["IN_PROGRESS"],
};
const openStatuses: TicketStatus[] = [
  "OPEN",
  "IN_PROGRESS",
  "WAITING_FOR_CUSTOMER",
];
const managers = ["OWNER", "ADMIN", "MANAGER"] as const;

async function findTicket(
  db: Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  const ticket = await db.ticket.findUnique({
    where: { organizationId_id: { organizationId, id } },
    include: ticketInclude,
  });
  if (!ticket) throw new NotFoundException("Ticket not found");
  return ticket;
}

function eventFields(member: Member, ticketId: string) {
  return {
    ticketId,
    organizationId: member.organizationId,
    actorMemberId: member.id,
  };
}
async function record(
  tx: Prisma.TransactionClient,
  member: Member,
  ticketId: string,
  type: string,
  details: Prisma.InputJsonValue,
  replyTo?: string,
) {
  await tx.ticketActivity.create({
    data: { ...eventFields(member, ticketId), type, details },
  });
  await audit(tx, member, type, ticketId, details);
  if (
    type === "TICKET_CREATED" ||
    type === "ASSIGNMENT_CHANGED" ||
    type === "STATUS_CHANGED" ||
    type === "COMMENT_ADDED"
  ) {
    await tx.outboxEvent.create({
      data: {
        organizationId: member.organizationId,
        kind: type,
        resourceId: ticketId,
        context: {
          actorMemberId: member.id,
          details,
          ...(replyTo ? { replyTo } : {}),
        },
      },
    });
  }
}
async function replaceTags(
  tx: Prisma.TransactionClient,
  organizationId: string,
  ticketId: string,
  tagIds: string[],
) {
  const count = await tx.tag.count({
    where: { organizationId, id: { in: tagIds } },
  });
  if (count !== tagIds.length) throw new NotFoundException("Tag not found");
  await tx.ticketTag.deleteMany({ where: { organizationId, ticketId } });
  if (tagIds.length)
    await tx.ticketTag.createMany({
      data: tagIds.map((tagId) => ({ organizationId, ticketId, tagId })),
    });
}
function requireEdit(member: Member, ticket: Ticket) {
  if (ticket.assigneeMemberId !== member.id) requireRole(member, ...managers);
}

@Injectable()
export class TicketsService {
  constructor(private readonly database: Database) {}

  async list(member: Member, input: z.infer<typeof listTickets>) {
    const { limit, cursor, sort, direction } = input;
    const where = ticketWhere(member.organizationId, input);
    const orderBy: Prisma.TicketOrderByWithRelationInput[] = [
      sort === "dueAt"
        ? { dueAt: { sort: direction, nulls: "last" } }
        : { [sort]: direction },
      { id: direction },
    ];
    const db = this.database.db;
    return paginate(
      { limit, cursor },
      [where, orderBy],
      (take, id) =>
        db.ticket.findMany({
          where,
          orderBy,
          take,
          ...(id ? { cursor: { id }, skip: 1 } : {}),
          include: ticketInclude,
        }),
      (id) =>
        db.ticket.findFirst({ where: { ...where, id }, select: { id: true } }),
    );
  }

  get(member: Member, id: string) {
    return findTicket(this.database.db, member.organizationId, id);
  }

  create(member: Member, { tagIds, ...input }: z.infer<typeof createTicket>) {
    return tenantWrite(this.database, member, async (tx, current) => {
      const org = await tx.organization.update({
        where: { id: current.organizationId },
        data: { nextTicketNumber: { increment: 1 } },
      });
      const ticket = await tx.ticket.create({
        data: {
          ...input,
          organizationId: org.id,
          number: org.nextTicketNumber - 1,
        },
      });
      if (tagIds) await replaceTags(tx, org.id, ticket.id, tagIds);
      await record(tx, current, ticket.id, "TICKET_CREATED", {
        number: ticket.number,
      });
      return findTicket(tx, org.id, ticket.id);
    });
  }

  update(
    member: Member,
    id: string,
    { version, tagIds, ...input }: z.infer<typeof editTicket>,
  ) {
    return this.mutate(member, id, version, async (tx, current, ticket) => {
      requireEdit(current, ticket);
      if (tagIds) await replaceTags(tx, current.organizationId, id, tagIds);
      await record(tx, current, id, "TICKET_UPDATED", {
        fields: [...Object.keys(input), ...(tagIds ? ["tagIds"] : [])],
      });
      return input;
    });
  }

  assign(
    member: Member,
    id: string,
    version: number,
    assigneeMemberId: string | null,
  ) {
    return this.mutate(member, id, version, async (tx, current, ticket) => {
      if (ticket.assigneeMemberId !== null || assigneeMemberId !== current.id)
        requireRole(current, ...managers);
      if (assigneeMemberId) {
        const target = await tx.organizationMember.findFirst({
          where: {
            organizationId: current.organizationId,
            id: assigneeMemberId,
            removedAt: null,
          },
        });
        if (!target) throw new NotFoundException("Assignee not found");
      }
      if (assigneeMemberId === ticket.assigneeMemberId)
        throw new ConflictException("Assignment is already current");
      const previousMemberId = ticket.assigneeMemberId;
      await tx.ticketAssignmentHistory.create({
        data: {
          ...eventFields(current, id),
          previousMemberId,
          nextMemberId: assigneeMemberId,
        },
      });
      await record(tx, current, id, "ASSIGNMENT_CHANGED", {
        previous: previousMemberId,
        next: assigneeMemberId,
      });
      return { assigneeMemberId };
    });
  }

  changeStatus(
    member: Member,
    id: string,
    version: number,
    status: TicketStatus,
  ) {
    return this.mutate(member, id, version, async (tx, current, ticket) => {
      requireEdit(current, ticket);
      if (ticket.status === "CLOSED") requireRole(current, ...managers);
      if (!transitions[ticket.status].includes(status))
        throw new ConflictException("Invalid status transition");
      const resolution =
        status === "RESOLVED"
          ? { resolvedAt: new Date(), resolvedByMemberId: current.id }
          : status === "IN_PROGRESS"
            ? { resolvedAt: null, resolvedByMemberId: null }
            : {};
      await record(tx, current, id, "STATUS_CHANGED", {
        previous: ticket.status,
        next: status,
      });
      return { ...resolution, status };
    });
  }

  archive(member: Member, id: string, version: number, archived: boolean) {
    return this.mutate(
      member,
      id,
      version,
      async (tx, current, ticket) => {
        requireRole(current, ...managers);
        if (Boolean(ticket.archivedAt) === archived)
          throw new ConflictException("Archive state is already current");
        let assigneeMemberId = ticket.assigneeMemberId;
        if (!archived && assigneeMemberId) {
          const target = await tx.organizationMember.findFirst({
            where: {
              organizationId: current.organizationId,
              id: assigneeMemberId,
              removedAt: null,
            },
          });
          if (!target) {
            await tx.ticketAssignmentHistory.create({
              data: {
                ...eventFields(current, id),
                previousMemberId: assigneeMemberId,
              },
            });
            await record(tx, current, id, "ASSIGNMENT_CHANGED", {
              previous: assigneeMemberId,
              next: null,
            });
            assigneeMemberId = null;
          }
        }
        await record(
          tx,
          current,
          id,
          archived ? "TICKET_ARCHIVED" : "TICKET_RESTORED",
          {},
        );
        return { archivedAt: archived ? new Date() : null, assigneeMemberId };
      },
      true,
    );
  }

  private mutate(
    member: Member,
    id: string,
    version: number,
    action: (
      tx: Prisma.TransactionClient,
      member: Member,
      ticket: Ticket,
    ) => Promise<Prisma.TicketUncheckedUpdateInput>,
    allowArchived = false,
  ) {
    return tenantWrite(this.database, member, async (tx, current) => {
      const ticket = await findTicket(tx, current.organizationId, id);
      if (ticket.version !== version)
        throw new ConflictException("Ticket has changed");
      if (ticket.archivedAt && !allowArchived)
        throw new ConflictException("Ticket is archived");
      const data = await action(tx, current, ticket);
      return tx.ticket.update({
        where: {
          organizationId_id: { organizationId: current.organizationId, id },
          version,
        },
        data: { ...data, version: { increment: 1 } },
        include: ticketInclude,
      });
    });
  }

  comment(member: Member, ticketId: string, input: z.infer<typeof addComment>) {
    return tenantWrite(this.database, member, async (tx, current) => {
      const ticket = await findTicket(tx, current.organizationId, ticketId);
      if (ticket.archivedAt) throw new ConflictException("Ticket is archived");
      const comment = await tx.ticketComment.create({
        data: {
          organizationId: current.organizationId,
          ticketId,
          authorMemberId: current.id,
          ...input,
        },
        include: commentInclude,
      });
      await record(
        tx,
        current,
        ticketId,
        "COMMENT_ADDED",
        {
          commentId: comment.id,
          visibility: comment.visibility,
        },
        comment.visibility === "PUBLIC" ? ticket.requesterEmail : undefined,
      );
      return comment;
    });
  }

  async comments(
    member: Member,
    ticketId: string,
    page: z.infer<typeof listPage>,
  ) {
    const db = this.database.db;
    await this.get(member, ticketId);
    const where = { organizationId: member.organizationId, ticketId };
    return paginate(
      page,
      ["comments", where],
      (take, id) =>
        db.ticketComment.findMany({
          where,
          take,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          ...(id ? { cursor: { id }, skip: 1 } : {}),
          include: commentInclude,
        }),
      (id) =>
        db.ticketComment.findFirst({
          where: { ...where, id },
          select: { id: true },
        }),
    );
  }

  async activity(
    member: Member,
    ticketId: string,
    page: z.infer<typeof listPage>,
  ) {
    const db = this.database.db;
    await this.get(member, ticketId);
    const where = { organizationId: member.organizationId, ticketId };
    const result = await paginate(
      page,
      ["activity", where],
      (take, id) =>
        db.ticketActivity.findMany({
          where,
          take,
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          ...(id ? { cursor: { id }, skip: 1 } : {}),
        }),
      (id) =>
        db.ticketActivity.findFirst({
          where: { ...where, id },
          select: { id: true },
        }),
    );
    const ids = result.data.flatMap((entry) => commentId(entry.details) ?? []);
    const comments = ids.length
      ? await db.ticketComment.findMany({
          where: { ...where, id: { in: ids } },
          include: commentInclude,
        })
      : [];
    const byId = new Map(comments.map((comment) => [comment.id, comment]));
    return {
      ...result,
      data: result.data.map((entry) => ({
        ...entry,
        comment: byId.get(commentId(entry.details) ?? ""),
      })),
    };
  }

  tags(member: Member) {
    return this.database.db.tag.findMany({
      where: { organizationId: member.organizationId },
      orderBy: { normalizedName: "asc" },
    });
  }

  tag(member: Member, name: string, tagId?: string) {
    return tenantWrite(this.database, member, async (tx, current) => {
      requireRole(current, ...managers);
      const data = { name, normalizedName: name.toLowerCase() };
      if (tagId) {
        const tag = await tx.tag.findFirst({
          where: { organizationId: current.organizationId, id: tagId },
        });
        if (!tag) throw new NotFoundException("Tag not found");
        const updated = await tx.tag.update({ where: { id: tag.id }, data });
        await audit(tx, current, "TAG_UPDATED", tagId);
        return updated;
      }
      const created = await tx.tag.create({
        data: { organizationId: current.organizationId, ...data },
      });
      await audit(tx, current, "TAG_CREATED", created.id);
      return created;
    });
  }

  deleteTag(member: Member, tagId: string) {
    return tenantWrite(this.database, member, async (tx, current) => {
      requireRole(current, ...managers);
      const tag = await tx.tag.findFirst({
        where: { organizationId: current.organizationId, id: tagId },
      });
      if (!tag) throw new NotFoundException("Tag not found");
      await tx.ticket.updateMany({
        where: {
          organizationId: current.organizationId,
          tags: { some: { tagId } },
        },
        data: { version: { increment: 1 } },
      });
      await tx.tag.delete({ where: { id: tag.id } });
      await audit(tx, current, "TAG_REMOVED", tagId);
    });
  }

  async summary(member: Member, { from, to }: z.infer<typeof dateRange>) {
    if (from && to && to.getTime() - from.getTime() > 366 * 86_400_000)
      throw new BadRequestException("Date range exceeds 366 days");
    const now = new Date();
    const where: Prisma.TicketWhereInput = {
      organizationId: member.organizationId,
      archivedAt: null,
      createdAt: { gte: from, lt: to },
    };
    const db = this.database.db;
    const [total, open, resolved, overdue] = await db.$transaction(
      [
        db.ticket.count({ where }),
        db.ticket.count({ where: { ...where, status: { in: openStatuses } } }),
        db.ticket.count({
          where: { ...where, status: { in: ["RESOLVED", "CLOSED"] } },
        }),
        db.ticket.count({
          where: { ...where, status: { in: openStatuses }, dueAt: { lt: now } },
        }),
      ],
      { isolationLevel: "RepeatableRead" },
    );
    return { total, open, resolved, overdue };
  }
}

function commentId(details: Prisma.JsonValue) {
  return details &&
    typeof details === "object" &&
    "commentId" in details &&
    typeof details.commentId === "string"
    ? details.commentId
    : undefined;
}
