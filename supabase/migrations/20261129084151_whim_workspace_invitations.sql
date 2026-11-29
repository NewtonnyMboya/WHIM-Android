create table if not exists public.whim_workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.whim_workspaces(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and length(email) between 3 and 320),
  role text not null check (role in ('admin','staff')),
  token_hash bytea not null unique,
  invited_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at),
  check (accepted_at is null or revoked_at is null)
);

create index if not exists whim_workspace_invitations_workspace_email_idx
  on public.whim_workspace_invitations (workspace_id, email);
create index if not exists whim_workspace_invitations_expiry_idx
  on public.whim_workspace_invitations (expires_at)
  where accepted_at is null and revoked_at is null;

alter table public.whim_workspace_invitations enable row level security;
revoke all on public.whim_workspace_invitations from anon, authenticated;
grant select on public.whim_workspace_invitations to authenticated;

create policy whim_invitations_select_admin
  on public.whim_workspace_invitations
  for select to authenticated
  using (private.whim_has_workspace_role(workspace_id, array['owner','admin']));

comment on table public.whim_workspace_invitations is
  'WHIM workspace invitations. Token hashes only; creation, delivery, acceptance and revocation must run through trusted server-side functions.';
