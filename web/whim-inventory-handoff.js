/* WHIM shared inventory handoff controls.
 * Explicit user action only: no automatic overwrite or silent migration.
 */
(function () {
  "use strict";
  const hostId = "companyIdentityPanel";
  let adapter = null;
  let activeId = null;
  let currentRevision = null;
  let statusNode = null;
  let uploadButton = null;
  let downloadButton = null;
  let refreshButton = null;

  function message(text, error) {
    if (!statusNode) return;
    statusNode.textContent = text;
    statusNode.style.color = error ? "var(--red,#dc2626)" : "";
  }
  function dispose() {
    if (adapter) adapter.dispose();
    adapter = null;
    activeId = null;
    currentRevision = null;
  }
  async function connect(company) {
    dispose();
    const ctx = window.whimCloudCompanyContext;
    if (!ctx || !company || !window.createWhimCloudSync) return;
    const supabase = ctx.getSupabase();
    adapter = window.createWhimCloudSync({
      projectUrl: "https://fxxsieljjuoshtjkhsyl.supabase.co",
      anonKey: "sb_publishable_I_u0NCb6P-wCnYRPPMYqHw_HrisdLqp",
      workspaceId: company.id,
      getAccessToken: async () => {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        return data.session?.access_token || null;
      },
      onConflict: ({ currentRevision: rev }) => {
        currentRevision = Number(rev);
        message("Cloud conflict detected. Neither copy was overwritten. Refresh the cloud status, then choose which copy to keep or merge.", true);
      },
      onError: (error) => message(error.message || "Cloud synchronization failed.", true)
    });
    activeId = company.id;
    uploadButton.disabled = downloadButton.disabled = refreshButton.disabled = false;
    await refreshCloudStatus();
  }
  async function refreshCloudStatus() {
    if (!adapter) return;
    refreshButton.disabled = true;
    try {
      const result = await adapter.load();
      currentRevision = result.revision;
      if (result.conflict) {
        message("Conflict: this device has pending offline changes and the cloud has a newer revision. No data was overwritten.", true);
        uploadButton.disabled = downloadButton.disabled = true;
      } else {
        message("Cloud inventory available. Revision " + result.revision +
          (result.pending ? "; this device has a pending offline snapshot." : "") +
          ". Choose an explicit transfer action below.");
        uploadButton.disabled = downloadButton.disabled = false;
      }
    } catch (error) {
      message("Could not read cloud inventory: " + (error.message || error) +
        ". Your local inventory has not been changed.", true);
      uploadButton.disabled = downloadButton.disabled = true;
    } finally { refreshButton.disabled = false; }
  }
  function mount() {
    const host = document.getElementById(hostId);
    if (!host || host.querySelector(".whim-cloud-inventory-handoff")) return;
    const section = document.createElement("section");
    section.className = "whim-cloud-inventory-handoff";
    section.style.cssText = "margin-top:18px;padding:14px;border:1px solid var(--line,#dfe5ee);border-radius:10px";
    const heading = document.createElement("h3");
    heading.textContent = "Shared Inventory Transfer";
    const note = document.createElement("p");
    note.className = "muted";
    note.textContent = "Transfer is manual at this stage. The app will not automatically replace local or cloud inventory.";
    statusNode = document.createElement("p");
    statusNode.setAttribute("role", "status");
    statusNode.setAttribute("aria-live", "polite");
    refreshButton = document.createElement("button");
    refreshButton.type = "button"; refreshButton.className = "btn secondary";
    refreshButton.textContent = "Check cloud inventory";
    uploadButton = document.createElement("button");
    uploadButton.type = "button"; uploadButton.className = "btn";
    uploadButton.textContent = "Upload this device's inventory";
    downloadButton = document.createElement("button");
    downloadButton.type = "button"; downloadButton.className = "btn secondary";
    downloadButton.textContent = "Replace local inventory with cloud copy";
    [uploadButton, downloadButton].forEach((b) => b.disabled = true);
    refreshButton.addEventListener("click", refreshCloudStatus);
    uploadButton.addEventListener("click", async () => {
      if (!adapter || !activeId || !window.whimGetLocalInventoryState) return;
      const local = window.whimGetLocalInventoryState();
      const materials = Array.isArray(local.materials) ? local.materials.length : 0;
      const transactions = Array.isArray(local.transactions) ? local.transactions.length : 0;
      const confirmText = "Upload " + materials + " materials and " + transactions +
        " transactions from this device to the shared company inventory? This replaces the cloud snapshot at its current revision.";
      if (!window.confirm(confirmText)) return;
      uploadButton.disabled = true;
      try {
        const latest = await adapter.load();
        if (latest.conflict || latest.revision !== currentRevision) {
          message("Cloud revision changed or a conflict exists. Upload cancelled; check cloud inventory again.", true);
          return;
        }
        const saved = await adapter.save(local);
        if (saved.queued) message("Device is offline. Upload is safely queued and will require revision validation when reconnected.");
        else {
          currentRevision = saved.revision;
          message("Local inventory uploaded successfully to the shared company inventory. Cloud revision " + saved.revision + ".");
        }
      } catch (error) { message(error.message || "Upload failed. Local data remains unchanged.", true); }
      finally { uploadButton.disabled = false; }
    });
    downloadButton.addEventListener("click", async () => {
      if (!adapter || !activeId || !window.whimReplaceLocalInventoryState) return;
      if (!window.confirm("Replace this device's current local inventory with the latest shared cloud inventory? Export a local backup first. This action reloads WHIM.")) return;
      downloadButton.disabled = true;
      try {
        const latest = await adapter.load();
        if (latest.conflict) {
          message("A pending offline conflict exists. Download cancelled to protect both copies.", true);
          return;
        }
        if (!window.confirm("Confirm replacement using cloud revision " + latest.revision +
          " (" + (latest.cloudState.materials || []).length + " materials, " +
          (latest.cloudState.transactions || []).length + " transactions).")) return;
        window.whimReplaceLocalInventoryState(latest.cloudState);
      } catch (error) { message(error.message || "Download failed. Local data remains unchanged.", true); }
      finally { downloadButton.disabled = false; }
    });
    section.append(heading, note, statusNode, refreshButton, uploadButton, downloadButton);
    host.appendChild(section);
  }
  function onCompany(event) {
    mount();
    const company = event.detail && event.detail.company;
    if (company) connect(company).catch((error) => message(error.message || "Could not connect shared inventory.", true));
    else { dispose(); message("Select a company to view its shared inventory."); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
  window.addEventListener("whim:company-selected", onCompany);
  window.addEventListener("beforeunload", dispose);
})();
