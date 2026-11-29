import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply(500, { error: "Server configuration is incomplete" });

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return reply(401, { error: "Authentication required" });

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return reply(401, { error: "Invalid or expired session" });

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "Request body must be valid JSON" });
  }

  const action = body.action;
  const workspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
  if (!workspaceId) return reply(400, { error: "workspace_id is required" });

  if (action === "accept") {
    const token = typeof body.invite_token === "string" ? body.invite_token : "";
    if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) {
      return reply(400, { error: "A valid invitation token is required" });
    }
    const email = (authData.user.email ?? "").trim().toLowerCase();
    if (!email || !authData.user.email_confirmed_at) {
      return reply(403, { error: "Verify the invited email address before accepting this invitation" });
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const tokenHash = "\\x" + Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const { data: accepted, error: acceptError } = await admin.rpc("whim_accept_workspace_invitation", {
      p_workspace_id: workspaceId,
      p_user_id: authData.user.id,
      p_email: email,
      p_token_hash: tokenHash,
    });
    if (acceptError) return reply(500, { error: "Could not safely accept this invitation" });
    const outcome = Array.isArray(accepted) ? accepted[0] : accepted;
    if (!outcome?.accepted) return reply(404, { error: "Invitation is invalid, expired, revoked, or already used" });
    return reply(200, { success: true, workspace_id: workspaceId, role: outcome.member_role, status: "active" });
  }

  const { data: actor, error: actorError } = await admin
    .from("whim_workspace_members")
    .select("role, status")
    .eq("workspace_id", workspaceId)
    .eq("user_id", authData.user.id)
    .maybeSingle();
  if (actorError) return reply(500, { error: "Could not verify workspace permissions" });
  if (!actor || actor.status !== "active" || !["owner", "admin"].includes(actor.role)) {
    return reply(403, { error: "Workspace owner or administrator access required" });
  }

  if (action === "list_members") {
    const { data: rows, error: membersError } = await admin
      .from("whim_workspace_members")
      .select("workspace_id, user_id, role, status, created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true });
    if (membersError) return reply(500, { error: "Could not load workspace members" });
    const members = await Promise.all((rows ?? []).map(async (member) => {
      const { data: account } = await admin.auth.admin.getUserById(member.user_id);
      return {
        ...member,
        email: account.user?.email ?? null,
        last_sign_in_at: account.user?.last_sign_in_at ?? null,
      };
    }));
    return reply(200, { success: true, workspace_id: workspaceId, members });
  }

  if (action === "invite") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const role = body.role === "admin" ? "admin" : body.role === "staff" ? "staff" : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
      return reply(400, { error: "A valid email address is required" });
    }
    if (!role) return reply(400, { error: "role must be admin or staff" });
    if (role === "admin" && actor.role !== "owner") {
      return reply(403, { error: "Only the workspace owner can invite administrators" });
    }

    const redirectBase = typeof body.redirect_to === "string" ? body.redirect_to : "";
    if (!redirectBase || !/^https:\/\//i.test(redirectBase)) {
      return reply(400, { error: "A verified HTTPS redirect_to URL is required" });
    }
    const { data: workspace, error: workspaceError } = await admin
      .from("whim_workspaces")
      .select("name")
      .eq("id", workspaceId)
      .maybeSingle();
    if (workspaceError || !workspace) return reply(404, { error: "Workspace not found" });

    let existing = null;
    for (let page = 1; page <= 20; page++) {
      const { data: userPage, error: lookupError } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (lookupError) return reply(500, { error: "Could not check account status" });
      existing = userPage.users.find((u) => (u.email ?? "").toLowerCase() === email) ?? null;
      if (existing || userPage.users.length < 1000) break;
    }
    if (existing) {
      const { data: existingMembership, error: memberLookupError } = await admin
        .from("whim_workspace_members")
        .select("status")
        .eq("workspace_id", workspaceId)
        .eq("user_id", existing.id)
        .maybeSingle();
      if (memberLookupError) return reply(500, { error: "Could not check existing membership" });
      if (existingMembership?.status === "active") {
        return reply(409, { error: "This account is already an active workspace member" });
      }
      if (existingMembership?.status === "invited") {
        return reply(409, { error: "An invitation is already pending for this account" });
      }
    }

    const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
    const inviteToken = Array.from(tokenBytes).map((b) => b.toString(16).padStart(2, "0")).join("");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(inviteToken));
    const tokenHash = "\\x" + Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const inviteUrl = new URL(redirectBase);
    inviteUrl.searchParams.set("workspace_id", workspaceId);
    inviteUrl.searchParams.set("invite_token", inviteToken);

    const { error: revokeOldError } = await admin
      .from("whim_workspace_invitations")
      .update({ revoked_at: new Date().toISOString() })
      .eq("workspace_id", workspaceId)
      .eq("email", email)
      .is("accepted_at", null)
      .is("revoked_at", null);
    if (revokeOldError) return reply(500, { error: "Could not prepare a new invitation" });

    const targetUserId = existing?.id ?? null;
    if (targetUserId) {
      const { error: memberError } = await admin.from("whim_workspace_members").upsert({
        workspace_id: workspaceId, user_id: targetUserId, role, status: "invited",
      });
      if (memberError) return reply(500, { error: "Could not prepare workspace membership" });
    }

    const { data: invitation, error: invitationError } = await admin
      .from("whim_workspace_invitations")
      .insert({
        workspace_id: workspaceId,
        email,
        role,
        token_hash: tokenHash,
        invited_by: authData.user.id,
        expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .select("id")
      .single();
    if (invitationError) return reply(500, { error: "Could not create secure invitation" });

    let emailError = null;
    if (existing) {
      const sent = await admin.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false, emailRedirectTo: inviteUrl.toString() },
      });
      emailError = sent.error;
    } else {
      const sent = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo: inviteUrl.toString(),
        data: { whim_workspace_name: workspace.name },
      });
      emailError = sent.error;
      if (!emailError && sent.data.user) {
        const { error: memberError } = await admin.from("whim_workspace_members").upsert({
          workspace_id: workspaceId, user_id: sent.data.user.id, role, status: "invited",
        });
        if (memberError) {
          await admin.from("whim_workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", invitation.id);
          return reply(500, { error: "Email sent but pending membership could not be recorded; issue a fresh invitation after resolving this error" });
        }
      }
    }
    if (emailError) {
      await admin.from("whim_workspace_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", invitation.id);
      if (targetUserId) {
        await admin.from("whim_workspace_members").update({ status: "revoked" })
          .eq("workspace_id", workspaceId).eq("user_id", targetUserId).eq("status", "invited");
      }
      return reply(400, { error: "Could not send the invitation email. Check Supabase Auth email configuration." });
    }

    return reply(200, {
      success: true,
      workspace: workspace.name,
      email,
      role,
      status: "invited",
      expires_in_days: 7,
    });
  }

  if (action === "set_role") {
    const targetUserId = typeof body.user_id === "string" ? body.user_id : "";
    const role = body.role === "admin" ? "admin" : body.role === "staff" ? "staff" : "";
    if (!targetUserId) return reply(400, { error: "user_id is required" });
    if (!role) return reply(400, { error: "role must be admin or staff" });
    if (actor.role !== "owner" && role !== "staff") {
      return reply(403, { error: "Only the workspace owner can assign administrator access" });
    }
    const { data: target, error: targetError } = await admin
      .from("whim_workspace_members")
      .select("role, status")
      .eq("workspace_id", workspaceId)
      .eq("user_id", targetUserId)
      .maybeSingle();
    if (targetError || !target) return reply(404, { error: "Workspace member not found" });
    if (target.role === "owner" || targetUserId === authData.user.id) {
      return reply(403, { error: "The owner and your own account role cannot be changed here" });
    }
    if (actor.role !== "owner" && target.role === "admin") {
      return reply(403, { error: "Only the workspace owner can change an administrator role" });
    }
    const { error: updateError } = await admin
      .from("whim_workspace_members")
      .update({ role })
      .eq("workspace_id", workspaceId)
      .eq("user_id", targetUserId);
    if (updateError) return reply(500, { error: "Could not update workspace member role" });
    return reply(200, { success: true, user_id: targetUserId, role, status: target.status });
  }

  if (action === "revoke") {
    const targetUserId = typeof body.user_id === "string" ? body.user_id : "";
    if (!targetUserId) return reply(400, { error: "user_id is required" });
    const { data: target, error: targetError } = await admin
      .from("whim_workspace_members")
      .select("role, status")
      .eq("workspace_id", workspaceId)
      .eq("user_id", targetUserId)
      .maybeSingle();
    if (targetError || !target) return reply(404, { error: "Workspace member not found" });
    if (targetUserId === authData.user.id) {
      return reply(403, { error: "You cannot revoke your own workspace access" });
    }
    if (target.role === "owner") return reply(403, { error: "The workspace owner cannot be revoked" });
    if (actor.role !== "owner" && target.role === "admin") {
      return reply(403, { error: "Only the workspace owner can revoke an administrator" });
    }
    const { data: targetAuth, error: authLookupError } = await admin.auth.admin.getUserById(targetUserId);
    if (authLookupError) return reply(500, { error: "Could not verify target account" });
    const targetEmail = (targetAuth.user?.email ?? "").trim().toLowerCase();
    if (targetEmail) {
      const { error: invitationRevokeError } = await admin
        .from("whim_workspace_invitations")
        .update({ revoked_at: new Date().toISOString() })
        .eq("workspace_id", workspaceId)
        .eq("email", targetEmail)
        .is("accepted_at", null)
        .is("revoked_at", null);
      if (invitationRevokeError) return reply(500, { error: "Could not revoke pending invitations" });
    }
    const { error: revokeError } = await admin
      .from("whim_workspace_members")
      .update({ status: "revoked" })
      .eq("workspace_id", workspaceId)
      .eq("user_id", targetUserId);
    if (revokeError) return reply(500, { error: "Could not revoke workspace membership" });
    return reply(200, { success: true, status: "revoked" });
  }

  return reply(400, { error: "Unsupported action. Use list_members, invite, accept, set_role, or revoke." });
});
