CREATE TABLE public.free_coin_claims (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
 username text,
 claimed_at timestamptz NOT NULL DEFAULT now(),
 venmo_clicked boolean NOT NULL DEFAULT true,
 coins_given integer NOT NULL DEFAULT 10 CHECK (coins_given >= 0)
);
CREATE INDEX free_coin_claims_user_idx ON public.free_coin_claims(user_id, claimed_at DESC);
CREATE INDEX free_coin_claims_claimed_idx ON public.free_coin_claims(claimed_at DESC);
CREATE UNIQUE INDEX free_coin_claims_one_per_day_idx ON public.free_coin_claims(user_id, ((claimed_at AT TIME ZONE 'UTC')::date));
GRANT SELECT ON public.free_coin_claims TO authenticated;
GRANT ALL ON public.free_coin_claims TO service_role;
ALTER TABLE public.free_coin_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY "users and admins read free coin claims" ON public.free_coin_claims FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR (SELECT public.coin_admin_ok()));
CREATE TABLE public.diamond_exchanges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 diamonds integer NOT NULL CHECK (diamonds > 0),
 coins integer NOT NULL CHECK (coins > 0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX diamond_exchanges_user_idx ON public.diamond_exchanges(user_id, created_at DESC);
GRANT SELECT ON public.diamond_exchanges TO authenticated;
GRANT ALL ON public.diamond_exchanges TO service_role;
ALTER TABLE public.diamond_exchanges ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read own diamond exchanges" ON public.diamond_exchanges FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE TABLE public.deleted_content (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 table_name text NOT NULL,
 row_id uuid,
 row_data jsonb NOT NULL,
 deleted_at timestamptz NOT NULL DEFAULT now(),
 deleted_by text,
 reason text
);
CREATE INDEX deleted_content_table_idx ON public.deleted_content(table_name, deleted_at DESC);
REVOKE ALL ON public.deleted_content FROM public, anon, authenticated;
GRANT ALL ON public.deleted_content TO service_role;
ALTER TABLE public.deleted_content ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.report_email_config (
 id text PRIMARY KEY DEFAULT 'default',
 provider text,
 resend_api_key text,
 sendgrid_api_key text,
 smtp_host text,
 smtp_port integer,
 smtp_user text,
 smtp_pass text,
 from_email text,
 webhook_url text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.report_email_config FROM public, anon, authenticated;
GRANT ALL ON public.report_email_config TO service_role;
ALTER TABLE public.report_email_config ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.tiktok_accounts, public.tiktok_imports, public.tiktok_publishes TO service_role;
ALTER POLICY "owners read own tiktok publishes" ON public.tiktok_publishes USING (user_id = (SELECT auth.uid()));
ALTER POLICY "owners read own tiktok imports" ON public.tiktok_imports USING (user_id = (SELECT auth.uid()));
ALTER POLICY "owners insert own tiktok imports" ON public.tiktok_imports WITH CHECK (user_id = (SELECT auth.uid()));
CREATE INDEX tiktok_imports_video_idx ON public.tiktok_imports(video_id);
CREATE INDEX tiktok_publishes_video_idx ON public.tiktok_publishes(video_id);
NOTIFY pgrst, 'reload schema';