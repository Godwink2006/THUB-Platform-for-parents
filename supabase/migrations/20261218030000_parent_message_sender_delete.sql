begin;

grant delete on public.parent_messages to authenticated;

drop policy if exists parent_messages_sender_delete_sent on public.parent_messages;
create policy parent_messages_sender_delete_sent
  on public.parent_messages for delete to authenticated
  using (
    sender_id = (select auth.uid())
    and status = 'open'
  );

commit;
