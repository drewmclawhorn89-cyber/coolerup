do $$
declare d text;
begin
  select pg_get_functiondef('public.safety_ban_account(uuid,text,text)'::regprocedure) into d;
  d := replace(d, '''Auto Ban'', now(), true, true, ''auto'')', '''Auto Ban'', now(), true, true, ''ban'')');
  d := replace(d, 'kind         = coalesce(public.banned_users.kind, ''auto'');', 'kind         = ''ban'';');
  execute d;
  select pg_get_functiondef('public.am_strike_ladder()'::regprocedure) into d;
  d := replace(d, 'perform public.safety_ban_account(v_uid, ''Auto Ban: 3 strikes'', v_name);',
    'begin perform public.safety_ban_account(v_uid, ''Auto Ban: 3 strikes'', v_name); exception when others then raise warning ''strike ban failed: %'', sqlerrm; end;');
  execute d;
end $$;