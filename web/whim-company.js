/* WHIM company + staff account client.
 * Pass an initialized Supabase JS v2 client. Never pass a service-role key here.
 */
(function (root) {
  "use strict";

  function createWhimCompanyClient(supabase) {
    if (!supabase || !supabase.auth || !supabase.from || !supabase.functions) {
      throw new Error("An initialized Supabase client is required");
    }

    async function currentUser() {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      if (!data.user) throw new Error("Sign in to WHIM first");
      return data.user;
    }

    async function signUp({ email, password, fullName, redirectTo }) {
      if (!email || !password || password.length < 10) {
        throw new Error("Enter an email and a password of at least 10 characters");
      }
      const { data, error } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password,
        options: {
          data: fullName ? { full_name: fullName.trim() } : {},
          ...(redirectTo ? { emailRedirectTo: redirectTo } : {})
        }
      });
      if (error) throw error;
      return data;
    }

    async function signIn({ email, password }) {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password
      });
      if (error) throw error;
      return data;
    }

    async function signOut() {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
    }

    async function createCompany(companyName) {
      const name = String(companyName || "").trim();
      if (name.length < 2 || name.length > 160) {
        throw new Error("Company name must be between 2 and 160 characters");
      }
      // Create through a narrowly scoped SECURITY DEFINER RPC. The database
      // derives created_by from auth.uid(), so client-supplied owner IDs cannot
      // drift from the authenticated JWT identity or fail the INSERT RLS check.
      await currentUser();
      const { data, error } = await supabase
        .rpc("whim_create_workspace", { p_name: name })
        .single();
      if (error) throw error;
      return { ...data, role: "owner", status: "active" };
    }

    async function listCompanies() {
      const user = await currentUser();
      const { data: memberships, error: membershipError } = await supabase
        .from("whim_workspace_members")
        .select("workspace_id, role, status")
        .eq("user_id", user.id)
        .eq("status", "active");
      if (membershipError) throw membershipError;
      const ids = (memberships || []).map((m) => m.workspace_id);
      if (!ids.length) return [];
      const { data: companies, error } = await supabase
        .from("whim_workspaces")
        .select("id, name, created_at")
        .in("id", ids)
        .order("name", { ascending: true });
      if (error) throw error;
      const roles = new Map(memberships.map((m) => [m.workspace_id, m.role]));
      return (companies || []).map((company) => ({
        ...company,
        role: roles.get(company.id),
        status: "active"
      }));
    }

    async function listStaff(workspaceId) {
      const { data, error } = await supabase.functions.invoke("whim-workspace-members", {
        body: { action: "list_members", workspace_id: workspaceId }
      });
      if (error) throw error;
      if (!data || !data.success) throw new Error(data?.error || "Could not load company staff");
      return data.members || [];
    }

    async function inviteStaff({ workspaceId, email, role = "staff", redirectTo }) {
      const { data, error } = await supabase.functions.invoke("whim-workspace-members", {
        body: {
          action: "invite",
          workspace_id: workspaceId,
          email,
          role,
          redirect_to: redirectTo
        }
      });
      if (error) throw error;
      if (!data || !data.success) throw new Error(data?.error || "Could not invite staff member");
      return data;
    }

    async function acceptInvitation({ workspaceId, inviteToken }) {
      const { data, error } = await supabase.functions.invoke("whim-workspace-members", {
        body: {
          action: "accept",
          workspace_id: workspaceId,
          invite_token: inviteToken
        }
      });
      if (error) throw error;
      if (!data || !data.success) throw new Error(data?.error || "Could not accept invitation");
      return data;
    }

    async function setStaffRole({ workspaceId, userId, role }) {
      if (!["admin", "staff"].includes(role)) {
        throw new Error("role must be admin or staff");
      }
      const { data, error } = await supabase.functions.invoke("whim-workspace-members", {
        body: {
          action: "set_role",
          workspace_id: workspaceId,
          user_id: userId,
          role
        }
      });
      if (error) throw error;
      if (!data || !data.success) throw new Error(data?.error || "Could not update staff role");
      return data;
    }

    async function revokeStaff({ workspaceId, userId }) {
      const { data, error } = await supabase.functions.invoke("whim-workspace-members", {
        body: {
          action: "revoke",
          workspace_id: workspaceId,
          user_id: userId
        }
      });
      if (error) throw error;
      if (!data || !data.success) throw new Error(data?.error || "Could not revoke staff access");
      return data;
    }

    return {
      signUp,
      signIn,
      signOut,
      currentUser,
      createCompany,
      listCompanies,
      listStaff,
      inviteStaff,
      setStaffRole,
      acceptInvitation,
      revokeStaff
    };
  }

  root.createWhimCompanyClient = createWhimCompanyClient;
})(typeof window !== "undefined" ? window : globalThis);
