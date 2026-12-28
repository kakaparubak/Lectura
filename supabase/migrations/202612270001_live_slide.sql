begin;

alter table public.lectura_lectures
  add column live_page integer not null default 1 check (live_page > 0);

create function public.lectura_live(p_actor text, p_id uuid)
returns table (page integer, closed_at timestamptz)
language sql stable set search_path = '' as $$
  select l.live_page, l.closed_at from public.lectura_lectures l
  where l.id = p_id and public.lectura_deck_allowed(p_actor, p_id);
$$;

create function public.lectura_set_live(p_id uuid, p_page integer)
returns table (page integer, closed_at timestamptz)
language sql set search_path = '' as $$
  update public.lectura_lectures l set live_page = p_page
  where l.id = p_id and l.closed_at is null and p_page > 0
  returning l.live_page, l.closed_at;
$$;

revoke execute on function public.lectura_live(text, uuid), public.lectura_set_live(uuid, integer) from public, anon, authenticated;
grant execute on function public.lectura_live(text, uuid), public.lectura_set_live(uuid, integer) to service_role;

commit;
