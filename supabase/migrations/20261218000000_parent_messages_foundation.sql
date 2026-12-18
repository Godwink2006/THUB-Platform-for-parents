begin;

create table if not exists public.parent_messages (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  school_id uuid not null references public.schools (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  category text not null check (category in ('attendance', 'grades', 'fees', 'library', 'other')),
  topic text not null default 'general' check (topic in ('general', 'absence', 'late_arrival', 'attendance_question', 'assessment_question', 'fee_question', 'library_question')),
  subject text not null check (char_length(btrim(subject)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  event_date date,
  estimated_arrival time,
  status text not null default 'open' check (status in ('open', 'resolved')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.parent_message_recipients (
  message_id uuid not null references public.parent_messages (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  recipient_role text not null check (recipient_role in ('teacher', 'admin', 'accountant', 'librarian')),
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (message_id, recipient_id)
);

create table if not exists public.parent_message_replies (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.parent_messages (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  created_at timestamptz not null default now()
);

create table if not exists public.parent_message_attachments (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.parent_messages (id) on delete cascade,
  uploader_id uuid not null references public.profiles (id) on delete cascade,
  object_path text not null unique,
  file_name text not null,
  content_type text not null,
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  created_at timestamptz not null default now()
);

create index if not exists parent_messages_sender_created_idx
  on public.parent_messages (sender_id, created_at desc);
create index if not exists parent_messages_student_created_idx
  on public.parent_messages (student_id, created_at desc);
create index if not exists parent_messages_school_category_created_idx
  on public.parent_messages (school_id, category, created_at desc);
create index if not exists parent_message_recipients_user_created_idx
  on public.parent_message_recipients (recipient_id, created_at desc);
create index if not exists parent_message_replies_message_created_idx
  on public.parent_message_replies (message_id, created_at);
create index if not exists parent_message_attachments_message_idx
  on public.parent_message_attachments (message_id);

create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.parent_message_can_access(p_message_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $function$
  select exists (
    select 1 from public.parent_messages as message
    where message.id = p_message_id and message.sender_id = p_user_id
  ) or exists (
    select 1 from public.parent_message_recipients as recipient
    where recipient.message_id = p_message_id and recipient.recipient_id = p_user_id
  );
$function$;

create or replace function private.parent_message_is_sender(p_message_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
set row_security = off
as $function$
  select exists (
    select 1 from public.parent_messages as message
    where message.id = p_message_id and message.sender_id = p_user_id
  );
$function$;

revoke all on function private.parent_message_can_access(uuid, uuid) from public, anon, authenticated;
revoke all on function private.parent_message_is_sender(uuid, uuid) from public, anon, authenticated;
grant execute on function private.parent_message_can_access(uuid, uuid) to authenticated;
grant execute on function private.parent_message_is_sender(uuid, uuid) to authenticated;

alter table public.parent_messages enable row level security;
alter table public.parent_message_recipients enable row level security;
alter table public.parent_message_replies enable row level security;
alter table public.parent_message_attachments enable row level security;

revoke all on public.parent_messages from anon, authenticated;
revoke all on public.parent_message_recipients from anon, authenticated;
revoke all on public.parent_message_replies from anon, authenticated;
revoke all on public.parent_message_attachments from anon, authenticated;
grant select on public.parent_messages to authenticated;
grant select on public.parent_message_recipients to authenticated;
grant select on public.parent_message_replies to authenticated;
grant select on public.parent_message_attachments to authenticated;

drop policy if exists parent_messages_sender_or_recipient_select on public.parent_messages;
create policy parent_messages_sender_or_recipient_select
  on public.parent_messages for select to authenticated
  using (private.parent_message_can_access(id, (select auth.uid())));

drop policy if exists parent_message_recipients_participant_select on public.parent_message_recipients;
create policy parent_message_recipients_participant_select
  on public.parent_message_recipients for select to authenticated
  using (
    recipient_id = (select auth.uid())
    or private.parent_message_is_sender(message_id, (select auth.uid()))
  );

drop policy if exists parent_message_replies_participant_select on public.parent_message_replies;
create policy parent_message_replies_participant_select
  on public.parent_message_replies for select to authenticated
  using (private.parent_message_can_access(message_id, (select auth.uid())));

drop policy if exists parent_message_attachments_participant_select on public.parent_message_attachments;
create policy parent_message_attachments_participant_select
  on public.parent_message_attachments for select to authenticated
  using (private.parent_message_can_access(message_id, (select auth.uid())));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'parent-message-attachments',
  'parent-message-attachments',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists parent_message_attachment_upload_for_linked_student on storage.objects;
create policy parent_message_attachment_upload_for_linked_student
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'parent-message-attachments'
    and split_part(name, '/', 2) = (select auth.uid())::text
    and exists (
      select 1 from public.parent_student_links as link
      join public.profiles as parent on parent.id = link.parent_user_id
      where link.student_id::text = split_part(name, '/', 1)
        and link.parent_user_id = (select auth.uid())
        and link.status = 'active'
        and lower(parent.role) = 'parent'
        and lower(parent.status) = 'active'
    )
  );

drop policy if exists parent_message_attachment_participant_read on storage.objects;
create policy parent_message_attachment_participant_read
  on storage.objects for select to authenticated
  using (
    bucket_id = 'parent-message-attachments'
    and (
      split_part(name, '/', 2) = (select auth.uid())::text
      or exists (
        select 1
        from public.parent_message_attachments as attachment
        join public.parent_messages as message on message.id = attachment.message_id
        join public.parent_message_recipients as recipient on recipient.message_id = message.id
        where attachment.object_path = storage.objects.name
          and recipient.recipient_id = (select auth.uid())
      )
    )
  );

drop policy if exists parent_message_attachment_owner_delete on storage.objects;
create policy parent_message_attachment_owner_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'parent-message-attachments'
    and split_part(name, '/', 2) = (select auth.uid())::text
  );

create or replace function public.submit_parent_message(
  p_student_id uuid,
  p_category text,
  p_subject text,
  p_body text,
  p_event_date date default null,
  p_estimated_arrival time default null,
  p_topic text default 'general',
  p_attachments jsonb default '[]'::jsonb
)
returns table (message_id uuid, recipient_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_school_id uuid;
  v_class_id uuid;
  v_student_name text;
  v_message_id uuid;
  v_recipient_count integer;
  v_attachment jsonb;
  v_path text;
  v_file_name text;
  v_content_type text;
  v_size_bytes bigint;
begin
  if v_user_id is null then
    raise exception 'Sign in to send a message.' using errcode = '42501';
  end if;
  if p_category not in ('attendance', 'grades', 'fees', 'library', 'other') then
    raise exception 'Choose a supported message type.' using errcode = '22023';
  end if;
  if p_topic not in ('general', 'absence', 'late_arrival', 'attendance_question', 'assessment_question', 'fee_question', 'library_question') then
    raise exception 'Choose a supported message topic.' using errcode = '22023';
  end if;
  if p_category = 'attendance' and p_topic not in ('absence', 'late_arrival', 'attendance_question') then
    raise exception 'Choose an attendance topic.' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_subject, ''))) not between 1 and 120
     or char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then
    raise exception 'Enter a subject and a message.' using errcode = '22023';
  end if;
  if p_category = 'attendance' and p_event_date is null then
    raise exception 'Choose the date this message concerns.' using errcode = '22023';
  end if;
  if p_attachments is null or jsonb_typeof(p_attachments) <> 'array'
     or jsonb_array_length(p_attachments) > 5 then
    raise exception 'Attach up to five files.' using errcode = '22023';
  end if;

  select student.school_id, student.class_id, student_profile.full_name
    into v_school_id, v_class_id, v_student_name
  from public.parent_student_links as link
  join public.students as student on student.id = link.student_id
  join public.profiles as parent on parent.id = link.parent_user_id
  left join public.profiles as student_profile on student_profile.id = student.id
  where link.parent_user_id = v_user_id
    and link.student_id = p_student_id
    and link.status = 'active'
    and lower(parent.role) = 'parent'
    and lower(parent.status) = 'active'
  limit 1;
  if v_school_id is null then
    raise exception 'You do not have access to this student.' using errcode = '42501';
  end if;

  insert into public.parent_messages (
    student_id, school_id, sender_id, category, topic, subject, body, event_date, estimated_arrival
  ) values (
    p_student_id, v_school_id, v_user_id, p_category, p_topic, btrim(p_subject), btrim(p_body), p_event_date,
    case when p_category = 'attendance' then p_estimated_arrival else null end
  ) returning id into v_message_id;

  if p_category in ('attendance', 'grades') and v_class_id is not null then
    insert into public.parent_message_recipients (message_id, recipient_id, recipient_role)
    select v_message_id, assignment.teacher_id, 'teacher'
    from public.teacher_assignments as assignment
    join public.profiles as teacher
      on teacher.id = assignment.teacher_id
     and teacher.school_id = v_school_id
     and lower(teacher.role) = 'teacher'
     and lower(teacher.status) = 'active'
    where assignment.school_id = v_school_id
      and assignment.class_id = v_class_id
      and assignment.academic_year_id = (
        select enrollment.academic_year_id
        from public.student_enrollments as enrollment
        join public.academic_years as academic_year
          on academic_year.id = enrollment.academic_year_id
        where enrollment.student_id = p_student_id
          and enrollment.school_id = v_school_id
          and enrollment.class_id = v_class_id
          and lower(academic_year.status) = 'active'
          and lower(btrim(coalesce(enrollment.enrollment_status, ''))) not in ('graduated', 'transferred')
        limit 1
      )
      and assignment.is_class_teacher is true
      and lower(btrim(coalesce(assignment.status, ''))) = 'active'
    on conflict on constraint parent_message_recipients_pkey do nothing;
  end if;

  insert into public.parent_message_recipients (message_id, recipient_id, recipient_role)
  select v_message_id, staff.id,
         case when lower(staff.role) = 'admin' then 'admin' else lower(staff.role) end
  from public.profiles as staff
  where staff.school_id = v_school_id
    and lower(staff.status) = 'active'
    and (
      lower(staff.role) = 'admin'
      or (p_category = 'fees' and lower(staff.role) = 'accountant')
      or (p_category = 'library' and lower(staff.role) = 'librarian')
    )
  on conflict on constraint parent_message_recipients_pkey do nothing;

  select count(*)::integer into v_recipient_count
  from public.parent_message_recipients as recipient
  where recipient.message_id = v_message_id;
  if v_recipient_count = 0 then
    raise exception 'No active school recipient is available for this message.' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.parent_message_recipients as recipient
    where recipient.message_id = v_message_id
      and recipient.recipient_role = 'admin'
  ) then
    raise exception 'The school has no active admin available to receive this message.' using errcode = 'P0001';
  end if;

  for v_attachment in select value from jsonb_array_elements(p_attachments)
  loop
    v_path := v_attachment ->> 'object_path';
    v_file_name := v_attachment ->> 'file_name';
    v_content_type := v_attachment ->> 'content_type';
    v_size_bytes := nullif(v_attachment ->> 'size_bytes', '')::bigint;
    if v_path is null
       or split_part(v_path, '/', 1) <> p_student_id::text
       or split_part(v_path, '/', 2) <> v_user_id::text
       or v_file_name is null
       or v_content_type not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain')
       or v_size_bytes is null or v_size_bytes not between 1 and 10485760
       or not exists (
         select 1 from storage.objects as object
         where object.bucket_id = 'parent-message-attachments'
           and object.name = v_path
       ) then
      raise exception 'One of the attached files is invalid or unavailable.' using errcode = '22023';
    end if;
    insert into public.parent_message_attachments (
      message_id, uploader_id, object_path, file_name, content_type, size_bytes
    ) values (
      v_message_id, v_user_id, v_path, v_file_name, v_content_type, v_size_bytes
    );
  end loop;

  insert into public.notifications (user_id, school_id, title, message, type, is_read)
  select recipient.recipient_id,
         v_school_id,
         'New parent message: ' || initcap(p_category),
         coalesce(v_student_name, 'A student') || ': ' || btrim(p_subject),
         'parent_message',
         false
  from public.parent_message_recipients as recipient
  where recipient.message_id = v_message_id;

  return query select v_message_id, v_recipient_count;
end;
$function$;

revoke all on function public.submit_parent_message(uuid, text, text, text, date, time, text, jsonb)
  from public, anon;
grant execute on function public.submit_parent_message(uuid, text, text, text, date, time, text, jsonb)
  to authenticated;

commit;
