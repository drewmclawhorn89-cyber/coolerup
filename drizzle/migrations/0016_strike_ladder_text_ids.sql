do $$
declare d text;
begin
  select pg_get_functiondef('public.am_strike_ladder()'::regprocedure) into d;
  d := replace(d, 'w.user_id = v_uid and w.content_id = new.content_id', 'w.user_id = v_uid::text and w.content_id = new.content_id::text');
  d := replace(d, 'values (v_uid, v_name, new.reason, new.content_id, new.content_type, v_level);', 'values (v_uid::text, v_name, new.reason, new.content_id::text, new.content_type, v_level);');
  execute d;
  select pg_get_functiondef('public.am_strike_recount()'::regprocedure) into d;
  d := replace(d, 'where user_id = new.user_id and content_id = new.content_id;', 'where user_id = new.user_id::text and content_id = new.content_id::text;');
  execute d;
end $$;