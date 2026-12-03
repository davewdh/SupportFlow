import type { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import type { listTickets } from "./ticket.input.js";

type Filters = Omit<
  z.infer<typeof listTickets>,
  "sort" | "direction" | "limit" | "cursor"
>;

export function ticketWhere(
  organizationId: string,
  {
    q,
    status,
    priority,
    assigneeMemberId,
    tagId,
    archived,
    createdFrom,
    createdTo,
  }: Filters,
): Prisma.TicketWhereInput {
  return {
    organizationId: organizationId,
    status,
    priority,
    archivedAt: archived === "true" ? { not: null } : null,
    assigneeMemberId:
      assigneeMemberId === "unassigned" ? null : assigneeMemberId,
    createdAt: { gte: createdFrom, lt: createdTo },
    tags: tagId
      ? { some: { tagId, organizationId: organizationId } }
      : undefined,
    OR: q
      ? ["subject", "description", "requesterEmail", "requesterName"].map(
          (key) => ({
            [key]: {
              contains: q.replace(/[\\%_]/g, "\\$&"),
              mode: "insensitive",
            },
          }),
        )
      : undefined,
  };
}
