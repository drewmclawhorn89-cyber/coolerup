DELETE FROM public.follows
WHERE follower_id IS NULL
  AND lower(btrim(regexp_replace(following_username, '^@+', ''))) = 'drewmclawhorn3'
  AND follower_username ~* '^coolerup_fan_[0-9]{5}$'
  AND created_at >= timestamptz '2026-10-01 00:00:00+00'
  AND created_at < timestamptz '2026-10-01 00:00:00+00' + interval '10251 seconds';
