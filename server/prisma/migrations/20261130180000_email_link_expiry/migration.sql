-- NOT-05 (KAN-103): account emails carry a one-time link; the outbox stops retrying and wipes the body by then.
ALTER TABLE "email_message" ADD COLUMN "linkExpiresAt" TIMESTAMP(3);
