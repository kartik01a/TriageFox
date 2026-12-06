-- Chatwoot as a source (ADR 0018).
ALTER TABLE "connections" DROP CONSTRAINT "connections_provider_check";
--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_provider_check"
  CHECK ("provider" IN ('crisp', 'trello', 'jira', 'linear', 'chatwoot'));
--> statement-breakpoint
-- One Chatwoot account (address + account id) belongs to one workspace only, like a Crisp website.
CREATE UNIQUE INDEX "connections_chatwoot_account_unique"
  ON "connections" ((metadata ->> 'baseUrl'), (metadata ->> 'accountId'))
  WHERE provider = 'chatwoot';
--> statement-breakpoint
-- A Chatwoot hook names its connection in the URL. The runtime role cannot read across workspaces, so the
-- webhook route asks this narrow function: the workspace, the ENCRYPTED hook secret (opened with
-- HOOK_SECRETS_KEY), the watched inboxes and the enabled automations. Only for an active connection.
CREATE FUNCTION "chatwoot_hook_routes"(p_connection_id uuid)
RETURNS TABLE (org_id text, hook_secret text, inbox_ids jsonb, automation_id uuid, quiet_window_sec integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.org_id, c.metadata ->> 'hookSecret', c.metadata -> 'inboxIds', a.id,
         COALESCE((a.settings ->> 'quietWindowSec')::integer, 180)
  FROM connections c
  JOIN automations a ON a.source_connection_id = c.id
  WHERE c.id = p_connection_id AND c.provider = 'chatwoot' AND c.status = 'active' AND a.enabled
$$;
--> statement-breakpoint
CREATE FUNCTION "chatwoot_reconcile_targets"()
RETURNS TABLE (org_id text, connection_id uuid, automation_id uuid, quiet_window_sec integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.org_id, c.id, a.id, COALESCE((a.settings ->> 'quietWindowSec')::integer, 180)
  FROM connections c
  JOIN automations a ON a.source_connection_id = c.id
  WHERE c.provider = 'chatwoot' AND c.status = 'active' AND a.enabled
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chatwoot_hook_routes"(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "chatwoot_reconcile_targets"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chatwoot_hook_routes"(uuid) TO triagefox_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "chatwoot_reconcile_targets"() TO triagefox_app;
