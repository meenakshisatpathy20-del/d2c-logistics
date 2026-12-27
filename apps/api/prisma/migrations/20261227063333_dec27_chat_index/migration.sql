-- CreateIndex
CREATE INDEX "ChatMessage_flagIds_idx" ON "ChatMessage" USING GIN ("flagIds");

