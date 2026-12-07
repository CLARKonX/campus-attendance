create or replace function public.admin_provision_lecturer(
    target_user_id uuid,
    target_department text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    administrator_id uuid := auth.uid();
begin
    if administrator_id is null or not public.current_user_is_administrator() then
        raise exception 'Administrator access required' using errcode = '42501';
    end if;
    if char_length(trim(target_department)) not between 2 and 120 then
        raise exception 'Department must be between 2 and 120 characters' using errcode = '22023';
    end if;

    update public.profiles
       set role = 'lecturer'::public.app_role,
           lecturer_status = 'approved'::public.lecturer_review_status
     where id = target_user_id
       and role = 'student'::public.app_role;

    if not found then
        raise exception 'New account profile was not found' using errcode = 'P0002';
    end if;

    insert into public.lecturer_applications (
        user_id, department, status, reviewed_by, reviewed_at
    ) values (
        target_user_id,
        trim(target_department),
        'approved'::public.lecturer_review_status,
        administrator_id,
        now()
    )
    on conflict (user_id) do update
       set department = excluded.department,
           status = excluded.status,
           reviewed_by = excluded.reviewed_by,
           reviewed_at = excluded.reviewed_at,
           rejection_reason = null;
end;
$$;

revoke all on function public.admin_provision_lecturer(uuid, text) from public, anon;
grant execute on function public.admin_provision_lecturer(uuid, text) to authenticated;
