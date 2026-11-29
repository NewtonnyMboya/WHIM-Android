import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
  "Content-Type": "application/json",
};

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (!["GET", "PUT"].includes(req.method)) return json(405, { error: "Method not allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization") ?? "";
  if (!url || !anonKey || !serviceKey) return json(500, { error: "Server configuration is incomplete" });
  if (!authorization.startsWith("Bearer ")) return json(401, { error: "Authentication required" });

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: auth, error: authError } = await userClient.auth.getUser();
  if (authError || !auth.user) return json(401, { error: "Invalid or expired session" });

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let workspaceId = "";
  let payload: Record<string, unknown> | undefined;
  let expectedRevision: number | undefined;
  try {
    if (req.method === "GET") {
      const requestUrl = new URL(req.url);
      workspaceId = requestUrl.searchParams.get("workspace_id") ?? "";
    } else {
      const body = await req.json();
      workspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
      if (!Number.isSafeInteger(body.expected_revision) || body.expected_revision < 0) {
        return json(400, { error: "expected_revision must be a non-negative integer" });
      }
      expectedRevision = body.expected_revision;
      if (!body.state || typeof body.state !== "object" || Array.isArray(body.state)) {
        return json(400, { error: "state must be a JSON object" });
      }
      payload = body.state;
    }
  } catch {
    return json(400, { error: "Invalid request body or query" });
  }

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return json(400, { error: "A valid workspace_id is required" });
  }

  const { data: membership, error: memberError } = await admin
    .from("whim_workspace_members")
    .select("role, status")
    .eq("workspace_id", workspaceId)
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (memberError) return json(500, { error: "Could not verify workspace membership" });
  if (!membership || membership.status !== "active") {
    return json(403, { error: "Active workspace membership required" });
  }

  if (req.method === "GET") {
    const { data, error } = await admin
      .from("whim_inventory_state")
      .select("state, revision, updated_at, updated_by")
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    if (error) return json(500, { error: "Could not load shared inventory" });
    if (!data) return json(404, { error: "Shared inventory has not been initialized" });
    return json(200, { workspace_id: workspaceId, state: data.state, revision: data.revision, updated_at: data.updated_at });
  }

  const { data: saved, error: saveError } = await userClient.rpc("whim_save_inventory_state", {
    p_workspace_id: workspaceId,
    p_expected_revision: expectedRevision,
    p_state: payload,
  });

  if (saveError) {
    return json(500, { error: "Could not save shared inventory" });
  }

  const outcome = Array.isArray(saved) ? saved[0] : saved;
  if (!outcome?.saved) {
    const { data: latest } = await admin
      .from("whim_inventory_state")
      .select("state, revision, updated_at")
      .eq("workspace_id", workspaceId)
      .maybeSingle();
    return json(409, {
      error: "Inventory changed on another device",
      conflict: true,
      current_revision: outcome?.current_revision ?? latest?.revision,
      latest,
    });
  }

  return json(200, {
    success: true,
    workspace_id: workspaceId,
    saved: true,
    revision: outcome.current_revision,
  });
});
