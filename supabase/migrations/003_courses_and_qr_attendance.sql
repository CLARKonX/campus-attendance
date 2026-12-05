create type public.attendance_record_status as enum ('pending', 'approved', 'rejected', 'recorded');

create table public.courses (
    id uuid primary key default gen_random_uuid(),
    course_code text not null unique
        check (course_code = upper(trim(course_code)) and char_length(course_code) between 2 and 24),
    course_title text not null check (char_length(trim(course_title)) between 2 and 160),
    department text not null check (char_length(trim(department)) between 2 and 120),
    semester text not null check (char_length(trim(semester)) between 2 and 60),
    academic_year text,
    lecturer_id uuid not null references public.profiles (id),
    is_active boolean not null default true,
    created_at timestamptz not null default now()
);

create table public.course_enrollments (
    course_id uuid not null references public.courses (id) on delete cascade,
    student_id uuid not null references public.students (user_id) on delete cascade,
    enrolled_at timestamptz not null default now(),
    primary key (course_id, student_id)
);

create table public.attendance_sessions (
    id uuid primary key default gen_random_uuid(),
    course_id uuid not null references public.courses (id) on delete cascade,
    created_by uuid not null references public.profiles (id),
    qr_token uuid not null unique default gen_random_uuid(),
    started_at timestamptz not null default now(),
    expires_at timestamptz not null,
    closed_at timestamptz,
    manual_verification boolean not null default false,
    check (expires_at > started_at),
    check (closed_at is null or closed_at >= started_at)
);

create table public.attendance_records (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references public.attendance_sessions (id) on delete cascade,
    student_id uuid not null references public.students (user_id) on delete cascade,
    status public.attendance_record_status not null,
    submitted_at timestamptz not null default now(),
    reviewed_by uuid references public.profiles (id),
    reviewed_at timestamptz,
    rejection_reason text,
    unique (session_id, student_id),
    check (
        (status in ('pending'::public.attendance_record_status, 'recorded'::public.attendance_record_status)
            and reviewed_by is null and reviewed_at is null)
        or (status in ('approved'::public.attendance_record_status, 'rejected'::public.attendance_record_status)
            and reviewed_by is not null and reviewed_at is not null)
    )
);

create index courses_lecturer_active_idx on public.courses (lecturer_id, is_active);
create index enrollments_student_idx on public.course_enrollments (student_id, course_id);
create index attendance_sessions_course_started_idx on public.attendance_sessions (course_id, started_at desc);
create index attendance_records_student_submitted_idx on public.attendance_records (student_id, submitted_at desc);
create index attendance_records_session_status_idx on public.attendance_records (session_id, status);

