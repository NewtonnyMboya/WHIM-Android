/* WHIM Company & Staff management panel.
 * Mount inside an existing authenticated WHIM screen:
 * window.mountWhimCompanyAdmin({ container, client, workspaceId, role, redirectTo })
 * client is the object returned by createWhimCompanyClient(supabase).
 */
(function (root) {
  "use strict";

  function mountWhimCompanyAdmin(options) {
    if (!options || !options.container || !options.client || !options.workspaceId) {
      throw new Error("container, client and workspaceId are required");
    }
    const { container, client, workspaceId } = options;
    const actorRole = options.role;
    const redirectTo = options.redirectTo;
    if (!["owner", "admin"].includes(actorRole)) {
      throw new Error("Only company owners and administrators can manage staff");
    }
    if (typeof redirectTo !== "string" || !/^https:\/\//i.test(redirectTo)) {
      throw new Error("A verified HTTPS invitation redirect URL is required");
    }

    const doc = container.ownerDocument || document;
    const rootNode = doc.createElement("section");
    rootNode.className = "whim-company-admin";
    rootNode.setAttribute("aria-label", "Company and staff management");
    const style = doc.createElement("style");
    style.textContent = `
      .whim-company-admin{font:inherit;color:inherit;width:100%}
      .whim-company-admin .wca-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid #8885}
      .whim-company-admin .wca-meta{flex:1;min-width:150px}
      .whim-company-admin .wca-muted{opacity:.72;font-size:.9em}
      .whim-company-admin input,.whim-company-admin select,.whim-company-admin button{font:inherit;padding:8px;border:1px solid #8888;border-radius:8px;background:transparent;color:inherit}
      .whim-company-admin button{cursor:pointer}
      .whim-company-admin button:disabled{opacity:.5;cursor:wait}
      .whim-company-admin .wca-status{min-height:1.5em;margin:8px 0}
      .whim-company-admin form{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
      .whim-company-admin input[type=email]{flex:1;min-width:180px}
    `;
    rootNode.appendChild(style);

    const heading = doc.createElement("h2");
    heading.textContent = "Company & Staff";
    rootNode.appendChild(heading);

    const status = doc.createElement("p");
    status.className = "wca-status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    rootNode.appendChild(status);

    const inviteForm = doc.createElement("form");
    const emailInput = doc.createElement("input");
    emailInput.type = "email";
    emailInput.required = true;
    emailInput.maxLength = 320;
    emailInput.placeholder = "Staff email address";
    emailInput.setAttribute("aria-label", "Staff email address");
    const roleSelect = doc.createElement("select");
    roleSelect.setAttribute("aria-label", "Invitation role");
    const staffOption = doc.createElement("option");
    staffOption.value = "staff";
    staffOption.textContent = "Staff";
    roleSelect.appendChild(staffOption);
    if (actorRole === "owner") {
      const adminOption = doc.createElement("option");
      adminOption.value = "admin";
      adminOption.textContent = "Administrator";
      roleSelect.appendChild(adminOption);
    }
    const inviteButton = doc.createElement("button");
    inviteButton.type = "submit";
    inviteButton.textContent = "Send invitation";
    inviteForm.append(emailInput, roleSelect, inviteButton);
    rootNode.appendChild(inviteForm);

    const list = doc.createElement("div");
    list.setAttribute("aria-label", "Company members");
    rootNode.appendChild(list);
    container.replaceChildren(rootNode);

    let disposed = false;
    let busy = false;

    function setStatus(message, isError) {
      status.textContent = message || "";
      status.setAttribute("data-error", isError ? "true" : "false");
    }

    function addAction(row, label, handler) {
      const button = doc.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", async () => {
        if (busy || disposed) return;
        busy = true;
        button.disabled = true;
        setStatus("Saving changes…");
        try {
          await handler();
          if (!disposed) {
            setStatus("Changes saved.");
            await refresh();
          }
        } catch (error) {
          setStatus(error && error.message ? error.message : "Action failed.", true);
        } finally {
          busy = false;
          if (!disposed) button.disabled = false;
        }
      });
      row.appendChild(button);
    }

    function renderMembers(members) {
      list.replaceChildren();
      if (!members.length) {
        const empty = doc.createElement("p");
        empty.textContent = "No company members found.";
        list.appendChild(empty);
        return;
      }
      members.forEach((member) => {
        const row = doc.createElement("div");
        row.className = "wca-row";
        const meta = doc.createElement("div");
        meta.className = "wca-meta";
        const email = doc.createElement("strong");
        email.textContent = member.email || "Email unavailable";
        const details = doc.createElement("div");
        details.className = "wca-muted";
        details.textContent = member.role + " · " + member.status;
        meta.append(email, details);
        row.appendChild(meta);

        if (member.role !== "owner" && member.user_id) {
          const canManage = actorRole === "owner" || member.role === "staff";
          if (canManage && member.status === "active") {
            const roleControl = doc.createElement("select");
            roleControl.setAttribute("aria-label", "Role for " + (member.email || "member"));
            const roles = actorRole === "owner" ? ["staff", "admin"] : ["staff"];
            roles.forEach((role) => {
              const option = doc.createElement("option");
              option.value = role;
              option.textContent = role === "admin" ? "Administrator" : "Staff";
              roleControl.appendChild(option);
            });
            roleControl.value = member.role === "admin" && actorRole === "owner" ? "admin" : "staff";
            roleControl.addEventListener("change", async () => {
              if (busy || disposed || roleControl.value === member.role) return;
              busy = true;
              roleControl.disabled = true;
              setStatus("Updating role…");
              try {
                await client.setStaffRole({ workspaceId, userId: member.user_id, role: roleControl.value });
                setStatus("Role updated.");
                await refresh();
              } catch (error) {
                setStatus(error && error.message ? error.message : "Could not update role.", true);
                await refresh();
              } finally {
                busy = false;
              }
            });
            row.appendChild(roleControl);
          }
          if (canManage && member.status !== "revoked") {
            addAction(row, "Revoke access", async () => {
              if (!root.confirm("Revoke this member's access to the company inventory?")) return;
              await client.revokeStaff({ workspaceId, userId: member.user_id });
            });
          }
        } else if (member.role === "owner") {
          const ownerNote = doc.createElement("span");
          ownerNote.className = "wca-muted";
          ownerNote.textContent = "Company owner";
          row.appendChild(ownerNote);
        }
        list.appendChild(row);
      });
    }

    async function refresh() {
      if (disposed) return [];
      try {
        const members = await client.listStaff(workspaceId);
        if (!disposed) renderMembers(members);
        return members;
      } catch (error) {
        setStatus(error && error.message ? error.message : "Could not load company staff.", true);
        throw error;
      }
    }

    inviteForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (busy || disposed) return;
      busy = true;
      inviteButton.disabled = true;
      setStatus("Sending invitation…");
      try {
        await client.inviteStaff({
          workspaceId,
          email: emailInput.value,
          role: roleSelect.value,
          redirectTo
        });
        emailInput.value = "";
        setStatus("Invitation sent. It expires after 7 days.");
        await refresh();
      } catch (error) {
        setStatus(error && error.message ? error.message : "Could not send invitation.", true);
      } finally {
        busy = false;
        if (!disposed) inviteButton.disabled = false;
      }
    });

    refresh().catch(() => {});
    return {
      refresh,
      dispose() {
        disposed = true;
        if (rootNode.parentNode === container) container.removeChild(rootNode);
      }
    };
  }

  root.mountWhimCompanyAdmin = mountWhimCompanyAdmin;
})(typeof window !== "undefined" ? window : globalThis);
