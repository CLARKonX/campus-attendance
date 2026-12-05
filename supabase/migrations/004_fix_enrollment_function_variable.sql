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
    resolved_student_id uuid;
    created_enrollment public.course_enrollments;
begin
    if auth.uid() is null or not public.current_user_is_administrator() then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;

    select s.user_id into resolved_student_id
    from public.students s
    where s.matric_number = upper(trim(student_matric_number));

    if resolved_student_id is null then
        raise exception 'Student matriculation number was not found' using errcode = 'P0002';
    end if;
    if not exists (
        select 1 from public.courses c
        where c.id = target_course_id and c.is_active
    ) then
        raise exception 'Active course was not found' using errcode = 'P0002';
    end if;

    insert into public.course_enrollments (course_id, student_id)
    values (target_course_id, resolved_student_id)
    on conflict (course_id, student_id) do nothing
    returning * into created_enrollment;

    if not found then
        raise exception 'Student is already enrolled in this course' using errcode = '23505';
    end if;

    return created_enrollment;
end;
$$;
