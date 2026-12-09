create or replace function public.schedule_attendance_session(
    target_course_id uuid,
    expiry_minutes integer,
    scheduled_start_at timestamptz default null,
    require_manual_verification boolean default false
)
returns table (session_id uuid, qr_token uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    start_time timestamptz := coalesce(scheduled_start_at, now());
    created_session public.attendance_sessions;
begin
    if caller_id is null or not public.current_user_is_approved_lecturer() then
        raise exception 'Approved lecturer access required' using errcode = '42501';
    end if;
    if expiry_minutes not between 1 and 120 then
        raise exception 'Session length must be between 1 and 120 minutes' using errcode = '22023';
    end if;
    if scheduled_start_at is not null and scheduled_start_at <= now() then
        raise exception 'Choose a session start time in the future, or leave it blank to start now' using errcode = '22023';
    end if;
    if not exists (
        select 1 from public.courses c
        where c.id = target_course_id and c.lecturer_id = caller_id and c.is_active
    ) then
        raise exception 'Active course is not assigned to this lecturer' using errcode = '42501';
    end if;
    if exists (
        select 1 from public.attendance_sessions s
        where s.course_id = target_course_id
          and s.closed_at is null
          and s.expires_at > now()
    ) then
        raise exception 'An active or scheduled session already exists for this course' using errcode = '23505';
    end if;

    insert into public.attendance_sessions (
        course_id, created_by, qr_token, started_at, expires_at, manual_verification
    ) values (
        target_course_id, caller_id, gen_random_uuid(), start_time,
        start_time + make_interval(mins => expiry_minutes), require_manual_verification
    ) returning * into created_session;

    return query select created_session.id, created_session.qr_token, created_session.expires_at;
end;
$$;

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
      and s.started_at <= now()
      and s.expires_at > now()
    for update;

    if not found then
        if exists (
            select 1 from public.attendance_sessions s
            where s.qr_token = session_token
              and s.closed_at is null
              and s.started_at > now()
        ) then
            raise exception 'Attendance session has not started yet' using errcode = 'P0002';
        end if;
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

revoke all on function public.schedule_attendance_session(uuid, integer, timestamptz, boolean) from public, anon;
grant execute on function public.schedule_attendance_session(uuid, integer, timestamptz, boolean) to authenticated;
revoke all on function public.submit_attendance(uuid) from public, anon;
grant execute on function public.submit_attendance(uuid) to authenticated;
