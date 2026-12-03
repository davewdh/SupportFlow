-- AlterTable
ALTER TABLE "OutboxEvent" ADD COLUMN     "generation" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "AuthRateWindow" (
    "key" CHAR(64) NOT NULL,
    "window" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AuthRateWindow_pkey" PRIMARY KEY ("key","window")
);

-- CreateIndex
CREATE INDEX "AuthRateWindow_expiresAt_idx" ON "AuthRateWindow"("expiresAt");
