begin;

alter table public.lectura_session_decks
  add column name text check (char_length(name) between 1 and 255),
  add column is_initial boolean not null default true,
  add constraint lectura_session_decks_session_id_id unique (session_id, id);
create unique index lectura_session_decks_initial on public.lectura_session_decks(session_id) where is_initial;

create table public.lectura_live_positions (
  session_id uuid primary key references public.lectura_sessions(id) on delete cascade,
  deck_id uuid not null,
  page integer not null check (page > 0),
  revision integer not null check (revision > 0),
  foreign key (session_id, deck_id) references public.lectura_session_decks(session_id, id)
);
alter table public.lectura_live_positions enable row level security;
revoke all on public.lectura_live_positions from public, anon, authenticated, service_role;

create function public.lectura_session_add_deck(p_owner uuid, p_id uuid, p_deck uuid, p_name text, p_pages integer)
returns table (id uuid, name text, page_count integer)
language plpgsql security definer set search_path = '' as $$
declare target public.lectura_sessions%rowtype;
begin
  select s.* into target from public.lectura_sessions s
    join public.lectura_accounts a on a.id = s.owner_id
  where s.id = p_id and s.owner_id = p_owner and a.role = 'lecturer' and a.approved for update of s;
  if not found or target.closed_at is not null then return; end if;
  return query insert into public.lectura_session_decks as d (id, session_id, name, page_count, is_initial)
    values (p_deck, p_id, p_name, p_pages, false) returning d.id, d.name, d.page_count;
end;
$$;

create function public.lectura_session_deck_path(p_actor uuid, p_role text, p_id uuid, p_deck uuid)
returns table (storage_path text)
language sql stable security definer set search_path = '' as $$
  select d.session_id::text || '/' || d.id::text || '.pdf'
  from public.lectura_session_read(p_actor, p_role, p_id) s
  join public.lectura_session_decks d on d.session_id = s.id
  where p_id is not null and (d.id = p_deck or (p_deck is null and d.is_initial));
$$;

create function public.lectura_session_live(p_actor uuid, p_role text, p_id uuid)
returns table (deck_id uuid, page integer, revision integer, closed_at timestamptz, decks jsonb)
language sql stable security definer set search_path = '' as $$
  select coalesce(l.deck_id, initial.id), coalesce(l.page, 1), coalesce(l.revision, 0), s.closed_at,
    (select jsonb_agg(jsonb_build_object('id', d.id, 'name', coalesce(d.name, s.title || '.pdf'), 'page_count', d.page_count)
      order by d.is_initial desc, d.created_at, d.id) from public.lectura_session_decks d where d.session_id = s.id)
  from public.lectura_session_read(p_actor, p_role, p_id) s
  join public.lectura_session_decks initial on initial.session_id = s.id and initial.is_initial
  left join public.lectura_live_positions l on l.session_id = s.id
  where p_id is not null;
$$;

create function public.lectura_session_set_live(p_owner uuid, p_id uuid, p_deck uuid, p_page integer, p_revision integer)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  target public.lectura_sessions%rowtype;
  current_revision integer;
begin
  -- Join, upload, advance, and End use the same session row lock.
  select s.* into target from public.lectura_sessions s
    join public.lectura_accounts a on a.id = s.owner_id
  where s.id = p_id and s.owner_id = p_owner and a.role = 'lecturer' and a.approved for update of s;
  if not found then return 'missing'; end if;
  if target.closed_at is not null then return 'conflict'; end if;
  select l.revision into current_revision from public.lectura_live_positions l where l.session_id = p_id;
  if p_revision is distinct from coalesce(current_revision, 0) then return 'conflict'; end if;
  if not exists (
    select 1 from public.lectura_session_decks d where d.session_id = p_id and d.id = p_deck and p_page between 1 and d.page_count
  ) then return 'invalid'; end if;
  insert into public.lectura_live_positions (session_id, deck_id, page, revision) values (p_id, p_deck, p_page, p_revision + 1)
    on conflict (session_id) do update set deck_id = excluded.deck_id, page = excluded.page, revision = excluded.revision;
  return 'updated';
end;
$$;

revoke all on function public.lectura_session_add_deck(uuid,uuid,uuid,text,integer),
  public.lectura_session_deck_path(uuid,text,uuid,uuid), public.lectura_session_live(uuid,text,uuid),
  public.lectura_session_set_live(uuid,uuid,uuid,integer,integer) from public, anon, authenticated;
grant execute on function public.lectura_session_add_deck(uuid,uuid,uuid,text,integer),
  public.lectura_session_deck_path(uuid,text,uuid,uuid), public.lectura_session_live(uuid,text,uuid),
  public.lectura_session_set_live(uuid,uuid,uuid,integer,integer) to service_role;

commit;
