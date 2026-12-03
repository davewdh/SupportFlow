import { ticketWhere } from "../tickets/ticket-filters.js";
import type { Prisma } from "../generated/prisma/client.js";
import { z } from "zod";
import { text, uuid } from "../common/http.js";
import { Priority, TicketStatus } from "../generated/prisma/client.js";

export const reportFilters = z
  .strictObject({
    q: text(100).optional(),
    status: z.enum(TicketStatus).optional(),
    priority: z.enum(Priority).optional(),
    assigneeMemberId: z.union([uuid, z.literal("unassigned")]).optional(),
    tagId: uuid.optional(),
    archived: z.enum(["true", "false"]).optional(),
    createdFrom: z.iso.datetime({ offset: true }).optional(),
    createdTo: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    ({ createdFrom, createdTo }) =>
      !createdFrom || !createdTo || new Date(createdFrom) < new Date(createdTo),
  );

function cell(value: string | number | null) {
  const text = String(value ?? "");
  const first = text.trimStart()[0];
  const unsafe =
    (first !== undefined && "=+@-＝＋＠－".includes(first)) ||
    /^[\t\r\n]/.test(text);
  const safe = unsafe ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export async function ticketCsv(
  db: Prisma.TransactionClient,
  organizationId: string,
  input: z.infer<typeof reportFilters>,
) {
  const where = ticketWhere(organizationId, {
    ...input,
    createdFrom: input.createdFrom ? new Date(input.createdFrom) : undefined,
    createdTo: input.createdTo ? new Date(input.createdTo) : undefined,
  });
  const limit = 5000;
  const tickets = await db.ticket.findMany({
    where,
    take: limit + 1,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      number: true,
      subject: true,
      requesterName: true,
      requesterEmail: true,
      status: true,
      priority: true,
      dueAt: true,
      createdAt: true,
    },
  });
  if (tickets.length > limit) return null;
  return (
    [
      [
        "Number",
        "Subject",
        "Requester",
        "Email",
        "Status",
        "Priority",
        "Created at (UTC)",
        "Due at (UTC)",
      ],
      ...tickets.map((ticket) => [
        ticket.number,
        ticket.subject,
        ticket.requesterName,
        ticket.requesterEmail,
        ticket.status,
        ticket.priority,
        ticket.createdAt.toISOString(),
        ticket.dueAt?.toISOString() ?? null,
      ]),
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n") + "\r\n"
  );
}
