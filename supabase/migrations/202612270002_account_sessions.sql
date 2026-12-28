begin;

-- Shared-key prototype records have no trustworthy per-user ownership. Keep their schema and bucket separate.
create table public.lectura_accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('student', 'lecturer', 'admin')),
  approved boolean not null default false,
  approved_by uuid references public.lectura_accounts(id) on delete set null,
  approved_at timestamptz,
  check (not approved or (role = 'lecturer' and approved_at is not null))
);

create table public.lectura_sessions (
  id uuid primary key,
  owner_id uuid not null references public.lectura_accounts(id),
  title text not null check (char_length(title) between 1 and 120),
  code text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index lectura_sessions_owner on public.lectura_sessions(owner_id, created_at desc);

create table public.lectura_session_decks (
  id uuid primary key,
  session_id uuid not null references public.lectura_sessions(id) on delete cascade,
  page_count integer not null check (page_count > 0),
  created_at timestamptz not null default now()
);
create index lectura_session_decks_session on public.lectura_session_decks(session_id, created_at, id);

create table public.lectura_session_members (
  session_id uuid not null references public.lectura_sessions(id) on delete cascade,
  student_id uuid not null references public.lectura_accounts(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (session_id, student_id)
);
create index lectura_session_members_student on public.lectura_session_members(student_id, joined_at desc);

create table public.lectura_session_guests (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.lectura_sessions(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  joined_at timestamptz not null default now()
);
create index lectura_session_guests_session on public.lectura_session_guests(session_id);

alter table public.lectura_accounts enable row level security;
alter table public.lectura_sessions enable row level security;
alter table public.lectura_session_decks enable row level security;
alter table public.lectura_session_members enable row level security;
alter table public.lectura_session_guests enable row level security;
revoke all on public.lectura_accounts, public.lectura_sessions, public.lectura_session_decks, public.lectura_session_members,
  public.lectura_session_guests from public, anon, authenticated, service_role;
grant select on public.lectura_accounts to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lectura-session-decks', 'lectura-session-decks', false, 20971520, array['application/pdf']);

create function public.lectura_register_account(p_id uuid, p_role text)
returns table (id uuid, role text, approved boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if p_role not in ('student', 'lecturer') or p_role is null then return; end if;
  insert into public.lectura_accounts as a (id, role) values (p_id, p_role)
    on conflict on constraint lectura_accounts_pkey do nothing;
  return query select a.id, a.role, a.approved from public.lectura_accounts a where a.id = p_id;
end;
$$;

create function public.lectura_approve_lecturer(p_admin uuid, p_lecturer uuid)
returns table (id uuid, role text, approved boolean)
language sql security definer set search_path = '' as $$
  update public.lectura_accounts a
  set approved = true, approved_by = coalesce(a.approved_by, p_admin), approved_at = coalesce(a.approved_at, now())
  where a.id = p_lecturer and a.role = 'lecturer' and exists (
    select 1 from public.lectura_accounts admin where admin.id = p_admin and admin.role = 'admin'
  )
  returning a.id, a.role, a.approved;
$$;

create function public.lectura_session_create(p_id uuid, p_owner uuid, p_title text, p_code text, p_deck uuid, p_pages integer)
returns table (id uuid, title text, code text, closed_at timestamptz, participant_count bigint)
language sql security definer set search_path = '' as $$
  with session as (
    insert into public.lectura_sessions as s (id, owner_id, title, code)
    select p_id, p_owner, p_title, p_code from public.lectura_accounts a
    where a.id = p_owner and a.role = 'lecturer' and a.approved
    returning s.id, s.title, s.code, s.closed_at
  ), deck as (
    insert into public.lectura_session_decks (id, session_id, page_count)
    select p_deck, s.id, p_pages from session s returning session_id
  )
  select s.id, s.title, s.code, s.closed_at, 0::bigint from session s join deck d on d.session_id = s.id;
$$;

create function public.lectura_session_join(p_student uuid, p_code text)
returns table (id uuid, title text, closed_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare target public.lectura_sessions%rowtype;
begin
  if not exists (select 1 from public.lectura_accounts a where a.id = p_student and a.role = 'student') then return; end if;
  select s.* into target from public.lectura_sessions s where s.code = p_code for update;
  if not found or target.closed_at is not null then return; end if;
  insert into public.lectura_session_members (session_id, student_id) values (target.id, p_student)
    on conflict do nothing;
  return query select target.id, target.title, target.closed_at;
end;
$$;

create function public.lectura_session_join_guest(p_code text, p_hash text, p_reuse boolean)
returns table (id uuid, title text, closed_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare target public.lectura_sessions%rowtype;
begin
  select s.* into target from public.lectura_sessions s where s.code = p_code for update;
  if not found or target.closed_at is not null then return; end if;
  if p_reuse then
    if not exists (select 1 from public.lectura_session_guests g where g.token_hash = p_hash and g.session_id = target.id) then return; end if;
  else
    insert into public.lectura_session_guests (session_id, token_hash) values (target.id, p_hash)
      on conflict (token_hash) do nothing;
    if not found then return; end if;
  end if;
  return query select target.id, target.title, target.closed_at;
end;
$$;

create function public.lectura_guest_identity(p_hash text)
returns table (id uuid, session_id uuid)
language sql stable security definer set search_path = '' as $$
  select g.id, g.session_id from public.lectura_session_guests g
  join public.lectura_sessions s on s.id = g.session_id
  where g.token_hash = p_hash and s.closed_at is null;
$$;

create function public.lectura_session_read(p_actor uuid, p_role text, p_id uuid)
returns table (id uuid, title text, code text, closed_at timestamptz, participant_count bigint)
language sql stable security definer set search_path = '' as $$
  select s.id, s.title,
    case when p_role = 'lecturer' and s.closed_at is null then s.code end,
    s.closed_at,
    case when p_role = 'lecturer' then
      (select count(*) from public.lectura_session_members m where m.session_id = s.id) +
      (select count(*) from public.lectura_session_guests g where g.session_id = s.id)
    end
  from public.lectura_sessions s
  left join public.lectura_accounts a on a.id = p_actor and a.role = p_role
  left join public.lectura_session_members m on m.session_id = s.id and m.student_id = a.id
  where (p_id is null or s.id = p_id) and (
    (p_role = 'lecturer' and a.approved and s.owner_id = a.id)
    or (p_role = 'student' and m.student_id is not null)
    or (p_role = 'guest' and p_id is not null and s.closed_at is null and exists (
      select 1 from public.lectura_session_guests g where g.id = p_actor and g.session_id = s.id
    ))
  )
  order by coalesce(m.joined_at, s.created_at) desc, s.id;
$$;

create function public.lectura_session_first_deck(p_actor uuid, p_role text, p_id uuid)
returns table (storage_path text)
language sql stable security definer set search_path = '' as $$
  select d.session_id::text || '/' || d.id::text || '.pdf'
  from public.lectura_session_read(p_actor, p_role, p_id) s
  join public.lectura_session_decks d on d.session_id = s.id
  where p_id is not null
  order by d.created_at, d.id limit 1;
$$;

create function public.lectura_session_close(p_owner uuid, p_id uuid)
returns table (id uuid, title text, closed_at timestamptz)
language sql security definer set search_path = '' as $$
  update public.lectura_sessions s set closed_at = coalesce(s.closed_at, now())
  where s.id = p_id and s.owner_id = p_owner and exists (
    select 1 from public.lectura_accounts a where a.id = p_owner and a.role = 'lecturer' and a.approved
  )
  returning s.id, s.title, s.closed_at;
$$;

revoke all on function public.lectura_register_account(uuid,text), public.lectura_approve_lecturer(uuid,uuid),
  public.lectura_session_create(uuid,uuid,text,text,uuid,integer), public.lectura_session_join(uuid,text),
  public.lectura_session_join_guest(text,text,boolean), public.lectura_guest_identity(text),
  public.lectura_session_read(uuid,text,uuid), public.lectura_session_first_deck(uuid,text,uuid),
  public.lectura_session_close(uuid,uuid) from public, anon, authenticated;
grant execute on function public.lectura_register_account(uuid,text), public.lectura_approve_lecturer(uuid,uuid),
  public.lectura_session_create(uuid,uuid,text,text,uuid,integer), public.lectura_session_join(uuid,text),
  public.lectura_session_join_guest(text,text,boolean), public.lectura_guest_identity(text),
  public.lectura_session_read(uuid,text,uuid), public.lectura_session_first_deck(uuid,text,uuid),
  public.lectura_session_close(uuid,uuid) to service_role;

commit;
