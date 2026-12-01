-- KAN-123: the daily mail budget alert (kind MAIL_BUDGET) was refused by the check on admin_alert.kind, so the
-- first alert of each day failed. The three existing kinds stay allowed.
ALTER TABLE "admin_alert" DROP CONSTRAINT "admin_alert_kind_check",
  ADD CONSTRAINT "admin_alert_kind_check" CHECK ("kind" IN ('WRONG_AMOUNT', 'PAID_LATE', 'REFUND_FAILED', 'MAIL_BUDGET'));
