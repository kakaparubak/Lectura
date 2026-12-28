begin;

create table public.lectura_questions (
  id uuid primary key,
  session_id uuid not null references public.lectura_sessions(id) on delete cascade,
  author_id uuid not null references public.lectura_accounts(id) on delete cascade,
  author_name text,
  anonymous boolean not null,
  body text not null check (char_length(body) between 1 and 2000),
  deck_id uuid not null,
  page integer not null check (page > 0),
  lasso jsonb check (lasso is null or jsonb_typeof(lasso) = 'array'),
  created_at timestamptz not null default now(),
  shown_at timestamptz,
  status text not null default 'pending' check (status in ('pending','answered','dismissed','withdrawn')),
  moderation text not null default 'unavailable' check (moderation in ('unavailable','clear','flagged')),
  revision integer not null default 0 check (revision >= 0),
  check (not anonymous or author_name is null),
  foreign key (session_id, deck_id) references public.lectura_session_decks(session_id, id),
  unique (session_id, id)
);
create index lectura_questions_session on public.lectura_questions(session_id, created_at desc, id);

create table public.lectura_projector_spotlights (
  session_id uuid primary key references public.lectura_sessions(id) on delete cascade,
  question_id uuid not null,
  foreign key (session_id, question_id) references public.lectura_questions(session_id, id) on delete cascade
);

create table public.lectura_question_identity_audit (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.lectura_questions(id) on delete cascade,
  admin_id uuid references public.lectura_accounts(id) on delete set null,
  accessed_at timestamptz not null default now()
);

alter table public.lectura_questions enable row level security;
alter table public.lectura_projector_spotlights enable row level security;
alter table public.lectura_question_identity_audit enable row level security;
revoke all on public.lectura_questions, public.lectura_projector_spotlights, public.lectura_question_identity_audit
  from public, anon, authenticated, service_role;

create function public.lectura_question_list(p_actor uuid, p_role text, p_session uuid)
returns table (id uuid, deck_id uuid, page integer, body text, anonymous boolean, author_label text, lasso jsonb,
  created_at timestamptz, shown_at timestamptz, status text, moderation text, revision integer, mine boolean)
language sql stable security definer set search_path = '' as $$
  select q.id, q.deck_id, q.page, q.body, q.anonymous,
    case when q.anonymous then 'Anonymous' else coalesce(q.author_name, 'Student') end,
    q.lasso, q.created_at, q.shown_at,
    case when s.closed_at is not null and q.status = 'pending' then 'unanswered' else q.status end,
    case when p_role = 'lecturer' then q.moderation end,
    q.revision, p_role = 'student' and q.author_id = p_actor
  from public.lectura_session_read(p_actor, p_role, p_session) s
  join public.lectura_questions q on q.session_id = s.id
  where p_session is not null and (
    (p_role = 'lecturer' and q.status <> 'withdrawn') or
    (p_role = 'student' and (q.author_id = p_actor or q.shown_at is not null))
  )
  order by q.created_at desc, q.id desc;
$$;

create function public.lectura_question_submit(p_actor uuid, p_session uuid, p_id uuid, p_body text,
  p_anonymous boolean, p_name text, p_deck uuid, p_page integer, p_lasso jsonb)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  target public.lectura_sessions%rowtype;
  slide_deck uuid := p_deck;
  slide_page integer := p_page;
begin
  select s.* into target from public.lectura_sessions s
  join public.lectura_session_members m on m.session_id = s.id and m.student_id = p_actor
  join public.lectura_accounts a on a.id = p_actor and a.role = 'student'
  where s.id = p_session for update of s;
  if not found then return 'missing'; end if;
  if exists (select 1 from public.lectura_questions q where q.id = p_id and q.session_id = p_session and q.author_id = p_actor) then return 'ok'; end if;
  if target.closed_at is not null then return 'conflict'; end if;
  if p_deck is null and p_page is null then
    select l.deck_id, l.page into slide_deck, slide_page from public.lectura_session_live(p_actor, 'student', p_session) l;
  end if;
  if not exists (select 1 from public.lectura_session_decks d where d.session_id = p_session and d.id = slide_deck and slide_page between 1 and d.page_count)
    then return 'invalid'; end if;
  insert into public.lectura_questions (id, session_id, author_id, author_name, anonymous, body, deck_id, page, lasso)
    values (p_id, p_session, p_actor, case when not p_anonymous then p_name end, p_anonymous, p_body, slide_deck, slide_page, p_lasso)
    on conflict (id) do nothing;
  if found then return 'ok'; end if;
  return 'conflict';
