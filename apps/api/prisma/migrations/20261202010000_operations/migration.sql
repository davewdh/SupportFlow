-- CreateEnum
CREATE TYPE "EventKind" AS ENUM ('TICKET_CREATED', 'ASSIGNMENT_CHANGED', 'STATUS_CHANGED', 'COMMENT_ADDED', 'DEADLINE_REMINDER', 'TICKET_OVERDUE', 'REPORT_REQUESTED');

-- CreateEnum
CREATE TYPE "ReportState" AS ENUM ('PENDING', 'READY', 'FAILED');

-- CreateTable
CREATE TABLE "OutboxEvent" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "EventKind" NOT NULL,
    "resourceId" UUID NOT NULL,
    "dedupeKey" TEXT,
    "context" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "emailSentAt" TIMESTAMP(3),

    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "recipientMemberId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "requesterMemberId" UUID NOT NULL,
    "status" "ReportState" NOT NULL DEFAULT 'PENDING',
    "filters" JSONB NOT NULL,
    "csv" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OutboxEvent_dedupeKey_key" ON "OutboxEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "OutboxEvent_processedAt_failedAt_createdAt_idx" ON "OutboxEvent"("processedAt", "failedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OutboxEvent_organizationId_id_key" ON "OutboxEvent"("organizationId", "id");

-- CreateIndex
CREATE INDEX "Notification_organizationId_recipientMemberId_readAt_create_idx" ON "Notification"("organizationId", "recipientMemberId", "readAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_recipientMemberId_eventId_key" ON "Notification"("recipientMemberId", "eventId");

-- CreateIndex
CREATE INDEX "Report_organizationId_requesterMemberId_createdAt_idx" ON "Report"("organizationId", "requesterMemberId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_expiresAt_idx" ON "Report"("expiresAt");

-- AddForeignKey
ALTER TABLE "OutboxEvent" ADD CONSTRAINT "OutboxEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organizationId_recipientMemberId_fkey" FOREIGN KEY ("organizationId", "recipientMemberId") REFERENCES "OrganizationMember"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organizationId_eventId_fkey" FOREIGN KEY ("organizationId", "eventId") REFERENCES "OutboxEvent"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_organizationId_requesterMemberId_fkey" FOREIGN KEY ("organizationId", "requesterMemberId") REFERENCES "OrganizationMember"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
