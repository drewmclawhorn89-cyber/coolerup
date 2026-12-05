CREATE TABLE public.user_settings (
  user_id uuid PRIMARY KEY,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.user_settings TO anon, authenticated;
GRANT INSERT, UPDATE ON public.user_settings TO authenticated;
GRANT ALL ON public.user_settings TO service_role;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY user_settings_read ON public.user_settings FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY user_settings_insert_own ON public.user_settings FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY user_settings_update_own ON public.user_settings FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.enforce_who_can_comment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  owner_id uuid;
  rule text;
  owner_handle text;
  me_handle text;
BEGIN
  SELECT v.user_id INTO owner_id FROM public.videos v WHERE v.id = NEW.video_id;
  IF owner_id IS NULL OR owner_id = NEW.user_id THEN RETURN NEW; END IF;
  SELECT s.settings->>'who-comment' INTO rule FROM public.user_settings s WHERE s.user_id = owner_id;
  IF rule IS NULL OR rule = 'Everyone' THEN RETURN NEW; END IF;
  IF rule = 'Only me' THEN
    RAISE EXCEPTION 'This creator has turned off comments.';
  END IF;
  IF rule = 'Friends' THEN
    SELECT handle INTO owner_handle FROM public.profiles WHERE id = owner_id;
    SELECT handle INTO me_handle FROM public.profiles WHERE id = NEW.user_id;
    IF NOT (
      EXISTS (SELECT 1 FROM public.follows WHERE follower_username = me_handle AND following_username = owner_handle)
      AND EXISTS (SELECT 1 FROM public.follows WHERE follower_username = owner_handle AND following_username = me_handle)
    ) THEN
      RAISE EXCEPTION 'Only friends can comment on this video.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.enforce_who_can_comment() FROM public, anon, authenticated;

CREATE TRIGGER enforce_who_can_comment BEFORE INSERT ON public.comments
FOR EACH ROW EXECUTE FUNCTION public.enforce_who_can_comment();