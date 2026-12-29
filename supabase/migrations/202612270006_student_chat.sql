begin;

create table public.lectura_student_chat (
  session_id uuid not null,
  student_id uuid not null,
  revision integer not null check (revision > 0),
  id uuid not null,
  question text not null check (char_length(question) between 1 and 1500),
  answer text not null check (char_length(answer) between 1 and 3500),
  kind text not null check (kind in ('lecture', 'general', 'insufficient')),
  citations jsonb not null check (jsonb_typeof(citations) = 'array'),
  primary key (session_id, student_id, revision),
  unique (session_id, student_id, id),
  foreign key (session_id, student_id) references public.lectura_session_members(session_id, student_id) on delete cascade
);

alter table public.lectura_student_chat enable row level security;
revoke all on public.lectura_student_chat from public, anon, authenticated, service_role;

create function public.lectura_chat_read(p_student uuid, p_session uuid, p_before integer)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_agg(to_jsonb(turn) order by turn.revision)
    from (
      select c.revision, c.id, c.question, c.answer, c.kind, c.citations
      from public.lectura_student_chat c
      where c.session_id = m.session_id and c.student_id = m.student_id
        and (p_before is null or c.revision < p_before)
      order by c.revision desc limit 40
    ) turn
  ), '[]'::jsonb)
  from public.lectura_session_members m
  join public.lectura_accounts a on a.id = m.student_id and a.role = 'student'
  where m.session_id = p_session and m.student_id = p_student;
$$;

create function public.lectura_chat_append(
  p_student uuid, p_session uuid, p_revision integer, p_id uuid,
  p_question text, p_answer text, p_kind text, p_citations jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  saved public.lectura_student_chat;
  latest integer;
begin
  perform 1 from public.lectura_session_members m
    join public.lectura_accounts a on a.id = m.student_id and a.role = 'student'
    where m.session_id = p_session and m.student_id = p_student for update of m;
  if not found then return null; end if;

  select * into saved from public.lectura_student_chat
    where session_id = p_session and student_id = p_student and id = p_id;
  if found then
    if saved.question <> p_question or saved.revision <> p_revision + 1 then return '{}'::jsonb; end if;
  else
    select coalesce(max(revision), 0) into latest from public.lectura_student_chat
      where session_id = p_session and student_id = p_student;
    if latest <> p_revision then return '{}'::jsonb; end if;
    insert into public.lectura_student_chat (session_id, student_id, revision, id, question, answer, kind, citations)
      values (p_session, p_student, latest + 1, p_id, p_question, p_answer, p_kind, p_citations)
      returning * into saved;
  end if;
  return to_jsonb(saved) - 'session_id' - 'student_id';
end;
$$;

revoke all on function public.lectura_chat_read(uuid,uuid,integer),
  public.lectura_chat_append(uuid,uuid,integer,uuid,text,text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.lectura_chat_read(uuid,uuid,integer),
  public.lectura_chat_append(uuid,uuid,integer,uuid,text,text,text,jsonb) to service_role;

commit;
