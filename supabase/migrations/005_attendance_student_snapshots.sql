alter table public.attendance_records
    add column student_full_name text,
    add column student_matric_number text;

update public.attendance_records r
set student_full_name = p.full_name,
    student_matric_number = st.matric_number
from public.students st
join public.profiles p on p.id = st.user_id
where r.student_id = st.user_id;

create or replace function public.submit_attendance(session_token uuid)
returns public.attendance_records
language plpgsql
security definer
set search_path = ''
as $$
declare
    attendee_id uuid := auth.uid();
    session_row public.attendance_sessions;
    student_name text;
    student_matric text;
    new_record public.attendance_records;
    new_status public.attendance_record_status;
begin
    if attendee_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;

    select s.* into session_row
    from public.attendance_sessions s
    where s.qr_token = session_token
      and s.closed_at is null
      and s.expires_at > now()
    for update;

    if not found then
        raise exception 'QR session is invalid, closed, or expired' using errcode = 'P0002';
    end if;
    if not exists (
        select 1 from public.course_enrollments e
        where e.course_id = session_row.course_id
          and e.student_id = attendee_id
    ) then
        raise exception 'Student is not enrolled in this course' using errcode = '42501';
    end if;

    select p.full_name, st.matric_number
      into student_name, student_matric
    from public.profiles p
    join public.students st on st.user_id = p.id
    where p.id = attendee_id;

    if not found then
        raise exception 'Student profile or matriculation record was not found' using errcode = 'P0002';
    end if;

    new_status := case
        when session_row.manual_verification then 'pending'::public.attendance_record_status
        else 'recorded'::public.attendance_record_status
    end;

    insert into public.attendance_records (
        session_id, student_id, status, student_full_name, student_matric_number
    ) values (
        session_row.id, attendee_id, new_status, student_name, student_matric
    )
    on conflict (session_id, student_id) do nothing
    returning * into new_record;

    if not found then
        raise exception 'Attendance has already been submitted for this session' using errcode = '23505';
    end if;

    return new_record;
end;
$$;

comment on column public.attendance_records.student_full_name is
    'Name captured at attendance submission for the assigned lecturer review queue; avoids granting lecturers access to student profile rows.';
comment on column public.attendance_records.student_matric_number is
    'Matriculation number captured at attendance submission for the assigned lecturer review queue.';
