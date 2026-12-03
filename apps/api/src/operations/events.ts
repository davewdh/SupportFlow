import { z } from "zod";
import { EventKind } from "../generated/prisma/client.js";

export const liveEvent = z.object({
  organizationId: z.uuid(),
  recipientMemberId: z.uuid(),
  notificationId: z.uuid(),
  resourceId: z.uuid(),
  kind: z.enum(EventKind),
});
export type LiveEvent = z.infer<typeof liveEvent>;
