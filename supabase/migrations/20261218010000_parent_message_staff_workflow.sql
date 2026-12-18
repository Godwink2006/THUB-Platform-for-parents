begin;

create or replace function public.reply_to_parent_message(
  p_message_id uuid,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_school_id uuid;
  v_parent_id uuid;
  v_reply_id uuid;
begin
  if v_user_id is null then
    raise exception 'Sign in to reply.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then
    raise exception 'Enter a reply before sending.' using errcode = '22023';
  end if;

  select message.school_id, message.sender_id
    into v_school_id, v_parent_id
  from public.parent_messages as message
  join public.parent_message_recipients as recipient
    on recipient.message_id = message.id
   and recipient.recipient_id = v_user_id
  join public.profiles as staff
    on staff.id = v_user_id
   and staff.school_id = message.school_id
   and lower(staff.status) = 'active'
   and lower(staff.role) in ('admin', 'teacher', 'accountant', 'librarian')
  where message.id = p_message_id;
  if v_school_id is null then
    raise exception 'You are not an assigned recipient for this message.' using errcode = '42501';
  end if;

  insert into public.parent_message_replies (message_id, author_id, body)
  values (p_message_id, v_user_id, btrim(p_body))
  returning id into v_reply_id;

  update public.parent_messages
  set updated_at = now()
  where id = p_message_id;

  insert into public.notifications (user_id, school_id, title, message, type, is_read)
  select v_parent_id, v_school_id, 'School replied to your message', message.subject, 'parent_message_reply', false
  from public.parent_messages as message
  where message.id = p_message_id;

  return v_reply_id;
end;
$function$;

create or replace function public.resolve_parent_message(p_message_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_school_id uuid;
  v_parent_id uuid;
  v_subject text;
begin
  if v_user_id is null then
    raise exception 'Sign in to update this message.' using errcode = '42501';
  end if;

  select message.school_id, message.sender_id, message.subject
    into v_school_id, v_parent_id, v_subject
  from public.parent_messages as message
  join public.parent_message_recipients as recipient
    on recipient.message_id = message.id
   and recipient.recipient_id = v_user_id
  join public.profiles as staff
    on staff.id = v_user_id
   and staff.school_id = message.school_id
   and lower(staff.status) = 'active'
   and lower(staff.role) in ('admin', 'teacher', 'accountant', 'librarian')
  where message.id = p_message_id;
  if v_school_id is null then
    raise exception 'You are not an assigned recipient for this message.' using errcode = '42501';
  end if;

  update public.parent_messages
  set status = 'resolved', updated_at = now()
  where id = p_message_id;

  insert into public.notifications (user_id, school_id, title, message, type, is_read)
  values (v_parent_id, v_school_id, 'Your school message was resolved', v_subject, 'parent_message_reply', false);

  return true;
end;
$function$;

revoke all on function public.reply_to_parent_message(uuid, text) from public, anon;
revoke all on function public.resolve_parent_message(uuid) from public, anon;
grant execute on function public.reply_to_parent_message(uuid, text) to authenticated;
grant execute on function public.resolve_parent_message(uuid) to authenticated;

commit;
