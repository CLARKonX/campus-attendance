alter table public.students
    add column department text,
    add column level integer;

alter table public.courses
    add column level integer;

alter table public.students
    add constraint students_department_length_check
        check (department is null or char_length(trim(department)) between 2 and 120),
    add constraint students_level_check
        check (level is null or level in (100, 200, 300, 400, 500));

alter table public.courses
    add constraint courses_level_check
        check (level is null or level in (100, 200, 300, 400, 500));

create type public.course_request_status as enum ('pending', 'approved', 'rejected');

create table public.course_enrollment_requests (
    id uuid primary key default gen_random_uuid(),
    course_id uuid not null references public.courses (id) on delete cascade,
    student_id uuid not null references public.students (user_id) on delete cascade,
    status public.course_request_status not null default 'pending',
    requested_at timestamptz not null default now(),
    reviewed_by uuid references public.profiles (id),
    reviewed_at timestamptz,
    unique (course_id, student_id),
    check (
        (status = 'pending'::public.course_request_status and reviewed_by is null and reviewed_at is null)
        or (status <> 'pending'::public.course_request_status and reviewed_by is not null and reviewed_at is not null)
    )
);

create index course_requests_status_requested_idx
    on public.course_enrollment_requests (status, requested_at desc);
create index courses_department_level_active_idx
    on public.courses (lower(trim(department)), level, is_active);

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    student_matric text := upper(trim(coalesce(new.raw_user_meta_data ->> 'matric_number', '')));
    student_department text := nullif(trim(coalesce(new.raw_user_meta_data ->> 'department', '')), '');
    student_level_text text := nullif(trim(coalesce(new.raw_user_meta_data ->> 'level', '')), '');
    student_level integer;
begin
    insert into public.profiles (id, full_name, email)
    values (
        new.id,
        coalesce(
            nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
            nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
            'New user'
        ),
        coalesce(new.email, '')
    );

    if student_matric <> '' then
        if student_matric !~ '^[A-Z0-9/-]{4,32}$' then
            raise exception 'Invalid matriculation number' using errcode = '22023';
        end if;
        if student_department is null or char_length(student_department) not between 2 and 120 then
            raise exception 'Enter a department between 2 and 120 characters' using errcode = '22023';
        end if;
        if student_level_text is null or student_level_text not in ('100', '200', '300', '400', '500') then
            raise exception 'Choose a valid student level' using errcode = '22023';
        end if;
        student_level := student_level_text::integer;

        insert into public.students (user_id, matric_number, department, level)
        values (new.id, student_matric, student_department, student_level);
    end if;

    return new;
end;
$$;

create or replace function public.set_student_academic_profile(
    target_department text,
    target_level integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null or not exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'student'::public.app_role
    ) then
        raise exception 'Student access required' using errcode = '42501';
    end if;
    if target_department is null or char_length(trim(target_department)) not between 2 and 120
        or target_level is null or target_level not in (100, 200, 300, 400, 500) then
        raise exception 'Enter a valid department and level' using errcode = '22023';
    end if;

    update public.students
       set department = trim(target_department), level = target_level
     where user_id = auth.uid();
    if not found then
        raise exception 'Student record was not found' using errcode = 'P0002';
    end if;
end;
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
            select 1
            from public.course_enrollments e
            where e.course_id = target_course_id
              and e.student_id = (select auth.uid())
        )
        or exists (
            select 1
            from public.students st
            join public.courses c on c.id = target_course_id
            where st.user_id = (select auth.uid())
              and st.department is not null
              and st.level is not null
              and c.is_active
              and c.level = st.level
              and lower(trim(c.department)) = lower(trim(st.department))
        );
$$;

create or replace function public.create_course_for_level(
    course_code text,
    course_title text,
    course_department text,
    course_semester text,
    course_level integer,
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
        or char_length(trim(course_semester)) not between 2 and 60
        or course_level is null or course_level not in (100, 200, 300, 400, 500) then
        raise exception 'Enter valid course details and select a level' using errcode = '22023';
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
        course_code, course_title, department, semester, level, academic_year, lecturer_id
    ) values (
        upper(trim(course_code)), trim(course_title), trim(course_department),
        trim(course_semester), course_level, nullif(trim(course_academic_year), ''), target_lecturer_id
    ) returning * into created_course;

    return created_course;
end;
$$;

create or replace function public.request_course_enrollment(target_course_id uuid)
returns public.course_enrollment_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
    student_row public.students;
    course_row public.courses;
    current_request public.course_enrollment_requests;
begin
    if auth.uid() is null or not exists (
        select 1 from public.profiles p
        where p.id = auth.uid() and p.role = 'student'::public.app_role
    ) then
        raise exception 'Student access required' using errcode = '42501';
    end if;

    select * into student_row from public.students where user_id = auth.uid();
    if student_row.department is null or student_row.level is null then
        raise exception 'Complete your department and level before requesting a course' using errcode = '22023';
    end if;

    select * into course_row from public.courses
    where id = target_course_id and is_active;
    if not found or course_row.level is distinct from student_row.level
        or lower(trim(course_row.department)) is distinct from lower(trim(student_row.department)) then
        raise exception 'This course is not available for your department and level' using errcode = '42501';
    end if;
    if exists (
        select 1 from public.course_enrollments e
        where e.course_id = target_course_id and e.student_id = auth.uid()
    ) then
        raise exception 'You are already enrolled in this course' using errcode = '23505';
    end if;

    select * into current_request from public.course_enrollment_requests
    where course_id = target_course_id and student_id = auth.uid();

    if found and current_request.status = 'pending' then
        raise exception 'Your request is already waiting for approval' using errcode = '23505';
    elsif found and current_request.status = 'approved' then
        raise exception 'You are already enrolled in this course' using errcode = '23505';
    elsif found then
        update public.course_enrollment_requests
           set status = 'pending'::public.course_request_status,
               requested_at = now(), reviewed_by = null, reviewed_at = null
         where id = current_request.id
        returning * into current_request;
        return current_request;
    end if;

    insert into public.course_enrollment_requests (course_id, student_id)
    values (target_course_id, auth.uid())
    returning * into current_request;
    return current_request;
