Version 1 of Development
========================

# WHIM cloud deployment scaffold

This package includes the original WHIM application and a Railway/Docker-compatible Node.js + PostgreSQL API scaffold.

## Important status

- The existing browser application is preserved and still stores its inventory, user accounts, and session in browser `localStorage`.
- The API in this folder can store/retrieve JSON inventory snapshots in PostgreSQL, protected by a server-side bearer token.
- **The existing WHIM interface has not yet been wired to this API.** Merely deploying this scaffold will not synchronize records between devices or make the browser-local login cloud authentication.
- Do not use a shared API token in a public browser app. Before production integration, add per-user authentication/authorization and tenant isolation, then wire WHIM's load/save workflow to the API.

## Deploy API on Railway

1. Create a Railway project and add a PostgreSQL database.
2. Deploy this folder as a separate service (or deploy the repository and set the service root directory to `cloud-server`).
3. Add environment variables to the API service:
   - `DATABASE_URL`: Railway PostgreSQL connection URL (use the reference variable from Railway if available).
   - `WHIM_API_TOKEN`: a long random secret generated privately. Do not share it with customers or put it in frontend JavaScript.
4. Deploy and verify `https://YOUR-API-DOMAIN/health` returns `{"status":"ok","service":"whim-cloud-api"}`.
5. Keep the existing app deployed separately as a static site or web service. HTTPS is required.

## API endpoints

- `GET /health` — health check.
- `GET /api/inventory/:tenantId` — fetch a saved inventory snapshot.
- `PUT /api/inventory/:tenantId` — save `{ "payload": { ... } }`.

Both inventory endpoints require `Authorization: Bearer <WHIM_API_TOKEN>`. This is intended for server-side integration/testing only; do not call these endpoints directly from a public browser with the shared token.

## Production work still required

- Implement user sign-in on the server (secure password hashing, sessions/cookies or short-lived tokens).
- Enforce tenant authorization server-side; never trust a tenant ID supplied by an unauthenticated client.
- Integrate cloud load/save with WHIM's `loadState()` and `saveState()` and handle offline/error/conflict states.
- Migrate browser-local accounts/inventory deliberately; provide export/backup and restore.
- Add backups, database access controls, rate limiting, audit logging, and restore tests.
- Test licensing, inventory operations, multi-user access, mobile behavior, and concurrent edits before live use.

## Current data safety

Keep the original ZIP as a backup. The WHIM owner unlock key is not included. Never publish `WHIM_Owner_Unlock_Key.json` or upload it to a public repository.


## WHIM cloud company and staff access panel

The cloud company access bootstrap is now loaded by both `index.html` and `app.html`. It uses the Supabase publishable key (never a service-role key) and the existing `web/whim-company.js` and `web/whim-company-admin.js` modules.

The panel is added inside the existing Company Identity section and supports cloud account sign-in/registration, company creation and selection, owner/admin staff management, and accepting invitation links after the invited account authenticates. The legacy local WHIM sign-in and local inventory save path remain unchanged.

Before production invitations can be used, add the deployed WHIM HTTPS origin/path to the Supabase Auth URL Configuration redirect allowlist and verify the email templates and SMTP delivery. The panel currently uses the app's current HTTPS origin and path for invitation redirects. The cloud inventory transfer controls are now integrated into both app entry points through `web/whim-inventory-handoff.js`. They provide explicit **Check cloud inventory**, **Upload this device's inventory**, and **Replace local inventory with cloud copy** actions. The local inventory bridge reads the existing in-memory WHIM state and writes a downloaded cloud snapshot through the app's existing normalization and local save path.

This is deliberately a manual first synchronization stage: no automatic upload/download occurs. Upload uses the cloud revision compare-and-swap check; revision mismatches are treated as conflicts and neither copy is silently overwritten. Download requires two confirmations and reloads the app after replacing the local snapshot. Users should export a local backup before choosing the download action. Full continuous background synchronization and automatic merge remain future work.

## WHIM offline-first cloud sync adapter

A browser-side adapter is available at `web/whim-cloud-sync.js`. It stores one pending inventory snapshot per workspace in IndexedDB, retries when the browser returns online, and pauses automatic writes on revision conflicts rather than silently overwriting another device's changes.

The adapter is an integration module; it is **not yet wired into the existing 2 MB `app.html` / `index.html` application bundle**. Keep the app's current local save path active until the integration and regression tests are complete.

