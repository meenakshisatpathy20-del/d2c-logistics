-- AlterTable
ALTER TABLE "AgentApproval" ADD COLUMN     "agent" TEXT,
ADD COLUMN     "amount" DECIMAL(12,2),
ADD COLUMN     "confidence" TEXT,
ADD COLUMN     "decisionId" TEXT,
ADD COLUMN     "digest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "evidence" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "firstAt" TIMESTAMP(3),
ADD COLUMN     "firstBy" TEXT,
ADD COLUMN     "needs" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "rule" TEXT,
ADD COLUMN     "undo" TEXT;

-- CreateTable
CREATE TABLE "AgentDecision" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "agent" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "why" TEXT,
    "confidence" TEXT,
    "rule" TEXT,
    "evidence" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "courierCode" TEXT,
    "subjectId" TEXT,
    "amount" DECIMAL(12,2),
    "approvalId" TEXT,
    "sampled" BOOLEAN NOT NULL DEFAULT false,
    "checkedBy" TEXT,
    "checkedAt" TIMESTAMP(3),
    "checkRight" BOOLEAN,
    "reversedAt" TIMESTAMP(3),
    "reversedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentDecision_brandId_tool_createdAt_idx" ON "AgentDecision"("brandId", "tool", "createdAt");

-- CreateIndex
CREATE INDEX "AgentDecision_brandId_sampled_checkedAt_idx" ON "AgentDecision"("brandId", "sampled", "checkedAt");

-- CreateIndex
CREATE INDEX "AgentDecision_subjectId_idx" ON "AgentDecision"("subjectId");

