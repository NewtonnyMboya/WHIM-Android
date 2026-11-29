/* WHIM offline-first cloud sync adapter.
 * Keep local application storage as the source of immediate UI state.
 * Supply getAccessToken from the signed-in Supabase session.
 */
(function (root) {
  "use strict";

  const DB_NAME = "whim-cloud-sync";
  const STORE = "pending";
  const VERSION = 1;

  function openQueue() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE, { keyPath: "workspaceId" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("Could not open offline queue"));
    });
  }

  async function queueOperation(mode, workspaceId, value) {
    const db = await openQueue();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      let request;
      if (mode === "readwrite" && value === null) request = store.delete(workspaceId);
      else if (mode === "readwrite") request = store.put(value);
      else request = store.get(workspaceId);
      tx.oncomplete = () => { db.close(); resolve(request && request.result); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error("Offline queue operation failed")); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error("Offline queue operation aborted")); };
    });
  }

  function createWhimCloudSync(options) {
    if (!options || !options.projectUrl || !options.anonKey || !options.workspaceId || typeof options.getAccessToken !== "function") {
      throw new Error("projectUrl, workspaceId and getAccessToken are required");
    }

    const endpoint = options.projectUrl.replace(/\/$/, "") + "/functions/v1/whim-inventory-sync";
    const workspaceId = options.workspaceId;
    let revision = Number.isSafeInteger(options.initialRevision) ? options.initialRevision : 0;
    let flushing = false;
    let disposed = false;

    async function request(method, body) {
      const token = await options.getAccessToken();
      if (!token) throw new Error("Sign in to WHIM before synchronizing");
      const url = method === "GET"
        ? endpoint + "?workspace_id=" + encodeURIComponent(workspaceId)
        : endpoint;
      const response = await fetch(url, {
        method,
        headers: {
          "Authorization": "Bearer " + token,
          "apikey": options.anonKey || "",
          ...(body ? { "Content-Type": "application/json" } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        cache: "no-store"
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409 || result.conflict) {
        const error = new Error(result.error || "Inventory conflict");
        error.code = "WHIM_CONFLICT";
        error.latest = result.latest || null;
        error.currentRevision = result.current_revision;
        throw error;
      }
      if (!response.ok) throw new Error(result.error || "WHIM cloud request failed (" + response.status + ")");
      return result;
    }

    async function load() {
      const [remote, pending] = await Promise.all([
        request("GET"),
        queueOperation("readonly", workspaceId)
      ]);
      revision = Number(remote.revision || 0);

      // A queued snapshot is safe to flush only if the cloud revision has
      // not changed since that snapshot was queued. Never rebase it silently.
      let hasConflict = Boolean(pending && Number(pending.revision) !== revision);
      if (hasConflict && !pending.conflict) {
        const conflicted = { ...pending, conflict: true };
        await queueOperation("readwrite", workspaceId, conflicted);
        if (typeof options.onConflict === "function") {
          options.onConflict({
            localState: pending.state,
            cloudState: remote.state,
            currentRevision: revision,
            error: Object.assign(new Error("Cloud inventory changed while this device was offline"), {
              code: "WHIM_CONFLICT",
              latest: remote,
              currentRevision: revision
            })
          });
        }
      } else if (pending && pending.conflict) {
        hasConflict = true;
      }

      return {
        state: pending ? pending.state : remote.state,
        cloudState: remote.state,
        revision,
        pending: Boolean(pending),
        conflict: hasConflict,
        pendingSavedAt: pending ? pending.savedAt : null
      };
    }

    async function save(state) {
      if (!state || typeof state !== "object" || Array.isArray(state)) {
        throw new Error("Inventory state must be an object");
      }
      const item = { workspaceId, state, revision, savedAt: new Date().toISOString() };
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await queueOperation("readwrite", workspaceId, item);
        return { queued: true, revision };
      }
      try {
        const result = await request("PUT", {
          workspace_id: workspaceId,
          expected_revision: revision,
          state
        });
        revision = Number(result.revision);
        await queueOperation("readwrite", workspaceId, null);
        return { queued: false, revision };
      } catch (error) {
        if (error.code === "WHIM_CONFLICT") {
          await queueOperation("readwrite", workspaceId, { ...item, conflict: true });
          if (typeof options.onConflict === "function") options.onConflict({
            localState: state,
            cloudState: error.latest && error.latest.state,
            currentRevision: error.currentRevision || (error.latest && error.latest.revision),
            error
          });
        } else if ((typeof navigator !== "undefined" && !navigator.onLine) || error instanceof TypeError) {
          await queueOperation("readwrite", workspaceId, item);
          return { queued: true, revision };
        }
        throw error;
      }
    }

    async function flush() {
      if (flushing || disposed) return { skipped: true };
      flushing = true;
      try {
        const pending = await queueOperation("readonly", workspaceId);
        if (!pending) return { flushed: false, reason: "empty" };
        if (pending.conflict) return { flushed: false, reason: "conflict_requires_resolution" };
        try {
          const result = await request("PUT", {
            workspace_id: workspaceId,
            expected_revision: revision,
            state: pending.state
          });
          revision = Number(result.revision);
          await queueOperation("readwrite", workspaceId, null);
          return { flushed: true, revision };
        } catch (error) {
          if (error.code === "WHIM_CONFLICT") {
            await queueOperation("readwrite", workspaceId, { ...pending, conflict: true });
            if (typeof options.onConflict === "function") options.onConflict({
              localState: pending.state,
              cloudState: error.latest && error.latest.state,
              currentRevision: error.currentRevision || (error.latest && error.latest.revision),
              error
            });
            return { flushed: false, reason: "conflict" };
          }
          throw error;
        }
      } finally {
        flushing = false;
      }
    }

    async function resolveConflict(mergedState, cloudRevision) {
      if (!Number.isSafeInteger(cloudRevision) || cloudRevision < 0) {
        throw new Error("A valid latest cloud revision is required");
      }
      revision = cloudRevision;
      await queueOperation("readwrite", workspaceId, {
        workspaceId, state: mergedState, revision, savedAt: new Date().toISOString()
      });
      return flush();
    }

    const onOnline = () => { flush().catch((error) => {
      if (typeof options.onError === "function") options.onError(error);
    }); };
    if (typeof root.addEventListener === "function") root.addEventListener("online", onOnline);

    return {
      load,
      save,
      flush,
      resolveConflict,
      getRevision: () => revision,
      dispose: () => {
        disposed = true;
        if (typeof root.removeEventListener === "function") root.removeEventListener("online", onOnline);
      }
    };
  }

  root.createWhimCloudSync = createWhimCloudSync;
})(typeof window !== "undefined" ? window : globalThis);
