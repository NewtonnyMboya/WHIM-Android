create or replace function private.whim_accept_workspace_invitation(
  p_workspace_id uuid,
  p_user_id uuid,
  p_email text,
  p_token_hash bytea
)
returns table(accepted boolean, member_role text)
language plpgsql
security definer
set search_path = public, private, pg_temp
as $function$
declare
  v_invitation public.whim_workspace_invitations%rowtype;
begin
  if p_workspace_id is null or p_user_id is null or p_email is null or p_token_hash is null then
    raise exception 'Invitation details are required' using errcode = '22023';
  end if;
  select * into v_invitation
    from public.whim_workspace_invitations i
   where i.workspace_id = p_workspace_id
     and i.email = lower(trim(p_email))
     and i.token_hash = p_token_hash
     and i.accepted_at is null
     and i.revoked_at is null
     and i.expires_at > now()
   order by i.created_at desc
   limit 1
   for update;
  if not found then
    return query select false, null::text;
    return;
  end if;
  insert into public.whim_workspace_members(workspace_id, user_id, role, status)
  values (p_workspace_id, p_user_id, v_invitation.role, 'active')
  on conflict (workspace_id, user_id) do update
    set role = excluded.role, status = 'active'
    where public.whim_workspace_members.role <> 'owner';
  if not found then
    raise exception 'Could not activate workspace membership' using errcode = '42501';
  end if;
  update public.whim_workspace_invitations
     set accepted_at = now()
   where id = v_invitation.id and accepted_at is null and revoked_at is null;
  return query select true, v_invitation.role;
end;
$function$;
revoke all on function private.whim_accept_workspace_invitation(uuid, uuid, text, bytea) from public, anon, authenticated;
grant execute on function private.whim_accept_workspace_invitation(uuid, uuid, text, bytea) to service_role;