When `load()` finds a queued offline snapshot whose saved revision differs from the current cloud revision, it returns `conflict: true`, marks the queued snapshot as conflicted, and calls `onConflict`. Do not call `flush()` to force that snapshot through. Present a merge/reload decision, then use `resolveConflict(mergedState, currentRevision)` only after the user-approved merge.

Example integration after the user has signed in with Supabase:

```js
const sync = window.createWhimCloudSync({
  projectUrl: "https://YOUR_PROJECT.supabase.co",
  anonKey: "YOUR_SUPABASE_ANON_KEY",
  workspaceId: activeWorkspaceId,
  getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token,
  onConflict: ({ localState, cloudState, currentRevision }) => {
    // Present a merge/reload decision to the user; do not overwrite silently.
  }
});

const loaded = await sync.load();
// Use loaded.state for display; loaded.pending indicates unsent local changes.
await sync.save(currentInventoryState);
// Call sync.dispose() when leaving the workspace.
```

Never put a Supabase service-role key in browser code. Only the public anon key belongs in the client; the edge function validates the signed-in user's membership.


## WHIM company and staff client module

The browser-facing company/account helper is available at `web/whim-company.js`. It accepts an initialized Supabase JS v2 client and exposes:
- email sign-up, sign-in, and sign-out;
- company creation and listing;
- authorized staff directory, invitations, invitation acceptance, and access revocation.

Example (load Supabase JS v2 and this module in the browser):

```js
const supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const companies = window.createWhimCompanyClient(supabase);

// After the user signs in:
const company = await companies.createCompany("Example Company");
const allCompanies = await companies.listCompanies();

// Owner/admin workflows:
const staff = await companies.listStaff(company.id);
await companies.inviteStaff({
  workspaceId: company.id,
  email: "staff@example.com",
  role: "staff",
  redirectTo: "https://YOUR-APP-DOMAIN/invite"
});
```

The company name is stored as the workspace/company record; staff accounts join that company workspace and share its inventory. A staff user may belong to more than one company. The browser must use only the Supabase publishable/anon key; never expose the service-role key.

**Application integration status:** the active `index.html` now includes Supabase company registration/sign-in, invitation acceptance from the secure `workspace_id` + `invite_token` URL, a company selector for users belonging to multiple companies, dynamic company identity, and an owner/admin Company & Staff dialog for listing members, sending invitations, and revoking access. The separate `web/whim-company.js` helper remains available for future app surfaces. The Android build workflow now copies the repository's current `index.html` into the extracted Android WebView assets before packaging; the desktop workflow already packages the root `index.html`. The alternate `app.html` file is retained as an untouched backup. Invite URLs must use an HTTPS redirect configured in Supabase Auth's allowed redirect URLs. Real invitation email delivery and multi-device staff acceptance still require end-to-end testing with real accounts.

## WHIM staff role management

The company client now exposes `setStaffRole({ workspaceId, userId, role })` for assigning `staff` or `admin` roles. The Edge Function enforces the authorization rules server-side: only the owner can grant administrator access or change an administrator's role; administrators can only change eligible members to staff; the owner and the caller's own role cannot be changed through this action. The membership table's RLS continues to block direct browser-side updates.

This helper is available to the application integration, but a visible role-change control in the Company & Staff dialog and live role-change tests with owner/admin/staff accounts remain to be completed.

## WHIM Company & Staff management panel

A standalone browser panel is available at `web/whim-company-admin.js`. Load it after `web/whim-company.js`, initialize the company client with the signed-in Supabase JS v2 client, and mount it into the authenticated Company & Staff screen:

```js
const companyClient = window.createWhimCompanyClient(supabase);
const panel = window.mountWhimCompanyAdmin({
  container: document.getElementById("company-staff-panel"),
  client: companyClient,
  workspaceId: activeCompany.id,
  role: activeCompany.role,
  redirectTo: "https://YOUR-APP-DOMAIN/invite"
});

// Refresh after returning to the panel; dispose when the screen closes.
await panel.refresh();
// panel.dispose();
```

The panel lists members, sends staff invitations, permits owner-only administrator invitations, exposes role changes according to the caller's role, and supports revoking non-owner access. All privileged operations are still validated by the `whim-workspace-members` Edge Function. This is a reusable UI module; it is **not yet confirmed mounted in the production WHIM screen**. Test with separate owner, administrator, and staff accounts before enabling it for all users.

## Workspace access protection

The `whim-workspace-members` Edge Function now rejects attempts by an owner or administrator to revoke their own membership. The owner remains non-revocable, and administrators still cannot revoke other administrators. This protection is enforced server-side (Edge Function version 9), not only by the browser UI.
