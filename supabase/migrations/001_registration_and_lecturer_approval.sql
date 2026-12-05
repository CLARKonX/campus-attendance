create extension if not exists pgcrypto;

create type public.app_role as enum ('student', 'lecturer', 'administrator');
create type public.lecturer_review_status as enum ('pending', 'approved', 'rejected');

create table public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    role public.app_role not null default 'student',
    full_name text not null check (char_length(full_name) between 2 and 120),
    email text not null,
    lecturer_status public.lecturer_review_status,
    created_at timestamptz not null default now(),
    constraint lecturer_status_matches_role check (
        (role = 'lecturer' and lecturer_status = 'approved'::public.lecturer_review_status)
        or (role = 'student' and (lecturer_status is null or lecturer_status in ('pending'::public.lecturer_review_status, 'rejected'::public.lecturer_review_status)))
        or (role = 'administrator' and lecturer_status is null)
    )
);

create table public.students (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    matric_number text not null unique
        check (matric_number = upper(trim(matric_number)) and char_length(matric_number) between 4 and 32),
    created_at timestamptz not null default now()
);

create table public.lecturer_applications (
    user_id uuid primary key references public.profiles (id) on delete cascade,
    department text not null check (char_length(trim(department)) between 2 and 120),
    status public.lecturer_review_status not null default 'pending',
    submitted_at timestamptz not null default now(),
    reviewed_by uuid references public.profiles (id),
    reviewed_at timestamptz,
    rejection_reason text,
    constraint review_fields_match_status check (
        (status = 'pending' and reviewed_by is null and reviewed_at is null)
        or (status <> 'pending' and reviewed_by is not null and reviewed_at is not null)
    )
);

create index lecturer_applications_status_submitted_idx
    on public.lecturer_applications (status, submitted_at desc);

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
    return new;
end;
$$;

create trigger on_auth_user_created_profile
    after insert on auth.users
    for each row execute function public.create_profile_for_auth_user();

create or replace function public.current_user_is_administrator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.profiles p
        where p.id = (select auth.uid())
          and p.role = 'administrator'::public.app_role
    );
$$;

create or replace function public.current_user_is_approved_lecturer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.profiles p
        where p.id = (select auth.uid())
          and p.role = 'lecturer'::public.app_role
          and p.lecturer_status = 'approved'::public.lecturer_review_status
    );
$$;

create or replace function public.submit_lecturer_application(application_department text)
returns public.lecturer_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
    applicant_id uuid := auth.uid();
    application public.lecturer_applications;
begin
    if applicant_id is null then
        raise exception 'Authentication required' using errcode = '28000';
    end if;

    if char_length(trim(application_department)) not between 2 and 120 then
        raise exception 'Enter a valid department' using errcode = '22023';
    end if;

        if not exists (
                select 1 from public.profiles
                where id = applicant_id
                    and role = 'student'::public.app_role
                    and lecturer_status is null
        ) then
        raise exception 'This account cannot submit another lecturer application' using errcode = '42501';
    end if;

        update public.profiles
             set lecturer_status = 'pending'::public.lecturer_review_status
         where id = applicant_id;

    insert into public.lecturer_applications (user_id, department)
    values (applicant_id, trim(application_department))
    returning * into application;

    return application;
end;
$$;

create or replace function public.review_lecturer_application(
    applicant_id uuid,
    decision public.lecturer_review_status,
    reason text default null
)
returns public.lecturer_applications
language plpgsql
security definer
set search_path = ''
as $$
declare
    reviewer_id uuid := auth.uid();
    application public.lecturer_applications;
begin
    if reviewer_id is null or not public.current_user_is_administrator() then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;
    if reviewer_id = applicant_id then
        raise exception 'Administrators cannot review their own application' using errcode = '42501';
    end if;
    if decision not in ('approved'::public.lecturer_review_status, 'rejected'::public.lecturer_review_status) then
        raise exception 'Decision must be approved or rejected' using errcode = '22023';
    end if;

    update public.lecturer_applications
       set status = decision,
           reviewed_by = reviewer_id,
           reviewed_at = now(),
           rejection_reason = case when decision = 'rejected' then nullif(trim(reason), '') else null end
     where user_id = applicant_id
       and status = 'pending'::public.lecturer_review_status
    returning * into application;

    if not found then
        raise exception 'Pending lecturer application not found' using errcode = 'P0002';
    end if;

    update public.profiles
             set role = case when decision = 'approved' then 'lecturer'::public.app_role else 'student'::public.app_role end,
                     lecturer_status = decision
     where id = applicant_id
       and lecturer_status = 'pending'::public.lecturer_review_status;

    if not found then
        raise exception 'Applicant profile is not pending review' using errcode = 'P0002';
    end if;

    return application;
end;
$$;

alter table public.profiles enable row level security;
alter table public.students enable row level security;
alter table public.lecturer_applications enable row level security;

create policy profiles_read_own_or_administrator
    on public.profiles for select to authenticated
    using (id = (select auth.uid()) or (select public.current_user_is_administrator()));

create policy students_read_own_or_administrator
    on public.students for select to authenticated
    using (user_id = (select auth.uid()) or (select public.current_user_is_administrator()));

create policy applications_read_own_or_administrator
    on public.lecturer_applications for select to authenticated
    using (user_id = (select auth.uid()) or (select public.current_user_is_administrator()));

revoke all on public.profiles, public.students, public.lecturer_applications from anon, authenticated;
grant select on public.profiles, public.students, public.lecturer_applications to authenticated;
grant execute on function public.current_user_is_administrator() to authenticated;
grant execute on function public.current_user_is_approved_lecturer() to authenticated;
grant execute on function public.submit_lecturer_application(text) to authenticated;
grant execute on function public.review_lecturer_application(uuid, public.lecturer_review_status, text) to authenticated;
revoke all on function public.current_user_is_administrator() from public, anon;
revoke all on function public.current_user_is_approved_lecturer() from public, anon;
revoke all on function public.submit_lecturer_application(text) from public, anon;
revoke all on function public.review_lecturer_application(uuid, public.lecturer_review_status, text) from public, anon;
revoke all on function public.create_profile_for_auth_user() from public, anon, authenticated;

comment on table public.lecturer_applications is
    'Lecturer applications are readable by the applicant and administrators; decisions are made through the guarded review function.';
comment on function public.submit_lecturer_application(text) is
    'Allows an authenticated student to submit one application. The applicant remains a student until an administrator approves the application.';
comment on function public.review_lecturer_application(uuid, public.lecturer_review_status, text) is
    'Allows an administrator other than the applicant to approve or reject a pending lecturer application.';