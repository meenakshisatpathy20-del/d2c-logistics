-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN     "claimedAt" TIMESTAMP(3),
ADD COLUMN     "outboxError" TEXT,
ADD COLUMN     "outboxGen" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "outboxTries" INTEGER NOT NULL DEFAULT 0;

