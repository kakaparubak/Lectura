begin;

create table public.lectura_lectures (
  id uuid primary key,
  title text not null check (char_length(title) between 1 and 120),
  code text not null unique check (code ~ '^[A-Z2-9]{6}$'),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create table public.lectura_memberships (
  lecture_id uuid not null references public.lectura_lectures(id) on delete cascade,
  student_id text not null,
  joined_at timestamptz not null default now(),
  primary key (lecture_id, student_id)
);
create index lectura_memberships_history on public.lectura_memberships (student_id, joined_at desc);

alter table public.lectura_lectures enable row level security;
alter table public.lectura_memberships enable row level security;
revoke all on public.lectura_lectures, public.lectura_memberships from public, anon, authenticated, service_role;
grant select, insert, update on public.lectura_lectures to service_role;
grant select, insert on public.lectura_memberships to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lectura-decks', 'lectura-decks', false, 5242880, array['application/pdf']);

create function public.lectura_join(p_student text, p_code text)
returns table (id uuid, title text, closed_at timestamptz)
language plpgsql set search_path = '' as $$
declare target public.lectura_lectures%rowtype;
begin
  select l.* into target from public.lectura_lectures l where l.code = p_code for update;
  if not found or target.closed_at is not null then return; end if;
  insert into public.lectura_memberships (lecture_id, student_id) values (target.id, p_student)
    on conflict (lecture_id, student_id) do nothing;
  return query select target.id, target.title, target.closed_at;
end;
$$;

create function public.lectura_history(p_actor text)
returns table (id uuid, title text, closed_at timestamptz, code text)
language sql stable set search_path = '' as $$
  select l.id, l.title, l.closed_at, case when p_actor = 'lecturer' then l.code end
  from public.lectura_lectures l
  left join public.lectura_memberships m on m.lecture_id = l.id and m.student_id = p_actor
  where p_actor = 'lecturer' or m.lecture_id is not null
  order by coalesce(m.joined_at, l.created_at) desc, l.id;
$$;

create function public.lectura_close(p_id uuid)
returns table (id uuid, title text, closed_at timestamptz)
language sql set search_path = '' as $$
  update public.lectura_lectures l set closed_at = coalesce(l.closed_at, now()) where l.id = p_id
  returning l.id, l.title, l.closed_at;
$$;

create function public.lectura_deck_allowed(p_actor text, p_id uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.lectura_lectures l where l.id = p_id and (p_actor = 'lecturer' or exists (
      select 1 from public.lectura_memberships m where m.lecture_id = l.id and m.student_id = p_actor
    ))
  );
$$;

revoke execute on function public.lectura_join(text,text), public.lectura_history(text), public.lectura_close(uuid), public.lectura_deck_allowed(text,uuid) from public, anon, authenticated;
grant execute on function public.lectura_join(text,text), public.lectura_history(text), public.lectura_close(uuid), public.lectura_deck_allowed(text,uuid) to service_role;

commit;
