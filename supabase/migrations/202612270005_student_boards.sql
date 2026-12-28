begin;

create table public.lectura_student_boards (
  session_id uuid not null,
  student_id uuid not null,
  revision integer not null check (revision > 0),
  snapshot jsonb not null check (
    jsonb_typeof(snapshot) = 'object'
    and snapshot ? 'elements' and jsonb_typeof(snapshot->'elements') = 'array'
    and snapshot ? 'files' and jsonb_typeof(snapshot->'files') = 'object'
  ),
  updated_at timestamptz not null default now(),
  primary key (session_id, student_id),
  foreign key (session_id, student_id) references public.lectura_session_members(session_id, student_id) on delete cascade
);

alter table public.lectura_student_boards enable row level security;
revoke all on public.lectura_student_boards from public, anon, authenticated, service_role;

create function public.lectura_board_read(p_student uuid, p_session uuid)
returns table (revision integer, snapshot jsonb)
language sql stable security definer set search_path = '' as $$
  select coalesce(b.revision, 0), b.snapshot
  from public.lectura_session_members m
  join public.lectura_accounts a on a.id = m.student_id and a.role = 'student'
  left join public.lectura_student_boards b using (session_id, student_id)
  where m.student_id = p_student and m.session_id = p_session;
$$;

create function public.lectura_board_save(p_student uuid, p_session uuid, p_revision integer, p_snapshot jsonb)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  saved_revision integer;
begin
  -- Membership stays valid after End. Lock it against removal during the write.
  perform 1 from public.lectura_session_members m
  join public.lectura_accounts a on a.id = m.student_id and a.role = 'student'
  where m.student_id = p_student and m.session_id = p_session
  for key share of m;
  if not found then return null; end if;

  if p_revision = 0 then
    insert into public.lectura_student_boards (session_id, student_id, revision, snapshot)
    values (p_session, p_student, 1, p_snapshot)
    on conflict (session_id, student_id) do nothing
    returning revision into saved_revision;
  else
    update public.lectura_student_boards b
    set revision = b.revision + 1, snapshot = p_snapshot, updated_at = now()
    where b.session_id = p_session and b.student_id = p_student and b.revision = p_revision
    returning b.revision into saved_revision;
  end if;

  if saved_revision is not null then return saved_revision; end if;

  -- A response can be lost after a commit. A retry of the same save needs no new write.
  select b.revision into saved_revision from public.lectura_student_boards b
  where b.session_id = p_session and b.student_id = p_student
    and b.revision = p_revision + 1 and b.snapshot = p_snapshot;
  return coalesce(saved_revision, 0);
end;
$$;

revoke all on function public.lectura_board_read(uuid,uuid), public.lectura_board_save(uuid,uuid,integer,jsonb)
from public, anon, authenticated, service_role;
grant execute on function public.lectura_board_read(uuid,uuid), public.lectura_board_save(uuid,uuid,integer,jsonb)
to service_role;

commit;
