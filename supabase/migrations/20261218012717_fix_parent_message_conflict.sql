begin;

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

revoke all on function public.submit_parent_message(uuid, text, text, text, date, time, text, jsonb) from public, anon;
grant execute on function public.submit_parent_message(uuid, text, text, text, date, time, text, jsonb) to authenticated;

commit;