end;
$$;
create or replace function public.set_course_level(
    target_course_id uuid,
    target_level integer
) returns public.courses
language plpgsql
security definer
set search_path = ''
as $$
declare
    updated_course public.courses;
begin
    if auth.uid() is null or not public.current_user_can_manage_course(target_course_id) then
        raise exception 'Assigned lecturer or administrator access required' using errcode = '42501';
    end if;
    if target_level is null or target_level not in (100, 200, 300, 400, 500) then
        raise exception 'Choose a valid course level' using errcode = '22023';
    end if;

    update public.courses
       set level = target_level
     where id = target_course_id
    returning * into updated_course;

    if not found then
        raise exception 'Course was not found' using errcode = 'P0002';
    end if;
    return updated_course;
end;
$$;

create or replace function public.get_admin_course_enrollment_requests()
returns table (
    request_id uuid,
    course_id uuid,
    course_code text,
    course_title text,
    department text,
    level integer,
    student_id uuid,
    student_name text,
    matric_number text,
    requested_at timestamptz,
    status public.course_request_status
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null or not public.current_user_is_administrator() then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;

    return query
    select r.id, c.id, c.course_code, c.course_title, c.department, c.level,
           st.user_id, p.full_name, st.matric_number, r.requested_at, r.status
    from public.course_enrollment_requests r
    join public.courses c on c.id = r.course_id
    join public.students st on st.user_id = r.student_id
    join public.profiles p on p.id = st.user_id
    order by (r.status = 'pending'::public.course_request_status) desc, r.requested_at desc;
end;
$$;

create or replace function public.review_course_enrollment_request(
    target_request_id uuid,
    decision public.course_request_status
)
returns public.course_enrollment_requests
language plpgsql
security definer
set search_path = ''
as $$
declare
    administrator_id uuid := auth.uid();
    reviewed_request public.course_enrollment_requests;
begin
    if administrator_id is null or not public.current_user_is_administrator() then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;
    if decision not in ('approved'::public.course_request_status, 'rejected'::public.course_request_status) then
        raise exception 'Decision must be approved or rejected' using errcode = '22023';
    end if;

    update public.course_enrollment_requests
       set status = decision,
           reviewed_by = administrator_id,
           reviewed_at = now()
     where id = target_request_id
       and status = 'pending'::public.course_request_status
    returning * into reviewed_request;
    if not found then
        raise exception 'Pending course request was not found' using errcode = 'P0002';
    end if;

    if decision = 'approved'::public.course_request_status then
        insert into public.course_enrollments (course_id, student_id)
        values (reviewed_request.course_id, reviewed_request.student_id)
        on conflict (course_id, student_id) do nothing;
    end if;
    return reviewed_request;
end;
$$;

create or replace function public.get_lecturer_course_roster(target_course_id uuid)
returns table (
    student_id uuid,
    student_name text,
    matric_number text,
    enrolled_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null or not public.current_user_is_approved_lecturer() then
        raise exception 'Approved lecturer access required' using errcode = '42501';
    end if;
    if not exists (
        select 1 from public.courses c
        where c.id = target_course_id and c.lecturer_id = auth.uid()
    ) then
        raise exception 'Course is not assigned to this lecturer' using errcode = '42501';
    end if;

    return query
    select st.user_id, p.full_name, st.matric_number, e.enrolled_at
    from public.course_enrollments e
    join public.students st on st.user_id = e.student_id
    join public.profiles p on p.id = st.user_id
    where e.course_id = target_course_id
    order by p.full_name, st.matric_number;
end;
$$;

alter table public.course_enrollment_requests enable row level security;
create policy course_requests_read_own_or_admin
    on public.course_enrollment_requests for select to authenticated
    using (student_id = (select auth.uid()) or (select public.current_user_is_administrator()));
revoke all on public.course_enrollment_requests from anon, authenticated;
grant select on public.course_enrollment_requests to authenticated;

grant execute on function public.set_student_academic_profile(text, integer) to authenticated;
grant execute on function public.create_course_for_level(text, text, text, text, integer, text, uuid) to authenticated;
grant execute on function public.request_course_enrollment(uuid) to authenticated;
grant execute on function public.set_course_level(uuid, integer) to authenticated;
grant execute on function public.get_admin_course_enrollment_requests() to authenticated;
grant execute on function public.review_course_enrollment_request(uuid, public.course_request_status) to authenticated;
grant execute on function public.get_lecturer_course_roster(uuid) to authenticated;

revoke all on function public.set_student_academic_profile(text, integer) from public, anon;
revoke all on function public.create_course_for_level(text, text, text, text, integer, text, uuid) from public, anon;
revoke all on function public.request_course_enrollment(uuid) from public, anon;
revoke all on function public.set_course_level(uuid, integer) from public, anon;
revoke all on function public.get_admin_course_enrollment_requests() from public, anon;
revoke all on function public.review_course_enrollment_request(uuid, public.course_request_status) from public, anon;
revoke all on function public.get_lecturer_course_roster(uuid) from public, anon;
