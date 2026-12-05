CREATE TABLE public.bot_accounts (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  handle text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.bot_accounts TO anon, authenticated;
GRANT ALL ON public.bot_accounts TO service_role;
ALTER TABLE public.bot_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can see which accounts are bots" ON public.bot_accounts FOR SELECT TO anon, authenticated USING (true);