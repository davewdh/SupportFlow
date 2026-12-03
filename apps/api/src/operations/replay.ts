import type { Database } from "../infra/database.js";

export async function replayFailedEvent(database: Database, id: string) {
  return database.db.$transaction(async (tx) => {
    const event = await tx.outboxEvent.findFirst({
      where: { id, failedAt: { not: null }, processedAt: null },
    });
    if (!event) return false;
    const result = await tx.outboxEvent.updateMany({
      where: {
        id,
        failedAt: { not: null },
        processedAt: null,
        generation: event.generation,
      },
      data: { failedAt: null, generation: { increment: 1 } },
    });
    if (result.count !== 1) return false;
    if (event.kind === "REPORT_REQUESTED") {
      const report = await tx.report.updateMany({
        where: {
          id: event.resourceId,
          organizationId: event.organizationId,
          status: "FAILED",
          expiresAt: { gt: new Date() },
        },
        data: { status: "PENDING" },
      });
      if (!report.count)
        throw new Error("The failed report is missing or expired.");
    }
    return true;
  });
}
