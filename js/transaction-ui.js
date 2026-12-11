class TransactionUI {

  constructor(store, recurringManager, onUpdate, cloudSync = null, calculationService = null) {
    this.store = store;
    this.recurringManager = recurringManager;
    this.onUpdate = onUpdate;
    this.cloudSync = cloudSync;
    this.calculationService = calculationService;
    this.debtSnowballUI = null; // Set via setDebtSnowballUI after construction

    // Track event listeners for cleanup
    this._boundEscapeHandler = null;

    this.initEventListeners();
  }

  setDebtSnowballUI(debtSnowballUI) {
    this.debtSnowballUI = debtSnowballUI;
  }


  // The modals closeModals() actually tears down. Used to scope this class's
  // close-button and Escape handling so it can't reach across the modal stack.
  _ownedModalIds() {
    return ["transactionModal", "searchModal"];
  }


  // True when one of our modals is the topmost open modal (or, if the stack is
  // empty — e.g. a modal opened before ModalManager tracked it — when one of
  // ours is visible and nothing else is stacked above it).
  _ownsTopModal() {
    const top = ModalManager.topModal();
    if (top) {
      return this._ownedModalIds().includes(top.id);
    }
    return this._ownedModalIds().some((id) => {
      const modal = document.getElementById(id);
      return modal && modal.style.display === "block";
    });
  }


  initEventListeners() {
    // Bind ONLY the close buttons of the two modals this class owns. A blanket
    // document.querySelectorAll(".close") would also capture #appModalClose and
    // the other modals' close buttons, so dismissing a confirmation opened from
    // the day modal would tear the day modal down with it (and .onclick would
    // replace the Notes modal's inline handler).
    this._ownedModalIds().forEach((modalId) => {
      const modal = document.getElementById(modalId);
      if (!modal) return;
      modal.querySelectorAll(".close").forEach((closeBtn) => {
        closeBtn.onclick = () => {
          this.closeModals();
        };
      });
    });

    // Escape closes these modals only while one of them is actually on top of
    // the stack. Anything layered above (a confirm/prompt dialog on #appModal,
    // a day modal opened from the reconcile report) owns Escape first, exactly
    // as the other modals in the app already do via ModalManager.topModal().
    //
    // CAPTURE phase, like every other modal's Escape handler here: in the
    // bubble phase the dialog's own handler would already have popped itself
    // off the stack, so topModal() would report the day modal. Capture sees
    // the stack as it was.
    this._boundEscapeHandler = (event) => {
      if (event.key !== "Escape") return;
      if (!this._ownsTopModal()) return;
      // The description autocomplete owns the first Escape while its list is
      // open: dismiss the suggestions, keep the half-filled form. That decision
      // has to be made HERE — this capture-phase handler runs before
      // handleDescriptionKeydown on the input, so stopping propagation there
      // would come too late.
      const suggestions = document.getElementById("descriptionSuggestions");
      if (suggestions && !suggestions.hidden) {
        event.preventDefault();
        this.closeDescriptionSuggestions();
        return;
      }
      this.closeModals();
    };
    document.addEventListener("keydown", this._boundEscapeHandler, true);
    const transactionType = document.getElementById("transactionType");
    const recurrenceSelect = document.getElementById("transactionRecurrence");
    const transactionDescription = document.getElementById("transactionDescription");

    const descriptionField = document.getElementById("descriptionField");
    transactionType.addEventListener("change", () => {
      if (transactionType.value === "balance") {
        recurrenceSelect.value = "once";
        recurrenceSelect.style.display = "none";
        transactionDescription.value = "Ending Balance";
        if (descriptionField) descriptionField.style.display = "none";
        this.closeDescriptionSuggestions();
      } else {
        recurrenceSelect.style.display = "";
        if (descriptionField) descriptionField.style.display = "";
        // Only clear the auto-filled balance label — an expense↔income toggle
        // must not wipe a description the user already typed.
        if (transactionDescription.value === "Ending Balance") {
          transactionDescription.value = "";
        }
        transactionDescription.placeholder = "Description";
      }
      this.updateSettledToggleVisibility();
    });
    transactionDescription.addEventListener("input", () => {
      this.renderDescriptionSuggestions(transactionDescription.value);
    });
    transactionDescription.addEventListener("focus", () => {
      this.renderDescriptionSuggestions(transactionDescription.value);
    });
    transactionDescription.addEventListener("keydown", (event) => {
      this.handleDescriptionKeydown(event);
    });
    transactionDescription.addEventListener("blur", () => {
      // Delay so a click on a suggestion registers before the list closes.
      setTimeout(() => this.closeDescriptionSuggestions(), 120);
    });
    document.getElementById("transactionRecurrence").addEventListener("change", () => {
      this.updateRecurrenceOptions();
      this.updateSettledToggleVisibility();
      this.updateAutoAdjustVisibility();
      this.updateFreeFundsVisibility();
    });
    document.getElementById("transactionAutoCloseout").addEventListener("change", () => {
      this.syncAllocateState();
    });
    // The drawable recurring bucket depends on the transaction's date (the
    // soonest instance on/after it), so re-evaluate the dropdown when it
    // changes; the close-out date's floor/default track it too.
    document.getElementById("transactionDate").addEventListener("change", () => {
      this.updateDrawAllocationVisibility();
      this.updateCloseoutDateVisibility();
    });
    // Cents-first entry on the add form: with the numeric-keypad inputmode there
    // is no "." key, so the user types raw digits and each keystroke fills in from
    // the cents place ("1424" → "14.24"). Only the add form uses this; edit-form
    // amount fields stay standard number inputs.
    const transactionAmount = document.getElementById("transactionAmount");
    if (transactionAmount) {
      transactionAmount.addEventListener("input", () => {
        this.formatAmountAsCents(transactionAmount);
      });
    }
    this.setupFocusTrap("transactionModal");
    this.setupFocusTrap("searchModal");
  }

  // Reformat the add-form amount field as the user types, treating the raw
  // digits as a cents value ("1424" → "14.24"). The displayed value stays a
  // plain parseable number (no thousands separators) so addTransaction's
  // parseFloat keeps working. Clears to empty when no digits remain.
  //
  // A leading "-" is preserved (the field is type="text", so the browser
  // won't): an overdrawn Ending Balance is negative. Income/expense still
  // reject negatives in addTransaction, which is the right place to say so.
  formatAmountAsCents(el) {
    const negative = el.value.trim().startsWith("-");
    const digits = el.value.replace(/\D/g, "");
    if (!digits) {
      // Keep a lone "-" so the user can type the sign before the digits.
      el.value = negative ? "-" : "";
      return;
    }
    const cents = parseInt(digits, 10) / 100;
    // `cents !== 0` keeps "-0.00" out of the field (and out of the store).
    el.value = (negative && cents !== 0 ? -cents : cents).toFixed(2);
    // Keep the caret at the end so each new digit keeps shifting into cents.
    const end = el.value.length;
    try {
      el.setSelectionRange(end, end);
    } catch (_) {
      // setSelectionRange can throw on some input types/browsers; ignore.
    }
  }

  setupFocusTrap(modalId) {
    const modal = document.getElementById(modalId);

    modal.addEventListener("keydown", (event) => {
      if (event.key === "Tab") {
        const focusableElements = [...modal.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        )].filter((el) => !el.disabled && el.getClientRects().length > 0);

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        if (event.shiftKey && document.activeElement === firstElement) {
          event.preventDefault();
          lastElement.focus();
        }
        else if (!event.shiftKey && document.activeElement === lastElement) {
          event.preventDefault();
          firstElement.focus();
        }
      }
    });
  }


  closeModals() {
    const transactionModal = document.getElementById("transactionModal");
    const searchModal = document.getElementById("searchModal");

    const activeEl = document.activeElement;
    if (
      activeEl &&
      (transactionModal?.contains(activeEl) || searchModal?.contains(activeEl))
    ) {
      activeEl.blur();
    }

    if (transactionModal) {
      transactionModal.style.display = "none";
      ModalManager.closeModal(transactionModal);
      transactionModal.setAttribute("aria-hidden", "true");
    }
    if (searchModal) {
      searchModal.style.display = "none";
      ModalManager.closeModal(searchModal);
      searchModal.setAttribute("aria-hidden", "true");
    }

    const transactionAmount = document.getElementById("transactionAmount");
    if (transactionAmount) transactionAmount.value = "";
    const transactionDescription = document.getElementById("transactionDescription");
    if (transactionDescription) transactionDescription.value = "";
    const transactionRecurrence = document.getElementById("transactionRecurrence");
    if (transactionRecurrence) {
      transactionRecurrence.value = "once";
      // Allocate may have hidden the recurrence select — restore it for next open.
      transactionRecurrence.style.display = "";
    }

    // Reset the Pending toggle to its unchecked default so a checked state
    // from an abandoned entry doesn't leak into the next add (addTransaction
    // only resets it after a successful save).
    const transactionPending = document.getElementById("transactionPending");
    if (transactionPending) {
      transactionPending.checked = false;
      transactionPending.disabled = false;
    }

    // Reset an abandoned Allocation entry back to a plain expense so its
    // autocomplete-off / auto-close-out state doesn't linger into the next
    // time the add form opens.
    const transactionTypeEl = document.getElementById("transactionType");
    if (transactionTypeEl && transactionTypeEl.value === "allocation") {
      transactionTypeEl.value = "expense";
    }
    const transactionAutoCloseout = document.getElementById("transactionAutoCloseout");
    if (transactionAutoCloseout) transactionAutoCloseout.checked = false;
    const transactionCloseoutDate = document.getElementById("transactionCloseoutDate");
    if (transactionCloseoutDate) transactionCloseoutDate.value = "";
    this.syncAllocateState();

    const advancedOptions = document.getElementById("advancedRecurrenceOptions");
    if (advancedOptions) {
      advancedOptions.remove();
    }
  }


  _notifyChange() {
    this.onUpdate();
    if (this.cloudSync) {
      this.cloudSync.scheduleCloudSave();
    }
  }


  // Re-expansion can reorder a day between render and click, or during
  // confirmation. Pure occurrences have no row id but are unique per series/day.
  _liveTransactionIndex(date, index, txnId, recurringId) {
    const rows = this.store.getTransactions()[date] || [];
    if (txnId) return rows.findIndex(t => t.id === txnId);
    if (recurringId) return rows.findIndex(t => t.recurringId === recurringId);
    return rows[index] ? index : -1;
  }

  async deleteTransaction(date, index, txnId, recurringId) {
    const liveIndexOf = () => this._liveTransactionIndex(date, index, txnId, recurringId);

    const transactions = this.store.getTransactions();
    let liveIndex = liveIndexOf();
    if (liveIndex === -1 || !transactions[date] || !transactions[date][liveIndex]) {
      console.error(`Transaction not found: date=${date}, index=${index}`);
      Utils.showNotification("Error: Transaction not found", "error");
      return;
    }

    const transaction = transactions[date][liveIndex];
    recurringId = transaction.recurringId;

    if (transaction.recurringId) {
      const confirmDelete = await Utils.showModalConfirm(
        "Do you want to delete just this occurrence or all future occurrences?",
        "Delete Recurring Transaction",
        {
          confirmText: "Delete All Future",
          cancelText: "Delete Only This",
          closeReturnsNull: true,
        }
      );

      if (confirmDelete === null) {
        return;
      }

      liveIndex = liveIndexOf();
      if (liveIndex === -1) {
        Utils.showNotification("Error: Transaction not found", "error");
        return;
      }
      this.recurringManager.deleteTransaction(date, liveIndex, confirmDelete);
    } else {
      const sign = transaction.type === "balance" ? "=" : transaction.type === "income" ? "+" : "-";
      const descPart = transaction.description ? `${transaction.description} – ` : "";
      const shouldDelete = await Utils.showModalConfirm(
        `Are you sure you want to delete this transaction?\n\n${descPart}${sign}$${Utils.formatAmount(transaction.amount)}`,
        "Delete Transaction",
        { confirmText: "Delete", cancelText: "Cancel" }
      );
      if (!shouldDelete) {
        return;
      }
      liveIndex = liveIndexOf();
      if (liveIndex === -1) {
        Utils.showNotification("Error: Transaction not found", "error");
        return;
      }
      // Snapshot for undo: restored under a fresh id (the deleted id is
      // tombstoned for sync — reusing it would let the next cloud merge
      // delete the restored copy again). Dropping what was already drawn lets
      // addTransaction re-apply the allocation split cleanly.
      const restoreClone = { ...this.store.getTransactions()[date][liveIndex] };
      // Kept so the undo can re-point a restored bucket's drawers at it.
      const originalId = restoreClone.id;
      delete restoreClone.id;
      delete restoreClone._lastModified;
      delete restoreClone.drawAmount;
      this.store.carryAllocationDraws(restoreClone, restoreClone);
      this.store.deleteTransaction(date, liveIndex);
      this.showTransactionDetails(date);
      this._notifyChange();
      Utils.showUndoToast("Transaction deleted", () =>
        this._restoreDeletedTransaction(date, restoreClone, originalId)
      );
      return;
    }

    this.showTransactionDetails(date);
    this._notifyChange();

    Utils.showNotification("Transaction deleted successfully");
  }


  normalizeTransactionType(type) {
    if (type === "income" || type === "expense" || type === "balance") {
      return type;
    }
    return "expense";
  }


  capitalizeFirstLetter(str) {
    if (typeof str !== "string" || !str) return "";
    return str.charAt(0).toUpperCase() + str.slice(1);
  }
}
