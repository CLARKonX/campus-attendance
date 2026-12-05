create or replace function public.get_student_attendance_history()
returns table (
    attendance_id uuid,
    course_id uuid,
    course_code text,
    course_title text,
    session_started_at timestamptz,
    submitted_at timestamptz,
    status public.attendance_record_status
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
begin
    if caller_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if not exists (
        select 1 from public.profiles p
        where p.id = caller_id and p.role = 'student'::public.app_role
    ) then
        raise exception 'Student access required' using errcode = '42501';
    end if;

    return query
    select r.id, c.id, c.course_code, c.course_title, s.started_at, r.submitted_at, r.status
    from public.attendance_records r
    join public.attendance_sessions s on s.id = r.session_id
    join public.courses c on c.id = s.course_id
    where r.student_id = caller_id
    order by r.submitted_at desc;
end;
$$;

revoke all on function public.get_student_attendance_history() from public, anon;
grant execute on function public.get_student_attendance_history() to authenticated;