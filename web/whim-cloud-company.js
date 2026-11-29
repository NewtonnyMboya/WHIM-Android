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
    const forgotPassword = $("button", { type: "button", className: "btn secondary" }, "Forgot password?");
    authForm.append(email, password, signIn, signUp, forgotPassword);

    const recoveryPanel = $("section", { className: "whim-password-recovery", "aria-label": "Change WHIM password" });
    recoveryPanel.style.cssText = "margin:14px 0;padding:14px;border:1px solid var(--line,#dfe5ee);border-radius:10px";
    const recoveryHeading = $("h3", {}, "Choose a new WHIM password");
    const recoveryHelp = $("p", { className: "muted" }, "Enter a new password of at least 10 characters, then confirm it.");
    const recoveryForm = $("form", { autocomplete: "new-password" });
    recoveryForm.style.cssText = "display:flex;flex-direction:column;gap:8px";
    const newPassword = $("input", { type: "password", required: "required", minlength: "10", maxlength: "128", placeholder: "New password (10+ characters)", autocomplete: "new-password", "aria-label": "New password" });
    const confirmPassword = $("input", { type: "password", required: "required", minlength: "10", maxlength: "128", placeholder: "Confirm new password", autocomplete: "new-password", "aria-label": "Confirm new password" });
    const savePassword = $("button", { type: "submit", className: "btn" }, "Save new password");
    const cancelRecovery = $("button", { type: "button", className: "btn secondary" }, "Back to sign in");
    recoveryForm.append(newPassword, confirmPassword, savePassword, cancelRecovery);
    recoveryPanel.append(recoveryHeading, recoveryHelp, recoveryForm);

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
    const uploadPanel = $("section", { className: "whim-secure-upload", "aria-label": "Secure file uploads" });
    uploadPanel.style.cssText = "margin-top:18px;padding:14px;border:1px solid var(--line,#dfe5ee);border-radius:10px";
    const uploadHeading = $("h3", {}, "WHIM Secure Upload");
    const uploadHelp = $("p", { className: "muted" },
      "Private uploads for your signed-in WHIM account. Accepted: images, PDF, DOCX, XLSX, CSV, TXT and ZIP. Maximum 20 MB per file.");
    const uploadForm = $("form", { enctype: "multipart/form-data" });
    uploadForm.style.cssText = "display:flex;flex-direction:column;gap:10px";
    const fileInput = $("input", {
      type: "file",
      multiple: "multiple",
      accept: "image/jpeg,image/png,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain,text/csv,application/zip"
    });
    fileInput.setAttribute("aria-label", "Choose files to upload");
    const uploadButton = $("button", { type: "submit", className: "btn" }, "Upload selected files securely");
    const uploadStatus = $("p", { role: "status", "aria-live": "polite" });
    const uploadList = $("ul", { "aria-label": "Uploaded files" });
    uploadForm.append(fileInput, uploadButton, uploadStatus, uploadList);
    uploadPanel.append(uploadHeading, uploadHelp, uploadForm);
    account.append(companyForm, companySelect, refreshButton, signOut, staffHost, uploadPanel);
    section.append(heading, intro, status, authForm, recoveryPanel, account);
    recoveryPanel.hidden = true;
    host.appendChild(section);

    const supabase = window.supabase.createClient(PROJECT_URL, PUBLISHABLE_KEY);
    const client = window.createWhimCompanyClient(supabase);
    window.whimCloudCompanyContext = {
      getSupabase: () => supabase,
      getActiveCompany: () => selectedCompany()
    };
    let staffPanel = null;
    let companies = [];
    let isPasswordRecovery = false;

    function showPasswordRecovery() {
      isPasswordRecovery = true;
      authForm.hidden = true;
      account.hidden = true;
      recoveryPanel.hidden = false;
      say("Recovery link verified. Set your new password below.");
      newPassword.focus();
    }

    function leavePasswordRecovery() {
      isPasswordRecovery = false;
      recoveryPanel.hidden = true;
      newPassword.value = "";
      confirmPassword.value = "";
      const cleanUrl = window.location.pathname + window.location.search.replace(/([?&])whim-recovery=1(&|$)/, (match, before, after) => before === "?" && after ? "?" : (after ? "&" : "")) + window.location.hash;
      window.history.replaceState({}, "", cleanUrl);
    }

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
      authForm.hidden = Boolean(session) || isPasswordRecovery;
      account.hidden = !session || isPasswordRecovery;
      uploadPanel.hidden = !session || isPasswordRecovery;
      recoveryPanel.hidden = !isPasswordRecovery;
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
    forgotPassword.addEventListener("click", async () => {
      const address = email.value.trim();
      if (!address) { say("Enter your account email first, then choose Forgot password.", true); email.focus(); return; }
      forgotPassword.disabled = true;
      try {
        // The Android WebView is bundled from file:// assets. Route reset links
        // through the app's verified deep-link handler; browsers use this page.
        const isAndroidApp = window.location.protocol === "file:" || Boolean(window.WHIMAndroid);
        const redirectTo = isAndroidApp
          ? "com.infinitycyber.whim://auth/callback?whim-recovery=1"
          : ( /^https?:$/.test(window.location.protocol)
              ? window.location.origin + window.location.pathname + "?whim-recovery=1"
              : null );
        if (!redirectTo) throw new Error("Open the hosted WHIM sign-in page to request a password reset.");
        const { error } = await supabase.auth.resetPasswordForEmail(address, { redirectTo });
        if (error) throw error;
        say("If this email belongs to a WHIM account, a password reset link has been sent. Open it on this device and choose your new password here.");
      } catch (error) { say(error.message || "Could not request a password reset.", true); }
      finally { forgotPassword.disabled = false; }
    });

    recoveryForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (newPassword.value.length < 10) { say("Use at least 10 characters for the new password.", true); return; }
      if (newPassword.value !== confirmPassword.value) { say("The two passwords do not match.", true); confirmPassword.focus(); return; }
      savePassword.disabled = true;
      try {
        const { error } = await supabase.auth.updateUser({ password: newPassword.value });
        if (error) throw error;
        leavePasswordRecovery();
        password.value = "";
        say("Your WHIM password has been changed successfully. You can now sign in with the new password.");
        await supabase.auth.signOut();
        await refresh();
      } catch (error) { say(error.message || "Password update failed. Request a fresh reset link and try again.", true); }
      finally { savePassword.disabled = false; }
    });
    cancelRecovery.addEventListener("click", async () => {
      leavePasswordRecovery();
      await supabase.auth.signOut();
      await refresh();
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
    uploadForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const files = Array.from(fileInput.files || []);
      if (!files.length) {
        uploadStatus.textContent = "Choose at least one file first.";
        return;
      }
      const allowed = new Set([
        "image/jpeg", "image/png", "image/webp", "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "text/plain", "text/csv", "application/zip"
      ]);
      const maxBytes = 20 * 1024 * 1024;
      const invalid = files.find((file) => !allowed.has(file.type) || file.size > maxBytes || file.size === 0);
      if (invalid) {
        uploadStatus.textContent = invalid.size > maxBytes
          ? invalid.name + " exceeds the 20 MB per-file limit."
          : "Unsupported or empty file: " + invalid.name;
        return;
      }
      uploadButton.disabled = true;
      fileInput.disabled = true;
      uploadStatus.textContent = "Securing upload area…";
      try {
        const { data: userData, error: userError } = await supabase.auth.getUser();
        if (userError || !userData.user) throw userError || new Error("Sign in again to upload files.");
        const setup = await supabase.functions.invoke("whim-secure-upload-setup");
        if (setup.error) throw setup.error;
        if (!setup.data || !setup.data.success) throw new Error(setup.data?.error || "Secure upload storage is not ready.");
        const bucket = supabase.storage.from("whim-secure-uploads");
        for (const file of files) {
          const extension = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10) || "bin";
          const randomPart = window.crypto && window.crypto.randomUUID ? window.crypto.randomUUID() : (Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
          const path = userData.user.id + "/" + randomPart + "." + extension;
          uploadStatus.textContent = "Uploading " + file.name + "…";
          const { error } = await bucket.upload(path, file, {
            cacheControl: "0",
            contentType: file.type,
            upsert: false
          });
          if (error) throw error;
          uploadList.appendChild($("li", {}, file.name + " — uploaded privately"));
        }
        uploadStatus.textContent = files.length + " file(s) uploaded to your private WHIM storage.";
        fileInput.value = "";
      } catch (error) {
        uploadStatus.textContent = error.message || "Upload failed. Please try again.";
        uploadStatus.style.color = "var(--red,#dc2626)";
      } finally {
        uploadButton.disabled = false;
        fileInput.disabled = false;
      }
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
    supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        showPasswordRecovery();
        return;
      }
      Promise.resolve().then(() => refresh()).catch((e) => say(e.message, true));
    });
    await refresh();
    if (new URLSearchParams(window.location.search).get("whim-recovery") === "1") {
      const { data: recoverySession } = await supabase.auth.getSession();
      if (recoverySession.session) showPasswordRecovery();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => start().catch((e) => console.error("WHIM cloud access:", e)));
  else start().catch((e) => console.error("WHIM cloud access:", e));
})();
