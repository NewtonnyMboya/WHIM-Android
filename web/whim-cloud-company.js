/* WHIM cloud company access bootstrap.
 * This deliberately leaves the legacy local sign-in and inventory untouched.
 * Cloud company identity and staff membership use Supabase Auth.
 */
(function () {
  "use strict";

  const PROJECT_URL = "https://fxxsieljjuoshtjkhsyl.supabase.co";
  const PUBLISHABLE_KEY = "sb_publishable_I_u0NCb6P-wCnYRPPMYqHw_HrisdLqp";
  const ACTIVE_KEY = "whim_active_workspace_v1";
  const $ = (tag, props = {}, text = "") => {
    const el = document.createElement(tag);
    Object.entries(props).forEach(([key, value]) => {
      if (key === "className") el.className = value;
      else if (key === "textContent") el.textContent = value;
      else el.setAttribute(key, value);
    });
    if (text) el.textContent = text;
    return el;
  };

  async function start() {
    const host = document.getElementById("companyIdentityPanel");
    if (!host || !window.supabase?.createClient ||
        !window.createWhimCompanyClient || !window.mountWhimCompanyAdmin) return;

    const section = $("section", { className: "whim-cloud-company", "aria-label": "Cloud company access" });
    section.style.cssText = "margin-top:22px;padding:16px;border:1px solid var(--line,#dfe5ee);border-radius:12px;background:var(--card,#fff)";
    const heading = $("h2", {}, "WHIM Cloud Company & Staff");
    const intro = $("p", { className: "muted" },
      "Sign in with a WHIM cloud account to create or join a company. Company members share one cloud inventory when cloud sync is enabled.");
    const status = $("p", { role: "status", "aria-live": "polite" });
    const authForm = $("form", { autocomplete: "on" });
    authForm.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin:12px 0";
    const email = $("input", { type: "email", required: "required", maxlength: "254", placeholder: "Cloud account email", "aria-label": "Cloud account email" });
    const password = $("input", { type: "password", required: "required", minlength: "10", maxlength: "128", placeholder: "Password (10+ characters)", "aria-label": "Cloud account password", autocomplete: "current-password" });
    const signIn = $("button", { type: "submit", className: "btn" }, "Sign in");
    const signUp = $("button", { type: "button", className: "btn secondary" }, "Create cloud account");
    authForm.append(email, password, signIn, signUp);

    const account = $("div");
    const companyForm = $("form");
    companyForm.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin:12px 0";
    const companyName = $("input", { type: "text", maxlength: "160", minlength: "2", placeholder: "Company name", "aria-label": "Company name" });
    const createCompany = $("button", { type: "submit", className: "btn" }, "Create company");
    companyForm.append(companyName, createCompany);
    const companySelect = $("select", { "aria-label": "Select company" });
    const refreshButton = $("button", { type: "button", className: "btn secondary" }, "Refresh companies");
    const signOut = $("button", { type: "button", className: "btn secondary" }, "Sign out of cloud");
    const staffHost = $("div");
    account.append(companyForm, companySelect, refreshButton, signOut, staffHost);
    section.append(heading, intro, status, authForm, account);
    host.appendChild(section);

    const supabase = window.supabase.createClient(PROJECT_URL, PUBLISHABLE_KEY);
    const client = window.createWhimCompanyClient(supabase);
    window.whimCloudCompanyContext = {
      getSupabase: () => supabase,
      getActiveCompany: () => selectedCompany()
    };
    let staffPanel = null;
    let companies = [];

    function say(message, error = false) {
      status.textContent = message || "";
      status.style.color = error ? "var(--red,#dc2626)" : "";
    }
    function clearStaff() {
      if (staffPanel) staffPanel.dispose();
      staffPanel = null;
      staffHost.replaceChildren();
    }
    function selectedCompany() {
      return companies.find((item) => item.id === companySelect.value) || null;
    }
    async function mountSelectedCompany() {
      clearStaff();
      const company = selectedCompany();
      if (!company) return;
      try { localStorage.setItem(ACTIVE_KEY, company.id); } catch (_) {}
      if (["owner", "admin"].includes(company.role)) {
        staffPanel = window.mountWhimCompanyAdmin({
          container: staffHost,
          client,
          workspaceId: company.id,
          role: company.role,
          redirectTo: window.location.origin + window.location.pathname
        });
        await staffPanel.refresh();
      } else {
        staffHost.appendChild($("p", { className: "muted" },
          "You are a staff member of this company. Inventory access is controlled by your company membership."));
      }
      say("Connected to " + company.name + " (" + company.role + ").");
      window.dispatchEvent(new CustomEvent("whim:company-selected", { detail: { company } }));
    }
    async function refresh() {
      const { data } = await supabase.auth.getSession();
      const session = data.session;
      authForm.hidden = Boolean(session);
      account.hidden = !session;
      if (!session) {
        clearStaff();
        companies = [];
        companySelect.replaceChildren();
        say("Sign in to access your cloud companies.");
        return;
      }
      companies = await client.listCompanies();
      companySelect.replaceChildren();
      companies.forEach((company) => {
        const option = $("option", { value: company.id }, company.name + " — " + company.role);
        companySelect.appendChild(option);
      });
      const savedId = (() => { try { return localStorage.getItem(ACTIVE_KEY); } catch (_) { return ""; } })();
      if (companies.length) {
        companySelect.value = companies.some((c) => c.id === savedId) ? savedId : companies[0].id;
        await mountSelectedCompany();
      } else {
        clearStaff();
        say("No company membership yet. Create a company or accept an invitation.");
      }
    }

    authForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      signIn.disabled = signUp.disabled = true;
      try {
        await client.signIn({ email: email.value, password: password.value });
        password.value = "";
        await refresh();
      } catch (error) { say(error.message || "Cloud sign-in failed.", true); }
      finally { signIn.disabled = signUp.disabled = false; }
    });
    signUp.addEventListener("click", async () => {
      signUp.disabled = true;
      try {
        await client.signUp({
          email: email.value,
          password: password.value,
          fullName: "",
          redirectTo: window.location.href.split("#")[0]
        });
        say("Account registration submitted. Check your email to verify the address, then sign in.");
      } catch (error) { say(error.message || "Cloud account registration failed.", true); }
      finally { signUp.disabled = false; }
    });
    companyForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      createCompany.disabled = true;
      try {
        const name = companyName.value.trim() ||
          document.getElementById("companyNameInput")?.value.trim() || "";
        const created = await client.createCompany(name);
        companyName.value = "";
        say("Company created. Shared cloud inventory is ready for authorized members.");
        await refresh();
        companySelect.value = created.id;
        await mountSelectedCompany();
      } catch (error) { say(error.message || "Could not create company.", true); }
      finally { createCompany.disabled = false; }
    });
    companySelect.addEventListener("change", () => mountSelectedCompany().catch((e) => say(e.message, true)));
    refreshButton.addEventListener("click", () => refresh().catch((e) => say(e.message, true)));
    signOut.addEventListener("click", async () => {
      try { await client.signOut(); clearStaff(); await refresh(); }
      catch (error) { say(error.message || "Cloud sign-out failed.", true); }
    });

    // Invitation links carry the workspace and one-time token in the query.
    const params = new URLSearchParams(window.location.search);
    const inviteWorkspace = params.get("workspace_id");
    const inviteToken = params.get("invite_token");
    const { data: sessionData } = await supabase.auth.getSession();
    if (inviteWorkspace && inviteToken && sessionData.session) {
      try {
        await client.acceptInvitation({ workspaceId: inviteWorkspace, inviteToken });
        params.delete("workspace_id");
        params.delete("invite_token");
        const remainingQuery = params.toString();
        const clean = window.location.pathname + (remainingQuery ? "?" + remainingQuery : "") + window.location.hash;
        window.history.replaceState({}, "", clean);
        say("Invitation accepted. Your company membership is active.");
      } catch (error) { say(error.message || "Invitation could not be accepted.", true); }
    }
    await refresh();
    supabase.auth.onAuthStateChange(() => { refresh().catch((e) => say(e.message, true)); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => start().catch((e) => console.error("WHIM cloud access:", e)));
  else start().catch((e) => console.error("WHIM cloud access:", e));
})();