create or replace function public.current_user_can_manage_course(target_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select
        (select public.current_user_is_administrator())
        or (
            (select public.current_user_is_approved_lecturer())
            and exists (
                select 1 from public.courses c
                where c.id = target_course_id
                  and c.lecturer_id = (select auth.uid())
            )
        );
$$;

create or replace function public.current_user_can_access_course(target_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select
        (select public.current_user_can_manage_course(target_course_id))
        or exists (
            select 1 from public.course_enrollments e
            where e.course_id = target_course_id
              and e.student_id = (select auth.uid())
        );
$$;

create or replace function public.current_user_can_manage_session(target_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.attendance_sessions s
        join public.courses c on c.id = s.course_id
        where s.id = target_session_id
          and (
              (select public.current_user_is_administrator())
              or (
                  c.lecturer_id = (select auth.uid())
                  and (select public.current_user_is_approved_lecturer())
              )
          )
    );
$$;

create or replace function public.create_course(
    course_code text,
    course_title text,
    course_department text,
    course_semester text,
    course_academic_year text default null,
    assigned_lecturer_id uuid default null
)
returns public.courses
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    target_lecturer_id uuid;
    created_course public.courses;
begin
    if caller_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;

    if char_length(trim(course_code)) not between 2 and 24
        or char_length(trim(course_title)) not between 2 and 160
        or char_length(trim(course_department)) not between 2 and 120
        or char_length(trim(course_semester)) not between 2 and 60 then
        raise exception 'Enter valid course details' using errcode = '22023';
    end if;

    if public.current_user_is_approved_lecturer() then
        target_lecturer_id := caller_id;
    elsif public.current_user_is_administrator() then
        if assigned_lecturer_id is null or not exists (
            select 1 from public.profiles p
            where p.id = assigned_lecturer_id
              and p.role = 'lecturer'::public.app_role
              and p.lecturer_status = 'approved'::public.lecturer_review_status
        ) then
            raise exception 'Assign this course to an approved lecturer' using errcode = '22023';
        end if;
        target_lecturer_id := assigned_lecturer_id;
    else
        raise exception 'Approved lecturer or administrator access required' using errcode = '42501';
    end if;

    insert into public.courses (
        course_code, course_title, department, semester, academic_year, lecturer_id
    ) values (
        upper(trim(course_code)), trim(course_title), trim(course_department),
        trim(course_semester), nullif(trim(course_academic_year), ''), target_lecturer_id
    ) returning * into created_course;

    return created_course;
end;
$$;

create or replace function public.enroll_student_by_matric(
    target_course_id uuid,
    student_matric_number text
)
returns public.course_enrollments
language plpgsql
security definer
set search_path = ''
as $$
declare
    student_id uuid;
    enrollment public.course_enrollments;
begin
    if auth.uid() is null or not public.current_user_is_administrator() then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;

    select s.user_id into student_id
    from public.students s
    where s.matric_number = upper(trim(student_matric_number));

    if student_id is null then
        raise exception 'Student matriculation number was not found' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.courses c where c.id = target_course_id and c.is_active) then
        raise exception 'Active course was not found' using errcode = 'P0002';
    end if;

    insert into public.course_enrollments (course_id, student_id)
    values (target_course_id, student_id)
    on conflict (course_id, student_id) do nothing
    returning * into enrollment;

    if not found then
        raise exception 'Student is already enrolled in this course' using errcode = '23505';
    end if;

    return enrollment;
end;
$$;

create or replace function public.create_attendance_session(
    target_course_id uuid,
    expiry_minutes integer,
    require_manual_verification boolean default false
)
returns table (session_id uuid, qr_token uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    created_session public.attendance_sessions;
begin
    if caller_id is null or not public.current_user_is_approved_lecturer() then
        raise exception 'Approved lecturer access required' using errcode = '42501';
    end if;
    if expiry_minutes not between 1 and 120 then
        raise exception 'Session expiry must be between 1 and 120 minutes' using errcode = '22023';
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
        raise exception 'An active attendance session already exists for this course' using errcode = '23505';
    end if;

    insert into public.attendance_sessions (
        course_id, created_by, qr_token, expires_at, manual_verification
    ) values (
        target_course_id, caller_id, gen_random_uuid(),
        now() + make_interval(mins => expiry_minutes), require_manual_verification
    ) returning * into created_session;

    return query select created_session.id, created_session.qr_token, created_session.expires_at;
end;
$$;

create or replace function public.close_attendance_session(target_session_id uuid)
returns public.attendance_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
    closed_session public.attendance_sessions;
begin
    if auth.uid() is null or not public.current_user_can_manage_session(target_session_id) then
        raise exception 'Assigned lecturer or administrator access required' using errcode = '42501';
    end if;

    update public.attendance_sessions
       set closed_at = now()
     where id = target_session_id
       and closed_at is null
    returning * into closed_session;

    if not found then
        raise exception 'Session is already closed or does not exist' using errcode = 'P0002';
    end if;
    return closed_session;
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
        join public.students st on st.user_id = e.student_id
        where e.course_id = session_row.course_id
          and e.student_id = attendee_id
    ) then
        raise exception 'Student is not enrolled in this course' using errcode = '42501';
    end if;

    new_status := case
        when session_row.manual_verification then 'pending'::public.attendance_record_status
        else 'recorded'::public.attendance_record_status
    end;

    insert into public.attendance_records (session_id, student_id, status)
    values (session_row.id, attendee_id, new_status)
    on conflict (session_id, student_id) do nothing
    returning * into new_record;

    if not found then
        raise exception 'Attendance has already been submitted for this session' using errcode = '23505';
    end if;

    return new_record;
end;
$$;

create or replace function public.review_attendance(
    target_record_id uuid,
    decision public.attendance_record_status,
    reason text default null
)
returns public.attendance_records
language plpgsql
security definer
set search_path = ''
as $$
declare
    reviewer_id uuid := auth.uid();
    reviewed_record public.attendance_records;
begin
    if reviewer_id is null or not public.current_user_is_approved_lecturer() then
        raise exception 'Approved lecturer access required' using errcode = '42501';
    end if;
    if decision not in ('approved'::public.attendance_record_status, 'rejected'::public.attendance_record_status) then
        raise exception 'Decision must be approved or rejected' using errcode = '22023';
    end if;

    update public.attendance_records r
       set status = decision,
           reviewed_by = reviewer_id,
           reviewed_at = now(),
           rejection_reason = case when decision = 'rejected' then nullif(trim(reason), '') else null end
      from public.attendance_sessions s
      join public.courses c on c.id = s.course_id
     where r.id = target_record_id
       and r.session_id = s.id
       and s.manual_verification
       and r.status = 'pending'::public.attendance_record_status
       and r.student_id <> reviewer_id
       and c.lecturer_id = reviewer_id
    returning r.* into reviewed_record;

    if not found then
        raise exception 'Pending record for a manually verified course session was not found' using errcode = 'P0002';
    end if;
    return reviewed_record;
end;
$$;

create or replace function public.get_course_attendance_summary(target_course_id uuid)
returns table (completed_sessions integer, attended_sessions integer, attendance_percentage numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;
    if not exists (
        select 1 from public.course_enrollments e
        where e.course_id = target_course_id and e.student_id = auth.uid()
    ) then
        raise exception 'Student is not enrolled in this course' using errcode = '42501';
    end if;

    return query
    select
        count(*)::integer,
        count(r.id) filter (
            where r.status in ('recorded'::public.attendance_record_status, 'approved'::public.attendance_record_status)
        )::integer,
        case when count(*) = 0 then 0::numeric else round(
            count(r.id) filter (
                where r.status in ('recorded'::public.attendance_record_status, 'approved'::public.attendance_record_status)
            ) * 100.0 / count(*), 2
        ) end
    from public.attendance_sessions s
    left join public.attendance_records r
      on r.session_id = s.id and r.student_id = auth.uid()
    where s.course_id = target_course_id
      and (s.closed_at is not null or s.expires_at <= now());
end;
$$;

alter table public.courses enable row level security;
alter table public.course_enrollments enable row level security;
alter table public.attendance_sessions enable row level security;
alter table public.attendance_records enable row level security;

create policy courses_read_access
    on public.courses for select to authenticated
    using ((select public.current_user_can_access_course(id)));

create policy enrollments_read_access
    on public.course_enrollments for select to authenticated
    using (
        student_id = (select auth.uid())
        or (select public.current_user_can_manage_course(course_id))
    );

create policy sessions_read_access
    on public.attendance_sessions for select to authenticated
    using ((select public.current_user_can_manage_course(course_id)));

create policy attendance_records_read_access
    on public.attendance_records for select to authenticated
    using (
        student_id = (select auth.uid())
        or (select public.current_user_can_manage_session(session_id))
    );

revoke all on public.courses, public.course_enrollments, public.attendance_sessions, public.attendance_records from anon, authenticated;
grant select on public.courses, public.course_enrollments, public.attendance_sessions, public.attendance_records to authenticated;

grant execute on function public.current_user_can_manage_course(uuid) to authenticated;
grant execute on function public.current_user_can_access_course(uuid) to authenticated;
grant execute on function public.current_user_can_manage_session(uuid) to authenticated;
grant execute on function public.create_course(text, text, text, text, text, uuid) to authenticated;
grant execute on function public.enroll_student_by_matric(uuid, text) to authenticated;
grant execute on function public.create_attendance_session(uuid, integer, boolean) to authenticated;
grant execute on function public.close_attendance_session(uuid) to authenticated;
grant execute on function public.submit_attendance(uuid) to authenticated;
grant execute on function public.review_attendance(uuid, public.attendance_record_status, text) to authenticated;
grant execute on function public.get_course_attendance_summary(uuid) to authenticated;

revoke all on function public.current_user_can_manage_course(uuid) from public, anon;
revoke all on function public.current_user_can_access_course(uuid) from public, anon;
revoke all on function public.current_user_can_manage_session(uuid) from public, anon;
revoke all on function public.create_course(text, text, text, text, text, uuid) from public, anon;
revoke all on function public.enroll_student_by_matric(uuid, text) from public, anon;
revoke all on function public.create_attendance_session(uuid, integer, boolean) from public, anon;
revoke all on function public.close_attendance_session(uuid) from public, anon;
revoke all on function public.submit_attendance(uuid) from public, anon;
revoke all on function public.review_attendance(uuid, public.attendance_record_status, text) from public, anon;
revoke all on function public.get_course_attendance_summary(uuid) from public, anon;

comment on table public.attendance_sessions is
    'QR session tokens are visible only to assigned lecturers and administrators; students submit tokens through the validated submit_attendance function.';
comment on table public.attendance_records is
    'One unique record per student/session. Pending and rejected records do not count toward attendance; recorded and approved records do.';
comment on function public.submit_attendance(uuid) is
    'Checks authenticated student enrollment, token validity, session expiry/closure, and duplicate submissions before recording attendance.';
