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
    const { data: membership, error } = await admin
      .from("whim_workspace_members")
      .select("workspace_id, status")
      .eq("workspace_id", workspaceId)
      .eq("user_id", authData.user.id)
      .maybeSingle();
    if (error) return reply(500, { error: "Could not verify invitation" });
    if (!membership || membership.status !== "invited") {
      return reply(404, { error: "No pending invitation found for this account" });
    }
    const { error: updateError } = await admin
      .from("whim_workspace_members")
      .update({ status: "active" })
      .eq("workspace_id", workspaceId)
      .eq("user_id", authData.user.id)
      .eq("status", "invited");
    if (updateError) return reply(500, { error: "Could not activate membership" });
    return reply(200, { success: true, workspace_id: workspaceId, status: "active" });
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

    const { data: workspace, error: workspaceError } = await admin
      .from("whim_workspaces")
      .select("name")
      .eq("id", workspaceId)
      .maybeSingle();
    if (workspaceError || !workspace) return reply(404, { error: "Workspace not found" });

    let existing = null;
    for (let page = 1; page <= 20; page++) {
      const { data: userPage, error: lookupError } = await admin.auth.admin.listUsers({
        page,
        perPage: 1000,
      });
      if (lookupError) return reply(500, { error: "Could not check account status" });
      existing = userPage.users.find((u) => (u.email ?? "").toLowerCase() === email) ?? null;
      if (existing || userPage.users.length < 1000) break;
    }
    if (existing) {
      const { data: existingMembership } = await admin
        .from("whim_workspace_members")
        .select("status")
        .eq("workspace_id", workspaceId)
        .eq("user_id", existing.id)
        .maybeSingle();
      if (existingMembership?.status === "active") {
        return reply(409, { error: "This account is already an active workspace member" });
      }
      if (existingMembership?.status === "invited") {
        return reply(409, { error: "An invitation is already pending for this account" });
      }
      const { error: emailError } = await admin.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          ...(typeof body.redirect_to === "string" ? { emailRedirectTo: body.redirect_to } : {}),
        },
      });
      if (emailError) return reply(400, { error: "Could not send the account activation email" });
      const { error: memberError } = await admin.from("whim_workspace_members").upsert({
        workspace_id: workspaceId,
        user_id: existing.id,
        role,
        status: "invited",
      });
      if (memberError) return reply(500, { error: "Activation email was sent, but workspace membership could not be recorded. Contact an administrator." });
      return reply(200, { success: true, workspace: workspace.name, email, role, status: "invited", existing_account: true });
    }

    const redirectTo = typeof body.redirect_to === "string" ? body.redirect_to : undefined;
    const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      redirectTo,
      data: { whim_workspace_id: workspaceId, whim_workspace_name: workspace.name, whim_workspace_role: role },
    });
    if (inviteError || !invited.user) {
      return reply(400, { error: inviteError?.message ?? "Could not send invitation email" });
    }

    const { error: memberError } = await admin.from("whim_workspace_members").upsert({
      workspace_id: workspaceId,
      user_id: invited.user.id,
      role,
      status: "invited",
    });
    if (memberError) {
      return reply(500, { error: "Invitation email was sent, but workspace membership could not be recorded. Contact an administrator." });
    }
    return reply(200, { success: true, workspace: workspace.name, email, role, status: "invited" });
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
    if (target.role === "owner") return reply(403, { error: "The workspace owner cannot be revoked" });
    if (actor.role !== "owner" && target.role === "admin") {
      return reply(403, { error: "Only the workspace owner can revoke an administrator" });
    }
    const { error: revokeError } = await admin
      .from("whim_workspace_members")
      .update({ status: "revoked" })
      .eq("workspace_id", workspaceId)
      .eq("user_id", targetUserId);
    if (revokeError) return reply(500, { error: "Could not revoke workspace membership" });
    return reply(200, { success: true, status: "revoked" });
  }

  return reply(400, { error: "Unsupported action. Use invite, accept, or revoke." });
});
