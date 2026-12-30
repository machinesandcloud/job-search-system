-- CreateEnum
CREATE TYPE "CoachBookingStatus" AS ENUM ('held', 'paid', 'confirmed', 'completed', 'canceled', 'no_show');

-- CreateTable
CREATE TABLE "CoachThread" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "awaitingSince" TIMESTAMP(3),
    "replyDueAt" TIMESTAMP(3),
    "priority" BOOLEAN NOT NULL DEFAULT false,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "memberLastReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachMessage" (
    "id" UUID NOT NULL,
    "threadId" UUID NOT NULL,
    "authorType" TEXT NOT NULL,
    "authorUserId" UUID,
    "authorEmail" TEXT,
    "body" TEXT NOT NULL,
    "reviewKind" TEXT,
    "reviewStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachReviewUsage" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "periodKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "messageId" UUID,
    "markedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachReviewUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachAvailabilityWindow" (
    "id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachAvailabilityWindow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachSetting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "CoachBooking" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "accountId" UUID,
    "kind" TEXT NOT NULL,
    "status" "CoachBookingStatus" NOT NULL DEFAULT 'held',
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "weekKey" TEXT NOT NULL,
    "activeSlotKey" TEXT,
    "planAtBooking" TEXT,
    "priceCents" INTEGER NOT NULL DEFAULT 0,
    "stripeCheckoutSessionId" TEXT,
    "stripePaymentIntentId" TEXT,
    "holdExpiresAt" TIMESTAMP(3),
    "meetingUrl" TEXT,
    "memberNote" TEXT,
    "memberTimeZone" TEXT,
    "coachNote" TEXT,
    "refundStatus" TEXT NOT NULL DEFAULT 'none',
    "refundNote" TEXT,
    "canceledAt" TIMESTAMP(3),
    "canceledBy" TEXT,
    "confirmationSentAt" TIMESTAMP(3),
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoachBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachIncludedSessionUsage" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "periodKey" TEXT NOT NULL,
    "bookingId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachIncludedSessionUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CoachThread_userId_key" ON "CoachThread"("userId");

-- CreateIndex
CREATE INDEX "CoachThread_replyDueAt_idx" ON "CoachThread"("replyDueAt");

-- CreateIndex
CREATE INDEX "CoachThread_lastMessageAt_idx" ON "CoachThread"("lastMessageAt");

-- CreateIndex
CREATE INDEX "CoachMessage_threadId_createdAt_idx" ON "CoachMessage"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "CoachMessage_reviewStatus_idx" ON "CoachMessage"("reviewStatus");

-- CreateIndex
CREATE UNIQUE INDEX "CoachReviewUsage_messageId_key" ON "CoachReviewUsage"("messageId");

-- CreateIndex
CREATE INDEX "CoachReviewUsage_userId_periodKey_idx" ON "CoachReviewUsage"("userId", "periodKey");

-- CreateIndex
CREATE INDEX "CoachAvailabilityWindow_weekday_idx" ON "CoachAvailabilityWindow"("weekday");

-- CreateIndex
CREATE UNIQUE INDEX "CoachBooking_activeSlotKey_key" ON "CoachBooking"("activeSlotKey");

-- CreateIndex
CREATE UNIQUE INDEX "CoachBooking_stripeCheckoutSessionId_key" ON "CoachBooking"("stripeCheckoutSessionId");

-- CreateIndex
CREATE INDEX "CoachBooking_userId_startsAt_idx" ON "CoachBooking"("userId", "startsAt");

-- CreateIndex
CREATE INDEX "CoachBooking_weekKey_status_idx" ON "CoachBooking"("weekKey", "status");

-- CreateIndex
CREATE INDEX "CoachBooking_status_startsAt_idx" ON "CoachBooking"("status", "startsAt");

-- CreateIndex
CREATE INDEX "CoachBooking_holdExpiresAt_idx" ON "CoachBooking"("holdExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "CoachIncludedSessionUsage_bookingId_key" ON "CoachIncludedSessionUsage"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "CoachIncludedSessionUsage_userId_periodKey_key" ON "CoachIncludedSessionUsage"("userId", "periodKey");

-- AddForeignKey
ALTER TABLE "CoachThread" ADD CONSTRAINT "CoachThread_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachMessage" ADD CONSTRAINT "CoachMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "CoachThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachReviewUsage" ADD CONSTRAINT "CoachReviewUsage_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "CoachMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachBooking" ADD CONSTRAINT "CoachBooking_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachIncludedSessionUsage" ADD CONSTRAINT "CoachIncludedSessionUsage_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "CoachBooking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

