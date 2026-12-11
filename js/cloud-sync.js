class CloudSync {

  constructor(store, onUpdate) {
    this.store = store;
    this.onUpdate = onUpdate;
    this.saveTimeout = null;
    this.autoSyncEnabled = true;
    this._lastKnownETag = null;
    this._lastSyncTime = null;
    this._heartbeatInterval = null;
    // Monotonic token used to detect when an in-flight async startHeartbeat()
    // has been superseded by a later start/stop (prevents leaked intervals and
    // polling reviving after a lock).
    this._heartbeatGen = 0;
    // Guards against overlapping heartbeat ticks when a check outlives the interval.
    this._heartbeatChecking = false;
    this._updateAvailable = false;
    this._lastSaveTime = null;
    this._isSyncing = false;
    this._suppressAutoSyncSchedule = false;
    // True while a debounced cloud save is queued but has not yet run. Lets the
    // lifecycle handlers (background/resume/startup) tell whether there is local
    // work still waiting to reach the cloud.
    this._pendingCloudSave = false;
    this._pendingSaveAfterSync = false;
    // One-shot latch set by saveToCloud(..., replaceRemote=true): the next save
    // attempt skips the fetch-and-merge step and pushes local data as the
    // authoritative copy (import restore). Latched on the instance so a replace
    // push queued behind an in-flight sync keeps its semantics.
    this._replaceRemoteOnce = false;
    // Set while the runtime-built credentials dialog is open, so an external
    // teardown can settle the promise a sync is awaiting (see
    // promptForCredentials / cancelCredentialsPrompt).
    this._cancelCredentialsPrompt = null;

    if (typeof this.store.registerSaveCallback === 'function') {
      this.store.registerSaveCallback((isDataModified) => {
        if (
          this.autoSyncEnabled &&
          isDataModified &&
          !this._suppressAutoSyncSchedule
        ) {
          this.scheduleCloudSave();
        }
      });
    }
    try {
      const savedSetting = localStorage.getItem('auto_sync_enabled');
      if (savedSetting !== null) {
        this.autoSyncEnabled = savedSetting === 'true';
      }
      this._lastKnownETag = localStorage.getItem('gist_etag');
      const syncTime = localStorage.getItem('local_last_sync');
      this._lastSyncTime = syncTime ? new Date(syncTime) : null;
    } catch (e) {
      console.warn('Could not load auto-sync setting', e);
    }
  }

  _storeETag(etag) {
    this._lastKnownETag = etag;
    if (etag) {
      try {
        localStorage.setItem('gist_etag', etag);
      } catch (e) {
        console.warn('Could not save ETag', e);
      }
    }
  }

  _storeSyncTime() {
    this._lastSyncTime = new Date();
    try {
      localStorage.setItem('local_last_sync', this._lastSyncTime.toISOString());
    } catch (e) {
      console.warn('Could not save sync time', e);
    }
  }

  async _refreshStoredETag(token, gistId, fallbackETag = null) {
    try {
      const { etag } = await this._fetchGist(token, gistId, null);
      this._storeETag(etag || fallbackETag);
    } catch (error) {
      this._storeETag(fallbackETag);
    }
  }

  _importWithoutSchedulingCloudSave(data) {
    this._suppressAutoSyncSchedule = true;
    try {
      return this.store.importData(data);
    } finally {
      this._suppressAutoSyncSchedule = false;
      this.cancelPendingCloudSave();
    }
  }

  // Clear sync metadata (used when credentials are cleared)
  _clearSyncMetadata() {
    this._lastKnownETag = null;
    this._lastSyncTime = null;
    try {
      localStorage.removeItem('gist_etag');
      localStorage.removeItem('local_last_sync');
    } catch (e) {
      console.warn('Could not clear sync metadata', e);
    }
  }


  _SALT_LENGTH = 16;
  _IV_LENGTH = 12;
  _PBKDF2_ITERATIONS = 100000;

  // Generate a device-specific key for token encryption
  async _getDeviceKey() {
    let deviceId = localStorage.getItem('_device_id');
    if (!deviceId) {
      deviceId = crypto.randomUUID ? crypto.randomUUID() :
        'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
          const r = Math.random() * 16 | 0;
          return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
      localStorage.setItem('_device_id', deviceId);
    }
    return deviceId;
  }

  // AES-GCM encryption for tokens
  async encryptValueAsync(value) {
    const deviceKey = await this._getDeviceKey();
    const encoder = new TextEncoder();

    const salt = crypto.getRandomValues(new Uint8Array(this._SALT_LENGTH));
    const iv = crypto.getRandomValues(new Uint8Array(this._IV_LENGTH));

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(deviceKey),
      'PBKDF2',
      false,
      ['deriveKey']
    );

    const key = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: salt,
        iterations: this._PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );

    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      key,
      encoder.encode(value)
    );

    // Combine: "aes:" + base64(salt + iv + ciphertext)
    const combined = new Uint8Array(salt.length + iv.length + encrypted.byteLength);
    combined.set(salt, 0);
    combined.set(iv, salt.length);
    combined.set(new Uint8Array(encrypted), salt.length + iv.length);

    return "aes:" + btoa(String.fromCharCode(...combined));
  }

  // AES-GCM decryption for tokens
  async decryptValueAsync(encryptedValue) {
    // Only the "aes:" format is supported (legacy tokens were re-encrypted
    // on first sync long ago); anything else means re-entering credentials.
    if (!encryptedValue.startsWith("aes:")) {
      return null;
    }

    try {
      const deviceKey = await this._getDeviceKey();
      const combined = Uint8Array.from(atob(encryptedValue.slice(4)), c => c.charCodeAt(0));

      const salt = combined.slice(0, this._SALT_LENGTH);
      const iv = combined.slice(this._SALT_LENGTH, this._SALT_LENGTH + this._IV_LENGTH);
      const ciphertext = combined.slice(this._SALT_LENGTH + this._IV_LENGTH);

      const encoder = new TextEncoder();
      const keyMaterial = await crypto.subtle.importKey(
        'raw',
        encoder.encode(deviceKey),
        'PBKDF2',
        false,
        ['deriveKey']
      );

      const key = await crypto.subtle.deriveKey(
        {
          name: 'PBKDF2',
          salt: salt,
          iterations: this._PBKDF2_ITERATIONS,
          hash: 'SHA-256'
        },
        keyMaterial,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
      );

      const decrypted = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: iv },
        key,
        ciphertext
      );

      return new TextDecoder().decode(decrypted);
    } catch (error) {
      console.error("Token decryption error:", error);
      return null;
    }
  }

  async getCloudCredentialsAsync() {
    const encryptedToken = localStorage.getItem("github_token_encrypted");
    let token = null;
    if (encryptedToken) {
      token = await this.decryptValueAsync(encryptedToken);
    }
    const gistId = localStorage.getItem("gist_id");
    return { token, gistId };
  }

  async setCloudCredentialsAsync(token, gistId) {
    if (token) {
      const encryptedToken = await this.encryptValueAsync(token);
      localStorage.setItem("github_token_encrypted", encryptedToken);
    }
    if (gistId) {
      localStorage.setItem("gist_id", gistId);
    }
  }


  // Settle a credentials dialog that is being torn down from outside (an
  // inactivity lock, an import). No-op when none is open. See
  // promptForCredentials for why leaving it pending wedges sync.
  cancelCredentialsPrompt() {
    if (this._cancelCredentialsPrompt) {
      this._cancelCredentialsPrompt();
    }
  }


  clearCloudCredentials() {
    localStorage.removeItem("github_token_encrypted");
    localStorage.removeItem("github_token");
    localStorage.removeItem("gist_id");
    this._clearSyncMetadata();
  }


  async promptForCredentials() {
    const credentials = await this.getCloudCredentialsAsync();
    if (credentials.token && credentials.gistId) {
      return credentials;
    }
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.style.display = "block";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-labelledby", "cloud-sync-title");
    modal.setAttribute("aria-modal", "true");
    const modalContent = document.createElement("div");
    modalContent.className = "modal-content";
    modalContent.style.maxWidth = "400px";
    modal.appendChild(modalContent);

    const closeBtn = document.createElement("span");
    closeBtn.className = "close";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.textContent = "×";
    modalContent.appendChild(closeBtn);

    const title = document.createElement("h3");
    title.id = "cloud-sync-title";
    title.textContent = "Cloud Sync Setup";
    modalContent.appendChild(title);

    const introText = document.createElement("p");
    introText.textContent = "Please enter your GitHub credentials:";
    modalContent.appendChild(introText);
    const tokenDiv = document.createElement("div");
    tokenDiv.style.margin = "15px 0";

    const tokenLabel = document.createElement("label");
    tokenLabel.setAttribute("for", "github-token");
    tokenLabel.textContent = "GitHub Token:";
    tokenDiv.appendChild(tokenLabel);

    tokenDiv.appendChild(document.createElement("br"));

    const tokenInput = document.createElement("input");
    tokenInput.id = "github-token";
    tokenInput.type = "password";
    tokenInput.style.width = "100%";
    tokenInput.style.padding = "8px";
    tokenInput.style.margin = "5px 0";
    tokenInput.placeholder = "ghp_...";
    tokenDiv.appendChild(tokenInput);

    const tokenHelp = document.createElement("div");
    tokenHelp.style.fontSize = "12px";
    tokenHelp.style.color = "#666";
    tokenHelp.innerHTML = "Token needs <strong>gist</strong> scope permissions";
    tokenDiv.appendChild(tokenHelp);

    modalContent.appendChild(tokenDiv);
    const gistDiv = document.createElement("div");
    gistDiv.style.margin = "15px 0";

    const gistLabel = document.createElement("label");
    gistLabel.setAttribute("for", "gist-id");
    gistLabel.textContent = "Gist ID:";
    gistDiv.appendChild(gistLabel);

    gistDiv.appendChild(document.createElement("br"));

    const gistInput = document.createElement("input");
    gistInput.id = "gist-id";
    gistInput.type = "text";
    gistInput.style.width = "100%";
    gistInput.style.padding = "8px";
    gistInput.style.margin = "5px 0";
    gistInput.placeholder = "Enter Gist ID or leave empty to create new";
    gistDiv.appendChild(gistInput);

    const gistHelp = document.createElement("div");
    gistHelp.style.fontSize = "12px";
    gistHelp.style.color = "#666";
    gistHelp.innerHTML = "Leave empty to create a new Gist (first time setup)";
    gistDiv.appendChild(gistHelp);

    modalContent.appendChild(gistDiv);
    const autoSyncDiv = document.createElement("div");
    autoSyncDiv.style.margin = "15px 0";

    const autoSyncCheck = document.createElement("input");
    autoSyncCheck.type = "checkbox";
    autoSyncCheck.id = "auto-sync-check";
    autoSyncCheck.checked = this.autoSyncEnabled;

    const autoSyncLabel = document.createElement("label");
    autoSyncLabel.setAttribute("for", "auto-sync-check");
    autoSyncLabel.textContent = "Enable automatic cloud sync";
    autoSyncLabel.style.marginLeft = "8px";

    autoSyncDiv.appendChild(autoSyncCheck);
    autoSyncDiv.appendChild(autoSyncLabel);

    const autoSyncHelp = document.createElement("div");
    autoSyncHelp.style.fontSize = "12px";
    autoSyncHelp.style.color = "#666";
    autoSyncHelp.style.marginLeft = "24px";
    autoSyncHelp.textContent = "Automatically save changes to the cloud after 10 seconds of inactivity";
    autoSyncDiv.appendChild(autoSyncHelp);

    modalContent.appendChild(autoSyncDiv);
    const saveBtn = document.createElement("button");
    saveBtn.id = "save-credentials";
    saveBtn.className = "primary-button";
    saveBtn.textContent = "Save Credentials";
    modalContent.appendChild(saveBtn);
    const noteText = document.createElement("p");
    noteText.style.fontSize = "12px";
    noteText.style.color = "#666";
    noteText.style.marginTop = "10px";
    noteText.textContent =
      "Note: Credentials are stored locally in your browser and can be cleared using the Reset option.";
    modalContent.appendChild(noteText);
    document.body.appendChild(modal);
    // Register with the modal stack so other Escape handlers defer to this
    // dialog while it is up (it is built here rather than declared in
    // index.html, so nothing else knows about it otherwise).
    ModalManager.openModal(modal);

    return new Promise((resolve, reject) => {
      let settled = false;
      const teardown = () => {
        if (settled) return false;
        settled = true;
        this._cancelCredentialsPrompt = null;
        ModalManager.closeModal(modal);
        modal.remove();
        return true;
      };

      // Torn down from outside — the inactivity lock hides every visible
      // .modal, and an import closes them all. This dialog is not one of the
      // declared modals, so a hidden-but-pending promise would keep the
      // awaiting saveToCloud/loadFromCloud from reaching its finally, leaving
      // _isSyncing stuck true for the session. Settle it the same way the
      // close button does.
      this._cancelCredentialsPrompt = () => {
        if (teardown()) {
          reject(new Error("Credentials entry cancelled"));
        }
      };

      closeBtn.onclick = () => {
        if (teardown()) {
          reject(new Error("Credentials entry cancelled"));
        }
      };

      saveBtn.onclick = async () => {
        const token = tokenInput.value.trim();
        const gistId = gistInput.value.trim();
        this.autoSyncEnabled = autoSyncCheck.checked;
        try {
          localStorage.setItem('auto_sync_enabled', this.autoSyncEnabled.toString());
        } catch (e) {
          console.warn('Could not save auto-sync setting', e);
        }

        if (!token) {
          await Utils.showModalAlert(
            "Please enter a GitHub token",
            "Missing Token"
          );
          return;
        }

        if (teardown()) {
          resolve({ token, gistId });
        }
      };
      setTimeout(() => {
        tokenInput.focus();
      }, 100);
    });
  }


  scheduleCloudSave() {
    if (!this.autoSyncEnabled) {
      return;
    }
    // Prevent scheduling new saves during an active sync, but remember the request
    if (this._isSyncing) {
      this._pendingSaveAfterSync = true;
      return;
    }

    clearTimeout(this.saveTimeout);
    this._pendingCloudSave = true;
    this.showPendingMessage();
    // Mark save time early so heartbeat checks during the delay won't false-positive
    this._lastSaveTime = Date.now();

    this.saveTimeout = setTimeout(async () => {
      const { token, gistId } = await this.getCloudCredentialsAsync();
      if (!token || !gistId) {
        // No credentials to push with: drop the pending flag so
        // hasPendingCloudSave() doesn't report unpushed work forever on an
        // un-credentialed device.
        this._pendingCloudSave = false;
        this.clearPendingMessage();
        return;
      }
      this.saveToCloud()
        .catch(err => console.error("Cloud save failed:", err))
        .finally(() => {
          this.clearPendingMessage();
        });
    }, 10000);
  }


  cancelPendingCloudSave() {
    clearTimeout(this.saveTimeout);
    this._pendingCloudSave = false;
    this.clearPendingMessage();
  }

  // Whether there is local USER work that has not yet been pushed to the
  // cloud: either a debounced save is still queued, a save was requested
  // mid-sync, or a user-grade save landed after the last successful sync.
  // Used by the background/resume/startup/unlock handlers to decide between
  // pushing and pulling.
  //
  // Deliberately narrower than _hasLocalChangesSinceSync: store.lastUpdated
  // is bumped exactly when saveData runs with isDataModified=true (every user
  // mutation), while maintenance writes (snowball materialization, minimum-
  // payment adjustments, orphan cleanup) save with false and stamp per-item
  // _lastModified only — counting those would push on every background/resume
  // with zero user edits. Machine changes are derived data and ride the next
  // real sync. loadFromCloud still uses the full per-item scan to decide
  // merge-vs-replace, where machine writes MUST count (a straight replace
  // would clobber local tombstones and materialized rows).
  hasPendingCloudSave() {
    if (this._pendingCloudSave || this._pendingSaveAfterSync) {
      return true;
    }
    if (!this._lastSyncTime) {
      // Never synced → nothing to protect; lifecycle handlers fall through to
      // a pull (same semantics _hasLocalChangesSinceSync had here).
      return false;
    }
    try {
      const lastUpdated = this.store.lastUpdated;
      if (!lastUpdated) {
        return false;
      }
      const lastUpdatedTime = new Date(lastUpdated).getTime();
      return (
        !isNaN(lastUpdatedTime) && lastUpdatedTime > this._lastSyncTime.getTime()
      );
    } catch (e) {
      return false;
    }
  }


  showPendingMessage() {
    const currentMonth = document.getElementById("currentMonth");
    let pendingSpan = document.getElementById("pendingMessage");

    if (!pendingSpan) {
      pendingSpan = document.createElement("span");
      pendingSpan.id = "pendingMessage";
      pendingSpan.style.marginLeft = "10px";
      pendingSpan.style.fontSize = "0.8em";
      pendingSpan.style.color = "#666";
      pendingSpan.style.cursor = "pointer";
      pendingSpan.setAttribute("role", "button");
      pendingSpan.setAttribute("tabindex", "0");
      // The indicator lives inside #currentMonth, which carries its own
      // "return to the current month" click handler while an off-month is
      // viewed — stop propagation so tapping the hourglass only saves.
      pendingSpan.addEventListener("click", (e) => {
        e.stopPropagation();
        this.saveNowFromPending();
      });
      pendingSpan.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          this.saveNowFromPending();
        }
      });
      if (currentMonth) {
        currentMonth.appendChild(pendingSpan);
      }
    }

    pendingSpan.textContent = "⌛";
    pendingSpan.title = "Cloud sync pending — tap to save now";
  }

  // Force an immediate cloud save when the user taps the pending hourglass,
  // cancelling the debounced timer so we don't fire a second redundant save.
  saveNowFromPending() {
    clearTimeout(this.saveTimeout);
    this.clearPendingMessage();
    this.saveToCloud().catch((err) =>
      console.error("Cloud save failed:", err)
    );
    if (window.app && window.app.calendarUI) {
      window.app.calendarUI.closeAppMenu();
    }
  }


  clearPendingMessage() {
    const pendingSpan = document.getElementById("pendingMessage");
    if (pendingSpan) {
      pendingSpan.remove();
    }
  }


  async createNewGist(token, data) {
    try {
      const response = await fetch("https://api.github.com/gists", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          description: "Cashflow App Data",
          public: false,
          files: {
            "cashflow_data.json": {
              content: JSON.stringify(data),
            },
          },
        }),
      });

      if (!response.ok) {
        if (response.status === 401) {
          throw new Error("Invalid GitHub token or missing gist permissions");
        }
        throw new Error(`Failed to create Gist: HTTP ${response.status}`);
      }

      const result = await response.json();
      return result.id;
    } catch (error) {
      console.error("Error creating new Gist:", error);
      throw error;
    }
  }

  // =============================================
  // MERGE FUNCTIONS FOR CONFLICT RESOLUTION
  // =============================================

  // Merge arrays of items by ID, keeping newer version on conflict
  _mergeById(localItems, remoteItems, deletedIds = []) {
    const merged = new Map();
    const deletedSet = new Set(deletedIds);

    // Add remote items first
    remoteItems.forEach(item => {
      if (item && item.id && !deletedSet.has(item.id)) {
        merged.set(item.id, item);
      }
    });

    // Add/update with local items (newer wins)
    localItems.forEach(item => {
      if (!item || !item.id) return;
      if (deletedSet.has(item.id)) return;

      const existing = merged.get(item.id);
      if (!existing) {
        merged.set(item.id, item);
      } else {
        const localTime = new Date(item._lastModified || 0).getTime();
        const remoteTime = new Date(existing._lastModified || 0).getTime();
        if (localTime >= remoteTime) {
          merged.set(item.id, item);
        }
      }
    });

    return Array.from(merged.values());
  }

  // Merge transactions (organized by date, each with arrays of transactions)
  _mergeTransactions(localTxns, remoteTxns, deletedIds = []) {
    const merged = {};
    const deletedSet = new Set(deletedIds);
    const allDates = new Set([
      ...Object.keys(localTxns || {}),
      ...Object.keys(remoteTxns || {})
    ]);

    allDates.forEach(date => {
      // A single day that isn't a list (truncated gist, hand edit) must not
      // take the whole merge down with it.
      const localList = Array.isArray(localTxns[date]) ? localTxns[date] : [];
      const remoteList = Array.isArray(remoteTxns[date]) ? remoteTxns[date] : [];
      const mergedList = this._mergeById(localList, remoteList, deletedIds);

      if (mergedList.length > 0) {
        merged[date] = mergedList;
      }
    });

    // A transaction id must live at exactly one date. Rolling allocations move
    // a transaction to a new date while keeping its id, so a not-yet-synced
    // peer can leave the same id under two dates after the per-date merge.
    // Keep the copy with the newest _lastModified (the most recent move) and
    // drop the stale duplicates. Items without ids are left untouched.
    const newestDateById = new Map();
    Object.keys(merged).forEach(date => {
      merged[date].forEach(t => {
        if (!t.id) return;
        const time = new Date(t._lastModified || 0).getTime();
        const prev = newestDateById.get(t.id);
        if (!prev || time > prev.time) {
          newestDateById.set(t.id, { date, time });
        }
      });
    });

    const deduped = {};
    Object.keys(merged).forEach(date => {
      const list = merged[date].filter(t => {
        if (!t.id) return true;
        const newest = newestDateById.get(t.id);
        return newest && newest.date === date;
      });
      if (list.length > 0) {
        deduped[date] = list;
      }
    });

    return deduped;
  }

  // Elect one row per recurring occurrence and per moved copy.
  //
  // A recurring occurrence is a pure expansion (no id) until something
  // promotes it to a persisted modified instance — the bank-status chip, a
  // reconcile stamp, settling, autoSettle — and the promotion MINTS a random
  // id. So when two devices promote the same occurrence between syncs, the
  // id-keyed merge keeps both rows and the bill is counted twice on every
  // device. "Settle" on a carried-forward occurrence has the same shape one
  // step removed: each device writes its own moved copy of that occurrence.
  //
  // Keys: `R|recurringId|occurrence` for promoted instances (the occurrence is
  // the scheduled date, `originalDate || date`, the same key the expansion
  // dedupes on) and `M|originalRecurringId|movedFrom` for moved copies. The
  // keeper is the newest `_lastModified`, ties to the smallest id — a pure
  // function of the rows, so both merge directions (and every device) elect
  // the same one. Allocation buckets are left to _reconcileAllocationRemainders,
  // whose step 1 collapses them with their draws in mind.
  //
  // Runs BEFORE the remainder re-derivation, so a losing row's allocation
  // draws drop out of the merged totals and its bucket is refunded. Mutates
  // `mergedTxns` (removing losers from its lists); returns the losers' ids for
  // the caller to tombstone, so the losing device's copy cannot come back.
  _collapseDuplicateOccurrences(mergedTxns) {
    const keyOf = (t, date) => {
      if (!t || typeof t !== "object" || !t.id) return null;
      if (t.allocated === true && t.type === "expense") return null;
      if (typeof t.recurringId === "string" && t.recurringId) {
        const occurrence =
          typeof t.originalDate === "string" && t.originalDate
            ? t.originalDate
            : date;
        return `R|${t.recurringId}|${occurrence}`;
      }
      if (
        typeof t.originalRecurringId === "string" &&
        t.originalRecurringId &&
        typeof t.movedFrom === "string" &&
        t.movedFrom
      ) {
        return `M|${t.originalRecurringId}|${t.movedFrom}`;
      }
      return null;
    };
    const timeOf = (t) => {
      const time = new Date(t._lastModified || 0).getTime();
      return Number.isFinite(time) ? time : 0;
    };
    // Negative when `a` should be kept over `b`. Explicit 0 on equal keys
    // (TEST 98): the same row compared with itself must not claim to win.
    const prefer = (a, b) => {
      const ta = timeOf(a);
      const tb = timeOf(b);
      if (ta !== tb) return tb - ta;
      const ia = String(a.id);
      const ib = String(b.id);
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    };

    const keeperByKey = new Map();
    Object.keys(mergedTxns).forEach((date) => {
      const list = mergedTxns[date];
      if (!Array.isArray(list)) return;
      list.forEach((t) => {
        const key = keyOf(t, date);
        if (!key) return;
        const keeper = keeperByKey.get(key);
        if (!keeper || prefer(t, keeper) < 0) keeperByKey.set(key, t);
      });
    });

    const losers = [];
    Object.keys(mergedTxns).forEach((date) => {
      const list = mergedTxns[date];
      if (!Array.isArray(list)) return;
      for (let i = list.length - 1; i >= 0; i--) {
        const key = keyOf(list[i], date);
        if (key && keeperByKey.get(key) !== list[i]) {
          losers.push(list[i].id);
          list.splice(i, 1);
        }
      }
      if (list.length === 0) delete mergedTxns[date];
    });
    return losers;
  }

  // Re-derive every allocation bucket's remainder after the per-row merge.
  //
  // A bucket's `amount` IS its remaining balance, debited in place by each
  // draw, and the per-row merge keeps whichever copy of the bucket is newer.
  // So two devices drawing from the same bucket between syncs would lose one
  // of the debits, counting that spending both as spent and as still reserved.
  //
  // Each side's own data is internally consistent (every draw debits its
  // bucket in the same step), so the winning copy's ORIGINAL amount is its
  // remainder plus the draws recorded on its own side. The merged remainder is
  // that original minus every draw in the merged data. On a self-merge, or
  // when no draw differs, that is the winner's own amount, so nothing changes;
  // the next merge in either direction re-derives the same figure.
  //
  // The same race has a second shape for RECURRING buckets. A period's bucket
  // is a pure expansion until its first draw materializes it under a fresh id,
  // so two devices making that first draw each mint their own id and the
  // merge, keyed on id, keeps both — reserving the period twice. Duplicates of
  // one (series, date) collapse onto the smallest id — the same keeper on
  // every device, so they converge — and every draw whose bucket id is gone is
  // re-pointed through the series/period provenance it was stamped with,
  // which also catches a device that keeps drawing from the loser until it
  // next pulls.
  //
  // Mutates `mergedTxns` by replacing corrected rows with copies — the inputs
  // are never touched. Returns the ids of collapsed duplicates, which the
  // caller tombstones so the losing device's copy cannot come back.
  _reconcileAllocationRemainders(localTxns, remoteTxns, mergedTxns) {
    const store = this.store;
    if (
      !store ||
      typeof store._normalizeAllocationDraws !== "function" ||
      typeof store._writeAllocationDraws !== "function"
    ) {
      return [];
    }
    const round = (value) => Math.round((Number(value) || 0) * 100) / 100;
    const isBucket = (t) =>
      !!t && t.allocated === true && t.type === "expense" && !!t.id;

    // 1. Collapse duplicate materializations of one recurring period.
    const keeperBySlot = new Map();
    Object.keys(mergedTxns).forEach((date) => {
      mergedTxns[date].forEach((t) => {
        if (!isBucket(t) || typeof t.recurringId !== "string") return;
        const slot = `${t.recurringId}|${date}`;
        const keeper = keeperBySlot.get(slot);
        if (!keeper || t.id < keeper.id) keeperBySlot.set(slot, t);
      });
    });
    const losers = [];
    Object.keys(mergedTxns).forEach((date) => {
      const list = mergedTxns[date];
      for (let i = list.length - 1; i >= 0; i--) {
        const t = list[i];
        if (!isBucket(t) || typeof t.recurringId !== "string") continue;
        if (keeperBySlot.get(`${t.recurringId}|${date}`) !== t) {
          losers.push(t.id);
          list.splice(i, 1);
        }
      }
      if (list.length === 0) delete mergedTxns[date];
    });

    // 2. Re-point draws at a bucket that no longer exists to the live bucket
    // of the same series and period, when there is one. A draw on a bucket
    // that was forfeited finds none and is left as history.
    const liveBucketIds = new Set();
    Object.keys(mergedTxns).forEach((date) => {
      mergedTxns[date].forEach((t) => {
        if (isBucket(t)) liveBucketIds.add(t.id);
      });
    });
    const now = new Date().toISOString();
    Object.keys(mergedTxns).forEach((date) => {
      const list = mergedTxns[date];
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (!t || t.type !== "expense" || t.allocated === true) continue;
        const rows = store._normalizeAllocationDraws(t);
        let changed = false;
        rows.forEach((row) => {
          if (!row.allocationId || liveBucketIds.has(row.allocationId)) return;
          if (!row.recurringId || !row.periodDate) return;
          const keeper = keeperBySlot.get(`${row.recurringId}|${row.periodDate}`);
          if (keeper && keeper.id !== row.allocationId) {
            row.allocationId = keeper.id;
            changed = true;
          }
        });
        if (changed) {
          const copy = { ...t, _lastModified: now };
          store._writeAllocationDraws(copy, rows);
          list[i] = copy;
        }
      }
    });

    // 3. Re-derive each bucket's remainder from the draws that reference it.
    // `drawers` (bucket id -> [date, index] of each expense drawing from it)
    // is collected only when asked, for the merged map's over-draw trim.
    const scan = (txns, withDrawers = false) => {
      const drawnByBucket = new Map();
      const buckets = new Map();
      const drawers = new Map();
      Object.keys(txns).forEach((date) => {
        const list = txns[date];
        if (!Array.isArray(list)) return;
        list.forEach((t, index) => {
          if (!t || typeof t !== "object") return;
          if (t.allocated === true && t.type === "expense") {
            if (t.id) buckets.set(t.id, t);
            return;
          }
          if (t.type !== "expense") return;
          store._normalizeAllocationDraws(t).forEach((row) => {
            if (!row.allocationId || !row.drawn) return;
            drawnByBucket.set(
              row.allocationId,
              round((drawnByBucket.get(row.allocationId) || 0) + row.drawn)
            );
            if (withDrawers) {
              if (!drawers.has(row.allocationId)) drawers.set(row.allocationId, []);
              drawers.get(row.allocationId).push([date, index]);
            }
          });
        });
      });
      return { drawnByBucket, buckets, drawers };
    };
    const local = scan(localTxns);
    const remote = scan(remoteTxns);
    const merged = scan(mergedTxns, true);

    // Two devices can draw more between syncs than the bucket held. Clamping
    // the bucket at 0 alone left every drawer's `drawn` whole, so the bucket
    // was owed more than it ever held: a later refund (deleting or editing a
    // drawer) credited it back past its original. Trim the overflow off the
    // drawers instead, newest draw first — the one a single device would have
    // capped, since it would have found the bucket already spent. The trimmed
    // part stays ordinary spending on its expense. Written on copies with a
    // fresh _lastModified (the step-2 pattern), so the trim wins the next merge.
    const timeOf = (t) => {
      const time = new Date((t && t._lastModified) || 0).getTime();
      return Number.isFinite(time) ? time : 0;
    };
    const trimOverdraw = (bucketId, overflow) => {
      const spots = (merged.drawers.get(bucketId) || []).map(([date, index]) => ({
        date,
        index,
        t: mergedTxns[date][index],
      }));
      // Newest drawer first; ties to the larger id first. Explicit 0 on equal
      // keys (TEST 98).
      spots.sort((a, b) => {
        const ta = timeOf(a.t);
        const tb = timeOf(b.t);
        if (ta !== tb) return tb - ta;
        const ia = String(a.t.id || "");
        const ib = String(b.t.id || "");
        return ia > ib ? -1 : ia < ib ? 1 : 0;
      });
      let left = overflow;
      spots.forEach(({ date, index }) => {
        if (left < 0.005) return;
        // Re-read: a drawer on two over-drawn buckets was already copied once.
        const current = mergedTxns[date][index];
        const rows = store._normalizeAllocationDraws(current);
        const row = rows.find((r) => r.allocationId === bucketId);
        if (!row || !row.drawn) return;
        const cut = round(Math.min(row.drawn, left));
        row.drawn = round(row.drawn - cut);
        left = round(left - cut);
        const copy = { ...current, _lastModified: now };
        store._writeAllocationDraws(copy, rows);
        mergedTxns[date][index] = copy;
      });
    };

    Object.keys(mergedTxns).forEach((date) => {
      const list = mergedTxns[date];
      for (let i = 0; i < list.length; i++) {
        const bucket = list[i];
        if (
          !bucket ||
          bucket.allocated !== true ||
          bucket.type !== "expense" ||
          !bucket.id
        ) {
          continue;
        }
        // The merge keeps the original objects, so identity says which side won.
        const side =
          local.buckets.get(bucket.id) === bucket
            ? local
            : remote.buckets.get(bucket.id) === bucket
              ? remote
              : null;
        if (!side) continue;
        const original = round(
          Number(bucket.amount) + (side.drawnByBucket.get(bucket.id) || 0)
        );
        const unclamped = round(
          original - (merged.drawnByBucket.get(bucket.id) || 0)
        );
        if (unclamped <= -0.005) trimOverdraw(bucket.id, -unclamped);
        const remaining = Math.max(0, unclamped);
        if (Math.abs(remaining - (Number(bucket.amount) || 0)) >= 0.005) {
          list[i] = { ...bucket, amount: remaining };
        }
      }
    });
    return losers;
  }

  // Merge skipped transactions (date -> array of recurring IDs). A plain union
  // can never propagate an UNskip — the other side's stale skip always
  // resurrects it — so timestamped skip events (recorded by
  // TransactionStore.setTransactionSkipped) apply last-write-wins on top of
  // the union: the newest recorded toggle per (date, recurringId) decides.
  // Datasets without events (legacy exports) keep pure-union behavior.
  _mergeSkippedTransactions(local, remote, skipEvents = null) {
    const merged = {};
    const allDates = new Set([
      ...Object.keys(local || {}),
      ...Object.keys(remote || {})
    ]);

    allDates.forEach(date => {
      const localSkips = Array.isArray(local[date]) ? local[date] : [];
      const remoteSkips = Array.isArray(remote[date]) ? remote[date] : [];
      const mergedSkips = [...new Set([...localSkips, ...remoteSkips])];
      if (mergedSkips.length > 0) {
        merged[date] = mergedSkips;
      }
    });

    if (skipEvents) {
      skipEvents.forEach((event) => {
        if (!event || !event.date || !event.recurringId) return;
        const list = merged[event.date] || [];
        const has = list.includes(event.recurringId);
        if (event.skipped === false && has) {
          const next = list.filter((id) => id !== event.recurringId);
          if (next.length > 0) merged[event.date] = next;
          else delete merged[event.date];
        } else if (event.skipped === true && !has) {
          merged[event.date] = [...list, event.recurringId];
        }
      });
    }

    return merged;
  }

  // Merge moved transactions (key -> move info)
  _mergeMovedTransactions(local, remote) {
    const usable = (move) =>
      !!move && typeof move === "object" && !Array.isArray(move);
    const merged = {};
    Object.keys(remote || {}).forEach((key) => {
      if (usable(remote[key])) merged[key] = remote[key];
    });

    Object.keys(local || {}).forEach(key => {
      const localMove = local[key];
      if (!usable(localMove)) return;
      const remoteMove = merged[key];

      if (!remoteMove) {
        merged[key] = localMove;
      } else {
        // Keep the more recent move
        const localTime = new Date(localMove.movedAt || 0).getTime();
        const remoteTime = new Date(remoteMove.movedAt || 0).getTime();
        if (localTime >= remoteTime) {
          merged[key] = localMove;
        }
      }
    });

    return merged;
  }

  // Merge monthly notes with conflict markers when both edited
  _mergeMonthlyNotes(local, remote) {
    const merged = {};
    const allMonths = new Set([
      ...Object.keys(local || {}),
      ...Object.keys(remote || {})
    ]);

    allMonths.forEach(monthKey => {
      const localNote = local[monthKey];
      const remoteNote = remote[monthKey];

      // Extract text (handle both old string format and new object format)
      const getTextAndTime = (note) => {
        if (!note) return { text: '', time: 0 };
        if (typeof note === 'string') return { text: note, time: 0 };
        return {
          text: note.text || '',
          time: new Date(note._lastModified || 0).getTime()
        };
      };

      const localData = getTextAndTime(localNote);
      const remoteData = getTextAndTime(remoteNote);

      // Both sides empty: the deletion has converged, so drop the key and let
      // the empty tombstone records fall away with it.
      if (!localData.text && !remoteData.text) return;

      // Exactly one side is empty. An empty record that is STRICTLY NEWER is a
      // deletion the user made after the other side's text was written, so it
      // wins — that is the whole point of keeping a timestamped empty record
      // (see TransactionStore.setMonthlyNotes). A side that simply never had
      // the note reads as time 0, so it can never out-rank a real note.
      if (!remoteData.text || !localData.text) {
        const emptyIsLocal = !localData.text;
        const emptyTime = emptyIsLocal ? localData.time : remoteData.time;
        const textTime = emptyIsLocal ? remoteData.time : localData.time;
        if (emptyTime > textTime) {
          merged[monthKey] = emptyIsLocal ? localNote : remoteNote;
          return;
        }
        merged[monthKey] = emptyIsLocal ? remoteNote : localNote;
      } else if (localData.text === remoteData.text) {
        // Same content, keep whichever has timestamp
        merged[monthKey] = localData.time >= remoteData.time ? localNote : remoteNote;
      } else {
        // Both have different content - concatenate with conflict marker
        const conflictText = `${remoteData.text}\n\n--- SYNC CONFLICT (${new Date().toLocaleString()}) ---\n\n${localData.text}`;
        merged[monthKey] = {
          text: conflictText,
          _lastModified: new Date().toISOString()
        };
      }
    });

    return merged;
  }

  // Merge debt snowball settings (keep more recently synced)
  _mergeDebtSnowballSettings(local, remote, localSyncTime, remoteSyncTime) {
    const localTime = localSyncTime ? new Date(localSyncTime).getTime() : 0;
    const remoteTime = remoteSyncTime ? new Date(remoteSyncTime).getTime() : 0;
    return localTime >= remoteTime ? local : remote;
  }

  // Main merge function - combines local and remote data.
  // `localLastUpdated` is the genuine local save time used to pick the
  // debtSnowballSettings winner. Callers that stamp localData.lastUpdated to
  // "now" before merging (the push path) must pass the pre-stamp value, else
  // local always wins and a newer remote settings edit is silently discarded.
  _mergeData(localData, remoteData, localLastUpdated = localData.lastUpdated) {
    // Remote data is raw gist JSON, so the collections need the same shape
    // care as the tombstones below: `x || []` only catches null/undefined, and
    // a truncated or hand-edited gist carrying `"cashInfusions": 0` would throw
    // inside _mergeById, aborting every future push. Coerce first.
    const asItems = (value) =>
      Array.isArray(value)
        ? value.filter(
            (item) => item && typeof item === "object" && !Array.isArray(item)
          )
        : [];
    const asMap = (value) =>
      value && typeof value === "object" && !Array.isArray(value) ? value : {};

    const localDeleted = asMap(localData._deletedItems);
    const remoteDeleted = asMap(remoteData._deletedItems);

    // Extract plain IDs from deleted item objects ({ id, deletedAt } or plain
    // strings). Remote tombstones arrive as raw gist JSON, so the shape is not
    // guaranteed: a null entry passes `typeof d === 'object'` and then throws on
    // `.id`, and a non-array collection has no .map at all. Read defensively
    // and drop what can't be used.
    const asList = (items) => (Array.isArray(items) ? items : []);
    const idOf = (d) => (typeof d === 'string' ? d : (d && d.id) || null);
    const extractIds = (items) => asList(items).map(idOf).filter(Boolean);
    const deletedTransactionIds = [...new Set([...extractIds(localDeleted.transactions), ...extractIds(remoteDeleted.transactions)])];
    const deletedRecurringIds = [...new Set([...extractIds(localDeleted.recurringTransactions), ...extractIds(remoteDeleted.recurringTransactions)])];
    const deletedDebtIds = [...new Set([...extractIds(localDeleted.debts), ...extractIds(remoteDeleted.debts)])];
    const deletedCashInfusionIds = [...new Set([...extractIds(localDeleted.cashInfusions), ...extractIds(remoteDeleted.cashInfusions)])];

    // Deduplicate full deleted item objects (preserving deletedAt for pruning)
    const dedupeDeletedItems = (items) => {
      const seen = new Set();
      return asList(items).filter(d => {
        const id = idOf(d);
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      });
    };
    // Last-write-wins skip events: newest toggle per (date, recurringId)
    // across both sides. Applied on top of the skip-list union so an unskip
    // can beat the other side's stale skip (and a newer re-skip wins back).
    const skipEventByKey = new Map();
    [...asList(localDeleted.skips), ...asList(remoteDeleted.skips)].forEach((e) => {
      if (!e || !e.date || !e.recurringId) return;
      const key = `${e.date}|${e.recurringId}`;
      const prev = skipEventByKey.get(key);
      if (!prev || (e.at || 0) > (prev.at || 0)) skipEventByKey.set(key, e);
    });
    const mergedSkipEvents = Array.from(skipEventByKey.values());

    const deletedItems = {
      transactions: dedupeDeletedItems([...asList(localDeleted.transactions), ...asList(remoteDeleted.transactions)]),
      recurringTransactions: dedupeDeletedItems([...asList(localDeleted.recurringTransactions), ...asList(remoteDeleted.recurringTransactions)]),
      debts: dedupeDeletedItems([...asList(localDeleted.debts), ...asList(remoteDeleted.debts)]),
      cashInfusions: dedupeDeletedItems([...asList(localDeleted.cashInfusions), ...asList(remoteDeleted.cashInfusions)]),
      skips: mergedSkipEvents
    };

    const mergedTransactions = this._mergeTransactions(
      asMap(localData.transactions),
      asMap(remoteData.transactions),
      deletedTransactionIds
    );
    // One row per occurrence first, so the remainder re-derivation below sees
    // only the rows that survive (a losing row's draws are refunded).
    const collapsedOccurrenceIds =
      this._collapseDuplicateOccurrences(mergedTransactions);
    const collapsedBucketIds = this._reconcileAllocationRemainders(
      asMap(localData.transactions),
      asMap(remoteData.transactions),
      mergedTransactions
    );
    const collapsedIds = [...collapsedOccurrenceIds, ...collapsedBucketIds];
    if (collapsedIds.length > 0) {
      const tombstoned = new Set(deletedItems.transactions.map(idOf));
      collapsedIds.forEach((id) => {
        if (!tombstoned.has(id)) {
          deletedItems.transactions.push({ id, deletedAt: Date.now() });
        }
      });
    }

    const merged = {
      transactions: mergedTransactions,
      recurringTransactions: this._mergeById(
        asItems(localData.recurringTransactions),
        asItems(remoteData.recurringTransactions),
        deletedRecurringIds
      ),
      skippedTransactions: this._mergeSkippedTransactions(
        asMap(localData.skippedTransactions),
        asMap(remoteData.skippedTransactions),
        mergedSkipEvents
      ),
      movedTransactions: this._mergeMovedTransactions(
        asMap(localData.movedTransactions),
        asMap(remoteData.movedTransactions)
      ),
      debts: this._keepEarliestInterestFrom(
        this._mergeById(
          asItems(localData.debts),
          asItems(remoteData.debts),
          deletedDebtIds
        ),
        [...asItems(localData.debts), ...asItems(remoteData.debts)]
      ),
      cashInfusions: this._mergeById(
        asItems(localData.cashInfusions),
        asItems(remoteData.cashInfusions),
        deletedCashInfusionIds
      ),
      monthlyNotes: this._mergeMonthlyNotes(
        asMap(localData.monthlyNotes),
        asMap(remoteData.monthlyNotes)
      ),
      debtSnowballSettings: this._mergeDebtSnowballSettings(
        asMap(localData.debtSnowballSettings),
        asMap(remoteData.debtSnowballSettings),
        localLastUpdated,
        remoteData.lastUpdated
      ),
      // monthlyBalances are derived data - will be recalculated
      monthlyBalances: {},
      // Track deletions for future merges (full objects for deletedAt pruning)
      _deletedItems: deletedItems,
      lastUpdated: new Date().toISOString(),
      appVersion: "2.0.0"
    };

    return merged;
  }

  // A debt saved before balanceAsOf carries an interestFrom stamp: the day
  // its interest has been accrued from, pinned the first time a device running
  // this build saw it (TransactionStore._normalizeDebtBalanceBasis). Two
  // devices can each stamp their own day before they first sync, and
  // last-write-wins would keep the LATER one, silently dropping the months in
  // between. The stamp is a fact about the past, so the earliest one wins,
  // whichever copy of the row does. Winning rows are copied, never mutated:
  // they are the local and remote objects themselves.
  _keepEarliestInterestFrom(mergedDebts, allCopies) {
    const valid = (value) =>
      typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
    const earliest = new Map();
    allCopies.forEach((debt) => {
      const stamp = valid(debt.interestFrom);
      if (!stamp || typeof debt.id !== "string") return;
      const known = earliest.get(debt.id);
      if (!known || stamp < known) earliest.set(debt.id, stamp);
    });
    return mergedDebts.map((debt) => {
      if (valid(debt.balanceAsOf) || typeof debt.id !== "string") return debt;
      const stamp = earliest.get(debt.id);
      if (!stamp || stamp === debt.interestFrom) return debt;
      return { ...debt, interestFrom: stamp };
    });
  }

  async _fetchGist(token, gistId, etag = null) {
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github.v3+json",
    };

    if (etag) {
      headers["If-None-Match"] = etag;
    }

    const response = await fetch(`https://api.github.com/gists/${gistId}`, {
      headers
    });

    return {
      response,
      etag: response.headers.get("ETag"),
      notModified: response.status === 304
    };
  }

  // Get the full content of a Gist file, fetching via raw_url if truncated
  async _getGistFileContent(gistFile, token) {
    if (!gistFile.truncated) {
      return gistFile.content;
    }
    const rawResponse = await fetch(gistFile.raw_url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!rawResponse.ok) {
      throw new Error(`Failed to fetch full file content: HTTP ${rawResponse.status}`);
    }
    return await rawResponse.text();
  }

  // Lightweight check if remote Gist has changed (returns true/false/null)
  async checkForRemoteChanges() {
    if (this._isSyncing) {
      return false;
    }
    // Skip heartbeat check if we just saved (grace period of 90 seconds)
    // This avoids false positives from GitHub ETag inconsistencies between PATCH and GET
    const SAVE_GRACE_PERIOD = 90000;
    if (this._lastSaveTime && (Date.now() - this._lastSaveTime) <= SAVE_GRACE_PERIOD) {
      return false; // Assume no changes since we just saved
    }

    const { token, gistId } = await this.getCloudCredentialsAsync();
    if (!token || !gistId) {
      return null; // Can't check - no credentials
    }

    try {
      // If no ETag yet (first check before any sync), fetch without If-None-Match
      // This will return 200 OK if the gist exists, allowing us to detect remote data
      const { response, etag, notModified } = await this._fetchGist(
        token, gistId, this._lastKnownETag
      );

      if (notModified) {
        return false; // 304 - unchanged (~200 bytes transferred)
      }
      if (response.ok) {
        // If we had no ETag before, store it now for future checks
        if (!this._lastKnownETag && etag) {
          this._storeETag(etag);
        }
        // Changed (or first check with existing remote data)
        return true;
      }
      if (response.status === 404) {
        console.warn('Gist not found during heartbeat check');
        return null;
      }
      return null; // Error state
    } catch (error) {
      console.warn('Heartbeat check failed:', error);
      return null;
    }
  }

  async startHeartbeat(intervalMs = 60000) {
    this.stopHeartbeat();
    // Snapshot the generation after stopHeartbeat bumped it. If another
    // startHeartbeat() or stopHeartbeat() runs while we await credentials,
    // the generation changes and this (now-stale) call must bail — otherwise
    // it would either leak an untracked interval or revive polling after a lock.
    const myGen = this._heartbeatGen;
    const { token, gistId } = await this.getCloudCredentialsAsync();
    if (!token || !gistId) {
      return; // No credentials, don't start heartbeat
    }
    if (myGen !== this._heartbeatGen) {
      return; // Superseded by a newer start/stop while awaiting credentials
    }

    this._heartbeatInterval = setInterval(async () => {
      // Skip if the previous tick's check is still running (e.g. slow network)
      // so heartbeat requests can't pile up.
      if (this._heartbeatChecking) {
        return;
      }
      this._heartbeatChecking = true;
      try {
        const hasChanges = await this.checkForRemoteChanges();
        if (hasChanges === true) {
          this._showUpdateAvailable();
        }
      } finally {
        this._heartbeatChecking = false;
      }
    }, intervalMs);
  }

  stopHeartbeat() {
    // Invalidate any startHeartbeat() that is mid-await so it won't install an
    // interval after we've stopped.
    this._heartbeatGen++;
    if (this._heartbeatInterval) {
      clearInterval(this._heartbeatInterval);
      this._heartbeatInterval = null;
    }
  }

  _showUpdateAvailable() {
    if (this._updateAvailable) return; // Already showing
    this._updateAvailable = true;

    const syncIndicator = document.querySelector('.cloud-sync-indicator');
    if (syncIndicator) {
      syncIndicator.className = 'cloud-sync-indicator update-available';
      syncIndicator.title = 'Remote changes available - click Cloud Sync to update';
    }

    Utils.showNotification('Remote changes detected. Use Cloud Sync to update.', 'info');
  }

  _clearUpdateAvailable() {
    this._updateAvailable = false;
    const syncIndicator = document.querySelector('.cloud-sync-indicator');
    if (syncIndicator && syncIndicator.classList.contains('update-available')) {
      syncIndicator.className = 'cloud-sync-indicator synced';
      syncIndicator.title = '';
    }
  }

  async saveToCloud(quiet = false, replaceRemote = false) {
    // Latch before the in-progress check so an authoritative push that lands
    // mid-sync survives into the queued follow-up save.
    if (replaceRemote) this._replaceRemoteOnce = true;
    if (this._isSyncing) {
      console.log("Sync already in progress, skipping saveToCloud");
      // Queue a follow-up push so a trigger that lands mid-sync (manual
      // "save now", hide-time flush) isn't silently dropped — the in-flight
      // sync's finally re-schedules it. scheduleCloudSave sets this at schedule
      // time; direct callers reach the queue only here.
      this._pendingSaveAfterSync = true;
      if (!quiet) Utils.showNotification("Sync already in progress...", "info");
      return;
    }
    this._isSyncing = true;
    // We are committing to a save now, so any queued debounce is subsumed.
    this._pendingCloudSave = false;
    // Consume the one-shot replace latch on this attempt. If the attempt fails
    // (cancelled credentials prompt, network error), the next ordinary save
    // falls back to the safe merge path rather than replaying a stale replace.
    const skipMergeThisSave = this._replaceRemoteOnce;
    this._replaceRemoteOnce = false;

    // The full-screen loading overlay is intentionally not shown for saves;
    // the cloud-sync indicator and notifications convey sync state.
    const showLoading = (msg) => {};

    const syncIndicator = document.querySelector(".cloud-sync-indicator");
    if (syncIndicator) syncIndicator.className = "cloud-sync-indicator syncing";
    showLoading("Saving to cloud...");

    try {
      let { token, gistId } = await this.getCloudCredentialsAsync();

      if (!token || !gistId) {
        try {
          // Hide loading while prompting for credentials
          Utils.hideLoading();
          const credentials = await this.promptForCredentials();
          showLoading("Saving to cloud...");
          token = credentials.token;
          gistId = credentials.gistId;
          if (!gistId) {
            const data = {
              ...this.store.exportData(),
              lastUpdated: new Date().toISOString(),
            };

            Utils.showNotification("Creating new Gist...");
            gistId = await this.createNewGist(token, data);
            Utils.showNotification(`New Gist created with ID: ${gistId}`);
            await this.setCloudCredentialsAsync(token, gistId);
            await this._refreshStoredETag(token, gistId);
            this._storeSyncTime();
            // Record save time for grace period (avoids false "remote changes" detection)
            this._lastSaveTime = Date.now();

            if (syncIndicator)
              syncIndicator.className = "cloud-sync-indicator synced";
            return;
          }

          await this.setCloudCredentialsAsync(token, gistId);
        } catch (error) {
          if (syncIndicator)
            syncIndicator.className = "cloud-sync-indicator error";
          Utils.showNotification(
            "Cloud sync cancelled. Data remains saved locally.",
            "error"
          );
          return;
        }
      }

      // Snapshot local state AFTER the remote round trip below, never before.
      // The GET takes real time, and anything the user enters during it is part
      // of "local" by the time we merge; a snapshot taken first could not see
      // that edit, and importing the merged result would then destroy it in
      // memory and on disk. The snapshot is only a read, so deferring it costs
      // nothing.
      const snapshotLocal = () => {
        // Flush any pending debounced save so the snapshot is complete.
        // Suppressed: whatever the flush writes is exported and pushed by THIS
        // call, so its save callback must not queue a second, identical push.
        this._suppressAutoSyncSchedule = true;
        try {
          this.store.flushPendingSave();
        } finally {
          this._suppressAutoSyncSchedule = false;
        }
        clearTimeout(this.saveTimeout); // cancel any queued auto-sync — saving now
        return this.store.exportData();
      };

      // Always fetch-and-merge before pushing, even with no stored ETag. A null
      // ETag means this device has never synced this gist (e.g. a fresh device
      // pointed at an existing gist, credentials just entered above): the GET
      // simply carries no If-None-Match and returns 200 with the remote data, so
      // we MERGE instead of blind-overwriting a populated remote gist.
      //
      // The ONE exception is an explicit replaceRemote push (import restore):
      // there the user's intent is that local data REPLACE the cloud copy, so
      // merging would defeat the restore (newer remote rows win, items deleted
      // after the backup resurrect). The PATCH error path below still handles
      // 401/404 for this mode.
      let dataToSave = null;
      // Genuine local save time, captured before lastUpdated is stamped to
      // "now". Passed into _mergeData so the debtSnowballSettings winner is
      // decided by real edit recency, not by the push timestamp (which would
      // always win).
      let localLastUpdated = null;

      if (!skipMergeThisSave) {
        // Fetch (If-None-Match only when a stored ETag exists) to check for changes
        const { response: checkResponse, etag: newETag, notModified } =
          await this._fetchGist(token, gistId, this._lastKnownETag);

        if (!notModified && checkResponse.ok) {
          showLoading("Merging changes...");
          const gist = await checkResponse.json();

          if (gist.files && gist.files["cashflow_data.json"]) {
            // Scope the "proceed with local data" fallback to a remote payload
            // that genuinely cannot be merged — i.e. one that does not parse. A
            // wider catch would swallow the shadow-backup failure below and let
            // the PATCH overwrite the remote copy with unmerged local data.
            //
            // A file we could not READ is likewise not a file we may overwrite:
            // _getGistFileContent stays outside the catch, so a failed raw_url
            // fetch for a truncated gist propagates to the outer catch, which
            // reports the error and leaves the cloud copy intact.
            const fileContent = await this._getGistFileContent(gist.files["cashflow_data.json"], token);
            let remoteData = null;
            try {
              remoteData = JSON.parse(fileContent);
            } catch (parseError) {
              console.warn("Could not parse remote data for merge, proceeding with local data");
            }

            if (remoteData && typeof remoteData === "object") {
              // Snapshot now — the fetch above is where a concurrent edit lands.
              const exportedData = snapshotLocal();
              localLastUpdated = exportedData.lastUpdated;
              const localData = {
                ...exportedData,
                lastUpdated: new Date().toISOString(),
                autoSyncEnabled: this.autoSyncEnabled,
              };
              dataToSave = localData;

              // Create shadow copy of local data before merge for recovery
              try {
                localStorage.setItem('_backup_before_merge', JSON.stringify(localData));
              } catch (backupError) {
                console.warn("Could not create backup before merge:", backupError);
                // Abort the whole save if we can't create a backup - data safety first
                throw new Error("Cannot create backup before merge. Aborting to prevent data loss.");
              }

              const mergedData = this._mergeData(localData, remoteData, localLastUpdated);
              mergedData.autoSyncEnabled = this.autoSyncEnabled;

              // Cancel any pending debounced saves before import to prevent race condition
              this.store.cancelPendingSave();

              // Import merged data into local store (silently, without triggering another save)
              this._importWithoutSchedulingCloudSave(mergedData);

              dataToSave = {
                ...mergedData,
                lastUpdated: new Date().toISOString(),
                autoSyncEnabled: this.autoSyncEnabled,
              };

              console.log("Merged local and remote data due to conflict");

              if (this.onUpdate) {
                this.onUpdate();
              }
            }
          }
        } else if (!notModified && !checkResponse.ok) {
          // Handle non-304, non-2xx responses during ETag check
          if (checkResponse.status === 401) {
            this.clearCloudCredentials();
            throw new Error("Invalid GitHub token or missing gist permissions");
          }
          if (checkResponse.status === 404) {
            // Gist was deleted, will be handled below
            this._lastKnownETag = null;
          } else {
            throw new Error(`Could not check cloud changes: HTTP ${checkResponse.status}. Upload cancelled.`);
          }
        }
        // If 304 (notModified), no merge needed, proceed with local data
      }

      // Every path that did not already snapshot (304 not-modified, a remote
      // that could not be parsed, a replaceRemote push) takes it now — still
      // after the network round trip, so a concurrent edit is included.
      if (!dataToSave) {
        const exportedData = snapshotLocal();
        localLastUpdated = exportedData.lastUpdated;
        dataToSave = {
          ...exportedData,
          lastUpdated: new Date().toISOString(),
          autoSyncEnabled: this.autoSyncEnabled,
        };
      }

      // Step 2: Save the data (original or merged)
      //
      // No optimistic-concurrency guard on this PATCH: the GitHub Gist API does
      // not honor If-Match on writes, so a third device that writes between our
      // merge GET (step 1) and this PATCH is overwritten. The residual TOCTOU
      // window is mitigated by the heartbeat (checkForRemoteChanges) plus
      // merge-on-next-sync, which reconciles the clobbered edit on the next
      // round-trip. It cannot be fully closed without a backend that supports
      // conditional writes.
      showLoading("Saving to cloud...");
      const response = await fetch(`https://api.github.com/gists/${gistId}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          description: "Cashflow App Data",
          files: {
            "cashflow_data.json": {
              content: JSON.stringify(dataToSave),
            },
          },
        }),
      });

      if (!response.ok) {
        if (response.status === 401) {
          this.clearCloudCredentials();
          throw new Error("Invalid GitHub token or missing gist permissions");
        }
        if (response.status === 404) {
          const createNew = await Utils.showModalConfirm(
            "Gist not found. Would you like to create a new one?",
            "Gist Not Found",
            { confirmText: "Create New", cancelText: "Cancel" }
          );
          if (createNew) {
            Utils.showNotification("Creating new Gist...");
            const newGistId = await this.createNewGist(token, dataToSave);
            Utils.showNotification(`New Gist created with ID: ${newGistId}`);
            await this.setCloudCredentialsAsync(token, newGistId);
            await this._refreshStoredETag(token, newGistId);
            this._storeSyncTime();
            this._lastSaveTime = Date.now();
            if (syncIndicator)
              syncIndicator.className = "cloud-sync-indicator synced";
            return;
          } else {
            this.clearCloudCredentials();
            throw new Error("Invalid Gist ID. Please provide a valid Gist ID or create a new one.");
          }
        }
        if (response.status === 403) {
          const responseText = await response.text();
          if (responseText.includes("rate limit")) {
            throw new Error(
              "GitHub API rate limit exceeded. Please try again later."
            );
          } else {
            throw new Error(
              "Access forbidden. Check that your token has 'gist' scope."
            );
          }
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      // Step 3: Store the new ETag and sync time
      const newETag = response.headers.get("ETag");
      // Refresh ETag via GET so it matches future heartbeat GET checks
      // (GitHub may return different ETags for PATCH vs GET responses)
      await this._refreshStoredETag(token, gistId, newETag);
      this._storeSyncTime();
      // Record save time for grace period (avoids false "remote changes" detection)
      this._lastSaveTime = Date.now();

      if (syncIndicator)
        syncIndicator.className = "cloud-sync-indicator synced";
      if (!quiet) Utils.showNotification("Data saved to cloud successfully!");
    } catch (error) {
      console.error("Error saving to cloud:", error);
      if (syncIndicator) syncIndicator.className = "cloud-sync-indicator error";
      Utils.showNotification(
        error.message || "Failed to save to cloud. Data saved locally only.",
        "error"
      );
    } finally {
      this.clearPendingMessage();
      this._isSyncing = false;
      Utils.hideLoading();
      if (this._pendingSaveAfterSync) {
        this._pendingSaveAfterSync = false;
        this.scheduleCloudSave();
      }
    }
  }


  async loadFromCloud(quiet = false) {
    if (this._isSyncing) {
      console.log("Sync already in progress, skipping loadFromCloud");
      if (!quiet) Utils.showNotification("Sync already in progress...", "info");
      return;
    }
    this._isSyncing = true;

    const showLoading = (msg) => { if (!quiet) Utils.showLoading(msg); };

    const syncIndicator = document.querySelector(".cloud-sync-indicator");
    if (syncIndicator) syncIndicator.className = "cloud-sync-indicator syncing";
    showLoading("Loading from cloud...");

    try {
      let { token, gistId } = await this.getCloudCredentialsAsync();

      if (!token || !gistId) {
        try {
          // Hide loading while prompting for credentials
          Utils.hideLoading();
          const credentials = await this.promptForCredentials();
          showLoading("Loading from cloud...");
          token = credentials.token;
          gistId = credentials.gistId;

          if (!gistId) {
            throw new Error("A Gist ID is required to load data from the cloud");
          }

          await this.setCloudCredentialsAsync(token, gistId);
        } catch (error) {
          if (syncIndicator)
            syncIndicator.className = "cloud-sync-indicator error";
          Utils.showNotification(
            error.message || "Cloud sync cancelled. Using local data.",
            "error"
          );
          return;
        }
      }

      const { response, etag } = await this._fetchGist(token, gistId);

      if (!response.ok) {
        if (response.status === 401) {
          this.clearCloudCredentials();
          throw new Error("Invalid GitHub token or missing gist permissions");
        }
        if (response.status === 404) {
          this.clearCloudCredentials();
          throw new Error("Gist not found. Please check your Gist ID.");
        }
        if (response.status === 403) {
          const responseText = await response.text();
          if (responseText.includes("rate limit")) {
            throw new Error(
              "GitHub API rate limit exceeded. Please try again later."
            );
          } else {
            throw new Error(
              "Access forbidden. Check that your token has 'gist' scope."
            );
          }
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const gist = await response.json();

      if (!gist.files || !gist.files["cashflow_data.json"]) {
        throw new Error("Gist does not contain valid Cashflow data");
      }

      const content = await this._getGistFileContent(gist.files["cashflow_data.json"], token);

      try {
        const remoteData = JSON.parse(content);

        // Flush any pending debounced saves to ensure we have the latest local data
        this.store.flushPendingSave();

        const localData = this.store.exportData();
        const hasLocalChanges = this._hasLocalChangesSinceSync(localData);

        let dataToImport = remoteData;
        let needsResync = false;

        if (hasLocalChanges) {
          // Create shadow copy of local data before merge for recovery
          try {
            localStorage.setItem('_backup_before_merge', JSON.stringify(localData));
          } catch (backupError) {
            console.warn("Could not create backup before merge:", backupError);
            // Abort merge if we can't create backup - data safety first
            throw new Error("Cannot create backup before merge. Aborting to prevent data loss.");
          }

          showLoading("Merging changes...");
          const mergedData = this._mergeData(localData, remoteData);

          // Only resync if merge actually produced different data than remote
          const fieldsToCompare = ['transactions', 'recurringTransactions', 'skippedTransactions', 'debts', 'cashInfusions', 'monthlyNotes', 'movedTransactions', 'debtSnowballSettings'];
          const mergedJson = fieldsToCompare.map(f => JSON.stringify(mergedData[f])).join('');
          const remoteJson = fieldsToCompare.map(f => JSON.stringify(remoteData[f])).join('');

          if (mergedJson !== remoteJson) {
            dataToImport = mergedData;
            needsResync = true;
            console.log("Merged local changes with remote data during load");
          } else {
            console.log("Local changes already present in remote, no resync needed");
          }
        }

        const success = this._importWithoutSchedulingCloudSave(dataToImport);

        if (!success) {
          throw new Error("Invalid data format in cloud storage");
        }

        // Cancel any pending debounced saves AFTER successful import
        // to prevent race condition where stale local data overwrites the imported/merged data
        this.store.cancelPendingSave();

        if (remoteData.autoSyncEnabled !== undefined) {
          this.autoSyncEnabled = remoteData.autoSyncEnabled;
          localStorage.setItem('auto_sync_enabled', this.autoSyncEnabled.toString());
        }

        this._storeETag(etag);
        if (!needsResync || !this.autoSyncEnabled) {
          this._storeSyncTime();
        }
        // Record sync time for grace period (avoids false "remote changes" detection)
        this._lastSaveTime = Date.now();

        if (needsResync && this.autoSyncEnabled) {
          // Keep hasPendingCloudSave() true until the deferred push lands so
          // hiding the tab or a transient failure does not strand the merge.
          this._pendingCloudSave = true;
          clearTimeout(this.saveTimeout);
          // Schedule a save to push merged data back (preserve quiet mode)
          this.saveTimeout = setTimeout(() => {
            this.saveTimeout = null;
            this.saveToCloud(quiet);
          }, 500);
        }

        if (syncIndicator)
          syncIndicator.className = "cloud-sync-indicator synced";
        // Clear any update-available indicator since we just loaded
        this._clearUpdateAvailable();
        // In quiet mode only surface a toast when a merge actually happened;
        // a plain pull stays silent.
        if (!quiet) {
          Utils.showNotification(
            hasLocalChanges
              ? "Data merged with cloud successfully!"
              : "Data loaded from cloud successfully!"
          );
        } else if (hasLocalChanges) {
          Utils.showNotification("Data merged with cloud successfully!");
        }

        this.onUpdate();
      } catch (parseError) {
        throw new Error(
          "Failed to parse data from cloud: " + parseError.message
        );
      }
    } catch (error) {
      console.error("Error loading from cloud:", error);
      if (syncIndicator) syncIndicator.className = "cloud-sync-indicator error";
      Utils.showNotification(
        error.message || "Failed to load from cloud. Using local data.",
        "error"
      );
    } finally {
      this._isSyncing = false;
      Utils.hideLoading();
      // A save trigger that arrived mid-load (saveToCloud early-returned and set
      // the flag) must still be flushed once the load releases the lock.
      if (this._pendingSaveAfterSync) {
        this._pendingSaveAfterSync = false;
        this.scheduleCloudSave();
      }
    }
  }

  _hasLocalChangesSinceSync(localData) {
    if (!this._lastSyncTime) {
      // Never synced before → no merge: returning false makes loadFromCloud do a
      // straight one-way pull (remote replaces local). This is INTENTIONAL.
      // "Load from Cloud" means "take the cloud version"; merge-and-protect is the
      // job of Save / auto-sync, not Load. Do not "fix" this to merge here — that
      // would change Load's documented one-way semantics. (A first-ever Load on a
      // device that has local-only data will therefore discard it, by design.)
      return false;
    }

    const lastSyncTime = this._lastSyncTime.getTime();

    if (localData.lastUpdated) {
      const lastUpdatedTime = new Date(localData.lastUpdated).getTime();
      if (!isNaN(lastUpdatedTime) && lastUpdatedTime > lastSyncTime) {
        return true;
      }
    }

    const checkTimestamp = (item) => {
      if (item._lastModified) {
        return new Date(item._lastModified).getTime() > lastSyncTime;
      }
      return false;
    };

    for (const date of Object.keys(localData.transactions || {})) {
      for (const txn of localData.transactions[date]) {
        if (checkTimestamp(txn)) return true;
      }
    }

    for (const rt of localData.recurringTransactions || []) {
      if (checkTimestamp(rt)) return true;
    }

    for (const debt of localData.debts || []) {
      if (checkTimestamp(debt)) return true;
    }

    for (const infusion of localData.cashInfusions || []) {
      if (checkTimestamp(infusion)) return true;
    }

    for (const monthKey of Object.keys(localData.monthlyNotes || {})) {
      const note = localData.monthlyNotes[monthKey];
      if (note && typeof note === 'object' && note._lastModified) {
        if (new Date(note._lastModified).getTime() > lastSyncTime) return true;
      }
    }

    return false;
  }
}
