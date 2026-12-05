create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    student_matric text := upper(trim(coalesce(new.raw_user_meta_data ->> 'matric_number', '')));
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

        insert into public.students (user_id, matric_number)
        values (new.id, student_matric);
    end if;

    return new;
end;
$$;
