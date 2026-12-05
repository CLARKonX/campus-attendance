create or replace function public.get_lecturer_course_attendance_report(
    target_course_id uuid,
    from_time timestamptz default null,
    until_time timestamptz default null
)
returns table (
    session_id uuid,
    session_started_at timestamptz,
    manual_verification boolean,
    enrolled_count integer,
    attended_count integer,
    attendance_percentage numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
begin
    if caller_id is null or not public.current_user_is_approved_lecturer() then
        raise exception 'Approved lecturer access required' using errcode = '42501';
    end if;
    if from_time is not null and until_time is not null and from_time >= until_time then
        raise exception 'Report start date must be before its end date' using errcode = '22023';
    end if;
    if not exists (
        select 1 from public.courses c
        where c.id = target_course_id and c.lecturer_id = caller_id
    ) then
        raise exception 'Course is not assigned to this lecturer' using errcode = '42501';
    end if;

    return query
    select
        s.id,
        s.started_at,
        s.manual_verification,
        enrollment.enrolled_count,
        attendance.attended_count,
        case
            when enrollment.enrolled_count = 0 then 0::numeric
            else round(attendance.attended_count * 100.0 / enrollment.enrolled_count, 2)
        end
    from public.attendance_sessions s
    cross join lateral (
        select count(*)::integer as enrolled_count
        from public.course_enrollments e
        where e.course_id = s.course_id
          and e.enrolled_at <= s.started_at
    ) enrollment
    cross join lateral (
        select count(*) filter (
            where r.status in (
                'recorded'::public.attendance_record_status,
                'approved'::public.attendance_record_status
            )
        )::integer as attended_count
        from public.attendance_records r
        where r.session_id = s.id
    ) attendance
    where s.course_id = target_course_id
      and (s.closed_at is not null or s.expires_at <= now())
      and (from_time is null or s.started_at >= from_time)
      and (until_time is null or s.started_at < until_time)
    order by s.started_at desc;
end;
$$;

revoke all on function public.get_lecturer_course_attendance_report(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.get_lecturer_course_attendance_report(uuid, timestamptz, timestamptz) to authenticated;