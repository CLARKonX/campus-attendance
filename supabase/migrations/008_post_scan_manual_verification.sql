create or replace function public.activate_manual_verification(target_session_id uuid)
returns public.attendance_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    updated_session public.attendance_sessions;
begin
    if caller_id is null or not public.current_user_can_manage_session(target_session_id) then
        raise exception 'Assigned lecturer or administrator access required' using errcode = '42501';
    end if;

    update public.attendance_sessions
       set manual_verification = true
     where id = target_session_id
       and closed_at is null
    returning * into updated_session;

    if not found then
        raise exception 'Active attendance session was not found' using errcode = 'P0002';
    end if;

    update public.attendance_records
       set status = 'pending'::public.attendance_record_status,
           reviewed_by = null,
           reviewed_at = null,
           rejection_reason = null
     where session_id = target_session_id
       and status = 'recorded'::public.attendance_record_status;

    return updated_session;
end;
$$;

revoke all on function public.activate_manual_verification(uuid) from public, anon;
grant execute on function public.activate_manual_verification(uuid) to authenticated;
