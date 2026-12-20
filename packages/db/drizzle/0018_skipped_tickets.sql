-- A Slack or Discord destination can skip tickets below its minimum priority (ADR 0020).
ALTER TABLE "destination_tickets" DROP CONSTRAINT "destination_tickets_status_check";
--> statement-breakpoint
ALTER TABLE "destination_tickets" ADD CONSTRAINT "destination_tickets_status_check"
  CHECK ("status" IN ('pending', 'ok', 'failed', 'broken', 'skipped'));