end;
$$;

create function public.lectura_question_change(p_actor uuid, p_role text, p_session uuid, p_id uuid,
  p_action text, p_revision integer, p_body text)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  target public.lectura_sessions%rowtype;
  item public.lectura_questions%rowtype;
begin
  if p_role is null or p_role not in ('student','lecturer') then return 'missing'; end if;
  select s.* into target from public.lectura_sessions s
  where s.id = p_session and exists (select 1 from public.lectura_session_read(p_actor, p_role, p_session))
  for update;
  if not found then return 'missing'; end if;
  if target.closed_at is not null then return 'conflict'; end if;
  if p_action = 'back' and p_role = 'lecturer' then
    delete from public.lectura_projector_spotlights where session_id = p_session;
    return 'ok';
  end if;
  select q.* into item from public.lectura_questions q where q.id = p_id and q.session_id = p_session;
  if not found or (p_role = 'student' and item.author_id <> p_actor) then return 'missing'; end if;
  if item.revision is distinct from p_revision or item.status <> 'pending' then return 'conflict'; end if;
  if p_role = 'student' and p_action in ('edit','withdraw') then
    if item.shown_at is not null then return 'conflict'; end if;
    if p_action = 'edit' then
      update public.lectura_questions set body = p_body, moderation = 'unavailable', revision = revision + 1 where id = p_id;
    else
      update public.lectura_questions set status = 'withdrawn', revision = revision + 1 where id = p_id;
    end if;
    return 'ok';
  end if;
  if p_role = 'lecturer' and p_action in ('publish','answer','dismiss') then
    if p_action = 'publish' then
      update public.lectura_questions set shown_at = coalesce(shown_at, now()), revision = revision + 1 where id = p_id;
      insert into public.lectura_projector_spotlights (session_id, question_id) values (p_session, p_id)
        on conflict (session_id) do update set question_id = excluded.question_id;
    else
      update public.lectura_questions set status = case when p_action = 'answer' then 'answered' else 'dismissed' end,
        revision = revision + 1 where id = p_id;
      delete from public.lectura_projector_spotlights where session_id = p_session and question_id = p_id;
    end if;
    return 'ok';
  end if;
  return 'invalid';
end;
$$;

create function public.lectura_projector_read(p_actor uuid, p_session uuid)
returns table (deck_id uuid, page integer, decks jsonb, closed_at timestamptz, spotlight jsonb)
language sql stable security definer set search_path = '' as $$
  select coalesce(q.deck_id, l.deck_id), coalesce(q.page, l.page), l.decks, l.closed_at,
    case when q.id is not null then jsonb_build_object('body', q.body, 'author_label',
      case when q.anonymous then 'Anonymous' else coalesce(q.author_name, 'Student') end, 'lasso', q.lasso) end
  from public.lectura_session_live(p_actor, 'lecturer', p_session) l
  left join public.lectura_projector_spotlights p on p.session_id = p_session and l.closed_at is null
  left join public.lectura_questions q on q.session_id = p.session_id and q.id = p.question_id and q.shown_at is not null;
$$;

create function public.lectura_question_author(p_admin uuid, p_session uuid, p_id uuid)
returns table (author_id uuid)
language sql security definer set search_path = '' as $$
  with access as (
    insert into public.lectura_question_identity_audit (question_id, admin_id)
    select q.id, p_admin from public.lectura_questions q where q.id = p_id and q.session_id = p_session
      and exists (select 1 from public.lectura_accounts a where a.id = p_admin and a.role = 'admin')
    returning question_id
  ) select q.author_id from access joined join public.lectura_questions q on q.id = joined.question_id;
$$;

revoke all on function public.lectura_question_list(uuid,text,uuid),
  public.lectura_question_submit(uuid,uuid,uuid,text,boolean,text,uuid,integer,jsonb),
  public.lectura_question_change(uuid,text,uuid,uuid,text,integer,text),
  public.lectura_projector_read(uuid,uuid), public.lectura_question_author(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.lectura_question_list(uuid,text,uuid),
  public.lectura_question_submit(uuid,uuid,uuid,text,boolean,text,uuid,integer,jsonb),
  public.lectura_question_change(uuid,text,uuid,uuid,text,integer,text),
  public.lectura_projector_read(uuid,uuid), public.lectura_question_author(uuid,uuid,uuid) to service_role;

commit;
