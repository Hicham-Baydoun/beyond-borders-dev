-- ENH-12 (KAN-117): WhatsApp messages next to the emails, for customers who opted in. Every existing message is an
-- email; nobody has opted in yet.
CREATE TYPE "MessageChannel" AS ENUM ('EMAIL', 'WHATSAPP');
ALTER TABLE "email_message" ADD COLUMN "channel" "MessageChannel" NOT NULL DEFAULT 'EMAIL';
CREATE INDEX "email_message_channel_idx" ON "email_message"("channel");
-- The customer a WhatsApp message is for: their consent and phone number are read again just before it is sent.
ALTER TABLE "email_message" ADD COLUMN "customerId" INTEGER;
CREATE INDEX "email_message_customerId_idx" ON "email_message"("customerId");
ALTER TABLE "customer" ADD COLUMN "whatsappOptIn" BOOLEAN NOT NULL DEFAULT false;
