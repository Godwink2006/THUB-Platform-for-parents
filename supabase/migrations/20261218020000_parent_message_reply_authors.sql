begin;

create or replace function private.parent_message_replies_for_sender(p_message_ids uuid[])
returns table (
  message_id uuid,
  body text,
  created_at timestamptz,
  author_name text,
  author_role text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    reply.message_id,
    reply.body,
    reply.created_at,
    coalesce(nullif(btrim(author.full_name), ''), 'School staff') as author_name,
    author.role as author_role
  from public.parent_message_replies as reply
  join public.parent_messages as message
    on message.id = reply.message_id
   and message.sender_id = (select auth.uid())
  join public.profiles as author
    on author.id = reply.author_id
   and author.school_id = message.school_id
   and lower(author.role) in ('admin', 'teacher', 'accountant', 'librarian')
  where reply.message_id = any(coalesce(p_message_ids, array[]::uuid[]))
    and cardinality(coalesce(p_message_ids, array[]::uuid[])) <= 50
    and (select auth.uid()) is not null
    and (select private.current_profile_role()) = 'parent'
  order by reply.created_at asc;
$function$;

create or replace function public.get_parent_message_replies(p_message_ids uuid[])
returns table (
  message_id uuid,
  body text,
  created_at timestamptz,
  author_name text,
  author_role text
)
language sql
stable
security invoker
set search_path = ''
as $function$
  select * from private.parent_message_replies_for_sender(p_message_ids);
$function$;

grant usage on schema private to authenticated;
revoke all on function private.parent_message_replies_for_sender(uuid[]) from public, anon;
grant execute on function private.parent_message_replies_for_sender(uuid[]) to authenticated;
revoke all on function public.get_parent_message_replies(uuid[]) from public, anon;
grant execute on function public.get_parent_message_replies(uuid[]) to authenticated;

commit;
