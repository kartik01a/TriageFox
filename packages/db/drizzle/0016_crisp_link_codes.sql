-- One-time codes that link a Crisp website to a workspace at plugin install (ADR 0019). The owner gets
-- a code in TriageFox and types it into our settings page inside Crisp; the worker checks Crisp's
-- per-website token and links the website. Only a hash of the code is stored.
CREATE TABLE "crisp_link_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"code_hash" text NOT NULL,
	"created_by" text,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"website_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crisp_link_codes_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE INDEX "crisp_link_codes_org_idx" ON "crisp_link_codes" USING btree ("org_id","created_at");
--> statement-breakpoint
ALTER TABLE "crisp_link_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "crisp_link_codes_tenant_isolation" ON "crisp_link_codes"
  USING ("org_id" = current_setting('app.current_org', true))
  WITH CHECK ("org_id" = current_setting('app.current_org', true));
--> statement-breakpoint
-- For the widget Crisp shows inside its inbox: is this website linked to a workspace? (yes/no only)
CREATE FUNCTION "crisp_website_linked"(p_website_id text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM connections
    WHERE provider = 'crisp' AND status = 'active' AND metadata ->> 'websiteId' = p_website_id
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "crisp_website_linked"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "crisp_website_linked"(text) TO triagefox_app;
--> statement-breakpoint
-- The in-Crisp settings page has no workspace session: find which workspace an unused, unexpired code
-- belongs to (ids and the workspace name to confirm with, nothing else).
CREATE FUNCTION "crisp_link_code_lookup"(p_code_hash text)
RETURNS TABLE (code_id uuid, org_id text, created_by text, org_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT k.id, k.org_id, k.created_by, o.name
  FROM crisp_link_codes k
  JOIN organization o ON o.id = k.org_id
  WHERE k.code_hash = p_code_hash AND k.used_at IS NULL AND k.expires_at > now()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "crisp_link_code_lookup"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "crisp_link_code_lookup"(text) TO triagefox_app;
