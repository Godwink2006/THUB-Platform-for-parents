-- Speed up parent attendance reads and the linked-student RLS checks.
-- Run this in the Supabase SQL Editor or include it in the next migration.

create index if not exists attendance_records_student_attendance_read_idx
  on public.attendance_records (student_id, attendance_id);

create index if not exists attendance_records_attendance_student_read_idx
  on public.attendance_records (attendance_id, student_id);

create index if not exists parent_student_links_active_parent_student_read_idx
  on public.parent_student_links (parent_user_id, student_id)
  where status = 'active';
