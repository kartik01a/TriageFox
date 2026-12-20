-- GitHub Issues, Slack and Discord as destinations (ADR 0020).
ALTER TABLE "connections" DROP CONSTRAINT "connections_provider_check";
--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_provider_check"
  CHECK ("provider" IN ('crisp', 'trello', 'jira', 'linear', 'chatwoot', 'github', 'slack', 'discord'));
