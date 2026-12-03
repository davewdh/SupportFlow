import { z } from "zod";
import { email, text, uuid, version } from "../common/http.js";
import {
  Priority,
  TicketStatus,
  Visibility,
} from "../generated/prisma/client.js";

export const page = {
  limit: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(1).max(100))
    .optional(),
  cursor: z.string().max(512).optional(),
};
const timestamp = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));
const tagIds = z
  .array(uuid)
  .max(25)
  .transform((ids) => [...new Set(ids)]);
const ticketFields = z.strictObject({
  subject: text(200),
  description: text(10_000),
  requesterEmail: email,
  requesterName: text(100),
  priority: z.enum(Priority),
  dueAt: timestamp.nullable().optional(),
  tagIds: tagIds.optional(),
});
export const createTicket = ticketFields;
export const editTicket = ticketFields
  .partial()
  .extend(version)
  .refine((value) => Object.keys(value).length > 1);
export const assignTicket = z.strictObject({
  ...version,
  assigneeMemberId: uuid.nullable(),
});
export const changeStatus = z.strictObject({
  ...version,
  status: z.enum(TicketStatus),
});
export const ticketVersion = z.strictObject(version);
export const addComment = z.strictObject({
  body: text(10_000),
  visibility: z.enum(Visibility),
});
export const tagName = z.strictObject({ name: text(50) });
export const listTickets = z
  .strictObject({
    ...page,
    q: text(100).optional(),
    status: z.enum(TicketStatus).optional(),
    priority: z.enum(Priority).optional(),
    assigneeMemberId: z.union([uuid, z.literal("unassigned")]).optional(),
    tagId: uuid.optional(),
    createdFrom: timestamp.optional(),
    createdTo: timestamp.optional(),
    archived: z.enum(["true", "false"]).optional(),
    sort: z
      .enum(["createdAt", "updatedAt", "priority", "dueAt"])
      .default("createdAt"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .refine(
    ({ createdFrom, createdTo }) =>
      !createdFrom || !createdTo || createdFrom < createdTo,
  );
export const listPage = z.strictObject(page);
export const dateRange = z
  .strictObject({ from: timestamp.optional(), to: timestamp.optional() })
  .refine(({ from, to }) => !from || !to || from < to);
