const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

// How many months past the viewed/current month to materialize snowball
// payments and minimum-payment adjustments. Forward balances and the
// today-anchored 30-day Minimum are computed from materialized transactions,
// so the snowball must be materialized across at least the same span (see
// CalculationService.updateMonthlyBalances, which projects +6 months).
const SNOWBALL_FORWARD_HORIZON = 6;

// Rank of a debt with no explicit payoffPriority (the form accepts 1–99), so
// unranked debts sort after every prioritized one. See makePayoffOrder.
const UNRANKED_PAYOFF = 100;

class DebtSnowballUI {
  constructor(store, recurringManager, onUpdate, calculationService = null) {
    this.store = store;
    this.recurringManager = recurringManager;
    this.onUpdate = onUpdate;
    this.calculationService = calculationService;
    this.editingDebtId = null;
    this.view = document.getElementById("debtSnowballView");
    this.debtList = document.getElementById("debtList");
    this.debtForm = document.getElementById("debtForm");
    this.debtFormTitle = document.getElementById("debtFormTitle");
    this.debtNameInput = document.getElementById("debtName");
    this.debtBalanceInput = document.getElementById("debtBalance");
    this.debtBalanceAsOfInput = document.getElementById("debtBalanceAsOf");
    // "Balance as of" follows the balance (see _expectedBalanceAsOf) until the
    // user sets the date themselves.
    this._balanceAsOfTouched = false;
    // The form's default balance date when it is not today (Convert to Debt).
    this._balanceAsOfDefault = null;
    this.debtMinPaymentInput = document.getElementById("debtMinPayment");
    this.debtRecurrenceInput = document.getElementById("debtRecurrence");
    this.debtStartDateInput = document.getElementById("debtStartDate");
    this.debtDueDayInput = document.getElementById("debtDueDay");
    this.debtDueDayPatternInput = document.getElementById("debtDueDayPattern");
    this.debtInterestInput = document.getElementById("debtInterestRate");
    this.debtPayoffPriorityInput = document.getElementById("debtPayoffPriority");
    this.debtAdvancedOptions = document.getElementById(
      "debtAdvancedRecurrenceOptions"
    );
    this.debtEndConditionOptions = document.getElementById(
      "debtEndConditionOptions"
    );
    this.snowballFloorInput = document.getElementById("snowballDailyFloor");
    this.snowballExtraStartInput = document.getElementById(
      "snowballExtraStartMonth"
    );
    this.snowballAutoCheckbox = document.getElementById("snowballAutoGenerate");
    this.heroEl = document.getElementById("snowballHero");
    this.planSummary = document.getElementById("snowballPlanSummary");
    this.planList = document.getElementById("snowballPlanList");
    this.lastFocusedElement = null;
    this.daySpecificOptions = Utils.DAY_SPECIFIC_OPTIONS;
    this.isSyncingDueDate = false;
    this.currentViewYear = null;
    this.currentViewMonth = null;
    this.editingCashInfusionId = null;
    this.convertingFromRecurringId = null; // Track recurring transaction being converted to debt

    this.cashInfusionList = document.getElementById("cashInfusionList");
    this.cashInfusionForm = document.getElementById("cashInfusionForm");
    this.cashInfusionFormTitle = document.getElementById("cashInfusionFormTitle");
    this.cashInfusionNameInput = document.getElementById("cashInfusionName");
    this.cashInfusionAmountInput = document.getElementById("cashInfusionAmount");
    this.cashInfusionDateInput = document.getElementById("cashInfusionDate");
    this.cashInfusionTargetInput = document.getElementById("cashInfusionTarget");

    this.populateDueDayPatternOptions();
    this.initEventListeners();
    this.setupFocusTrap();
  }

  initEventListeners() {
    const closeBtn = document.getElementById("debtSnowballClose");
    if (closeBtn) {
      closeBtn.addEventListener("click", () => this.hideView());
    }
    const addDebtButton = document.getElementById("addDebtButton");
    if (addDebtButton) {
      addDebtButton.addEventListener("click", () => this.showDebtForm());
    }
    const saveDebtButton = document.getElementById("saveDebtButton");
    if (saveDebtButton) {
      saveDebtButton.addEventListener("click", () => this.saveDebt());
    }
    const cancelDebtButton = document.getElementById("cancelDebtButton");
    if (cancelDebtButton) {
      cancelDebtButton.addEventListener("click", () => this.hideDebtForm());
    }
    const saveSettingsButton = document.getElementById("saveSnowballSettings");
    if (saveSettingsButton) {
      saveSettingsButton.addEventListener("click", () =>
        this.saveSnowballSettings()
      );
    }
    const generateButton = document.getElementById("generateSnowballPayment");
    if (generateButton) {
      generateButton.addEventListener("click", () =>
        this.generateSnowballForCurrentMonth(true)
      );
    }
    if (this.debtRecurrenceInput) {
      this.debtRecurrenceInput.addEventListener("change", () =>
        this.updateDebtRecurrenceOptions()
      );
    }
    if (this.debtStartDateInput) {
      this.debtStartDateInput.addEventListener("change", () =>
        this.syncDueDayFromStartDate()
      );
    }
    if (this.debtBalanceInput) {
      this.debtBalanceInput.addEventListener("input", () => {
        if (this._balanceAsOfTouched || !this.debtBalanceAsOfInput) return;
        this.debtBalanceAsOfInput.value = this._expectedBalanceAsOf(
          parseFloat(this.debtBalanceInput.value || "0")
        );
      });
    }
    if (this.debtBalanceAsOfInput) {
      const touched = () => {
        this._balanceAsOfTouched = true;
      };
      this.debtBalanceAsOfInput.addEventListener("input", touched);
      this.debtBalanceAsOfInput.addEventListener("change", touched);
    }
    if (this.debtDueDayInput) {
      this.debtDueDayInput.addEventListener("change", () =>
        this.syncStartDateFromDueDay()
      );
    }
    if (this.debtList) {
      this.debtList.addEventListener("click", (event) => {
        const target = event.target;
        if (!target || !target.dataset) return;
        const debtId = target.dataset.debtId;
        if (!debtId) return;
        if (target.dataset.action === "edit") {
          this.editDebt(debtId);
        } else if (target.dataset.action === "delete") {
          this.deleteDebt(debtId);
        }
      });
    }
    // CAPTURE phase, like every other Escape handler in the app: in the bubble
    // phase a stacked dialog's own handler would already have popped itself off
    // ModalManager, so the guard below would see an empty stack.
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      if (this.view?.style.display !== "block") return;
      // Anything stacked over the panel owns Escape first. The panel is an
      // .app-view rather than a .modal, so ModalManager never lists it — any
      // tracked modal being open means something is layered above us (e.g. the
      // "Delete debt?" confirmation).
      if (typeof ModalManager !== "undefined" && ModalManager.topModal()) return;
      this.hideView();
    }, true);
    // Browser/hardware Back closes the view (our pushed history entry is popped).
    window.addEventListener("popstate", () => {
      if (this.view && this.view.style.display === "block") {
        this._hideViewDom();
      }
    });

    const addCashInfusionButton = document.getElementById("addCashInfusionButton");
    if (addCashInfusionButton) {
      addCashInfusionButton.addEventListener("click", () => this.showCashInfusionForm());
    }
    const saveCashInfusionButton = document.getElementById("saveCashInfusionButton");
    if (saveCashInfusionButton) {
      saveCashInfusionButton.addEventListener("click", () => this.saveCashInfusion());
    }
    const cancelCashInfusionButton = document.getElementById("cancelCashInfusionButton");
    if (cancelCashInfusionButton) {
      cancelCashInfusionButton.addEventListener("click", () => this.hideCashInfusionForm());
    }
    if (this.cashInfusionList) {
      this.cashInfusionList.addEventListener("click", (event) => {
        const target = event.target;
        if (!target || !target.dataset) return;
        const infusionId = target.dataset.infusionId;
        if (!infusionId) return;
        if (target.dataset.action === "edit") {
          this.editCashInfusion(infusionId);
        } else if (target.dataset.action === "delete") {
          this.deleteCashInfusion(infusionId);
        }
      });
    }
  }

  setupFocusTrap() {
    if (!this.view) return;
    this.view.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const focusableElements = this.view.querySelectorAll(
        'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (!focusableElements.length) return;
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    });
  }

  showView() {
    if (!this.view) return;
    const alreadyOpen = this.view.style.display === "block";
    if (!alreadyOpen) {
      this.lastFocusedElement = document.activeElement;
    }
    this.view.style.display = "block";
    this.view.setAttribute("aria-hidden", "false");
    this.view.scrollTop = 0;
    this.refresh();
    // Push a history entry the first time we open so the browser/hardware Back
    // button returns to the calendar instead of leaving the app entirely.
    if (!alreadyOpen) {
      this._viewHistoryActive = true;
      try {
        history.pushState({ cashflowView: "debtSnowball" }, "");
      } catch (e) {
        this._viewHistoryActive = false;
      }
    }
    const closeBtn = document.getElementById("debtSnowballClose");
    if (closeBtn) {
      closeBtn.focus();
    }
  }

  hideView() {
    if (!this.view) return;
    if (this.view.style.display !== "block") return;
    // If our pushed entry is the current history state, pop it so the back
    // stack stays clean; the popstate handler then tears down the DOM.
    // Otherwise (no live entry) hide directly.
    if (
      this._viewHistoryActive &&
      history.state &&
      history.state.cashflowView === "debtSnowball"
    ) {
      history.back();
    } else {
      this._hideViewDom();
    }
  }

  _hideViewDom() {
    if (!this.view) return;
    this._viewHistoryActive = false;
    this.view.style.display = "none";
    this.view.setAttribute("aria-hidden", "true");
    this.hideDebtForm();
    this.hideCashInfusionForm();
    this.convertingFromRecurringId = null;
    if (this.lastFocusedElement && document.contains(this.lastFocusedElement)) {
      this.lastFocusedElement.focus();
    }
    this.lastFocusedElement = null;
  }

  // Convert a recurring transaction to a debt - opens modal with pre-populated form
  showDebtFormFromRecurring(recurringTransaction) {
    if (!recurringTransaction) return;

    this.convertingFromRecurringId = recurringTransaction.id;

    this.showView();

    // The balance the user is about to type is TODAY's, and the snapshot reads
    // a debt's balance as of its first due date, subtracting every minimum
    // paid since. So the first due date is the series' next occurrence (its
    // scheduled date, on/after today), never the series' original start:
    // prefilling that subtracted a year of payments the lender had already
    // taken off the typed balance. With nothing left to come, today. The user
    // can still type an older date; that is their explicit choice.
    const today = Utils.formatDateString(new Date());
    const next = this.recurringManager.occurrenceOnOrAfter(
      recurringTransaction,
      today
    );
    const dueStartDate = next ? next.scheduled : today;
    // A capped series keeps only the payments it has left.
    let maxOccurrences = recurringTransaction.maxOccurrences || null;
    if (maxOccurrences) {
      maxOccurrences = Math.max(
        1,
        maxOccurrences -
          this.recurringManager.countOccurrencesBefore(
            recurringTransaction,
            Utils.parseDateString(dueStartDate)
          )
      );
    }

    // The balance typed here is today's, and the first due date's payment
    // comes off it — so the balance date is today, or yesterday when that
    // first payment is due today (the old series still pays everything
    // before it, as plain history).
    const dayBeforeFirstDue = this.getDateFromString(dueStartDate);
    dayBeforeFirstDue.setDate(dayBeforeFirstDue.getDate() - 1);
    const dayBeforeFirstDueString = Utils.formatDateString(dayBeforeFirstDue);
    const balanceAsOf =
      dayBeforeFirstDueString < today ? dayBeforeFirstDueString : today;

    const debtFromRecurring = {
      name: recurringTransaction.description || "",
      balance: "", // User must fill this in
      balanceAsOf,
      minPayment: recurringTransaction.amount || 0,
      recurrence: recurringTransaction.recurrence || "monthly",
      dueDay: this.extractDayFromDate(dueStartDate) || 1,
      dueStartDate,
      dueDayPattern: recurringTransaction.daySpecific ? recurringTransaction.daySpecificData : "",
      dueLastDay: recurringTransaction.lastDayOfMonth === true,
      interestRate: "", // User must fill this in
      businessDayAdjustment: recurringTransaction.businessDayAdjustment || "none",
      semiMonthlyDays: recurringTransaction.semiMonthlyDays || null,
      semiMonthlyLastDay: recurringTransaction.semiMonthlyLastDay || false,
      customInterval: recurringTransaction.customInterval || null,
      endDate: recurringTransaction.endDate || "",
      maxOccurrences,
    };

    this.showDebtForm(debtFromRecurring);

    // showDebtForm takes the due day from the first due date, which is the
    // CLAMPED day when that month is short (a series on the 31st next pays
    // Sep 30). Show the series' own day instead, so saveDebt keeps paying on
    // it rather than on the 30th forever.
    const anchorDay = this.extractDayFromDate(recurringTransaction.startDate);
    if (
      this.debtDueDayInput &&
      debtFromRecurring.recurrence === "monthly" &&
      !recurringTransaction.daySpecific &&
      !debtFromRecurring.dueLastDay &&
      anchorDay > Number(this.debtDueDayInput.value)
    ) {
      this.debtDueDayInput.value = anchorDay;
    }

    if (this.debtFormTitle) {
      this.debtFormTitle.textContent = "Convert to Debt";
    }

    // Focus on balance input since that's what user needs to fill in
    if (this.debtBalanceInput) {
      this.debtBalanceInput.focus();
    }
  }

  extractDayFromDate(dateString) {
    if (!dateString) return 1;
    const parts = dateString.split("-");
    if (parts.length === 3) {
      return parseInt(parts[2], 10) || 1;
    }
    return 1;
  }

  refresh() {
    const today = new Date();
    const viewYear =
      typeof this.currentViewYear === "number"
        ? this.currentViewYear
        : today.getFullYear();
    const viewMonth =
      typeof this.currentViewMonth === "number"
        ? this.currentViewMonth
        : today.getMonth();
    // The plan preview always projects WITH the extra payment (includeExtra =
    // true) so it shows the full snowball outcome, even when auto-generate is
    // off and no snowball transactions are materialized on the calendar. This
    // is intentional: the plan is advisory; the calendar reflects only what is
    // actually scheduled (auto-generate on, or the Generate button used).
    const projection = this.calculateSnowballProjection(viewYear, viewMonth, true);
    this.renderHero(projection);
    this.renderDebts();
    this.renderCashInfusions(projection);
    this.renderPlan(projection);
    this.loadSnowballSettings();
  }

  loadSnowballSettings() {
    const settings = this.store.getDebtSnowballSettings();
    if (this.snowballFloorInput) {
      this.snowballFloorInput.value = settings.dailyFloor || 0;
    }
    if (this.snowballExtraStartInput) {
      this.snowballExtraStartInput.value = settings.extraPaymentStartMonth || "";
    }
    if (this.snowballAutoCheckbox) {
      this.snowballAutoCheckbox.checked = settings.autoGenerate === true;
    }
  }

  populateDueDayPatternOptions() {
    if (!this.debtDueDayPatternInput) return;
    if (this.debtDueDayPatternInput.options.length > 0) return;
    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = "Same day each month";
    this.debtDueDayPatternInput.appendChild(defaultOption);
    this.daySpecificOptions.forEach((option) => {
      const optionElement = document.createElement("option");
      optionElement.value = option.value;
      optionElement.textContent = option.label;
      this.debtDueDayPatternInput.appendChild(optionElement);
    });
  }

  updateDebtRecurrenceOptions() {
    if (!this.debtRecurrenceInput || !this.debtAdvancedOptions) return;
    const recurrenceType = this.debtRecurrenceInput.value || "monthly";
    this.debtAdvancedOptions.innerHTML = "";
    if (this.debtEndConditionOptions) {
      this.debtEndConditionOptions.innerHTML = "";
    }

    if (recurrenceType === "monthly") {
      this.toggleMonthlyFields(true);
    } else {
      this.toggleMonthlyFields(false);
    }

    if (recurrenceType === "once") {
      this.debtAdvancedOptions.style.display = "none";
      if (this.debtEndConditionOptions) {
        this.debtEndConditionOptions.style.display = "none";
      }
      return;
    }

    this.debtAdvancedOptions.style.display = "block";
    if (recurrenceType === "semi-monthly") {
      Utils.buildSemiMonthlyOptions(this.debtAdvancedOptions, 'debt');
    } else if (recurrenceType === "custom") {
      Utils.buildCustomIntervalOptions(this.debtAdvancedOptions, 'debt');
    }
    Utils.buildBusinessDayOptions(this.debtAdvancedOptions, 'debt');
    if (this.debtEndConditionOptions) {
      this.debtEndConditionOptions.style.display = "block";
      Utils.buildEndConditionOptions(this.debtEndConditionOptions, 'debt');
    } else {
      Utils.buildEndConditionOptions(this.debtAdvancedOptions, 'debt');
    }
  }

  toggleMonthlyFields(show) {
    const display = show ? "" : "none";
    const dueDayLabel = document.querySelector('label[for="debtDueDay"]');
    const dueDayPatternLabel = document.querySelector(
      'label[for="debtDueDayPattern"]'
    );
    if (dueDayLabel) dueDayLabel.style.display = display;
    if (this.debtDueDayInput) this.debtDueDayInput.style.display = display;
    if (dueDayPatternLabel) dueDayPatternLabel.style.display = display;
    if (this.debtDueDayPatternInput) {
      this.debtDueDayPatternInput.style.display = display;
    }
  }

  syncDueDayFromStartDate() {
    if (this.isSyncingDueDate) return;
    if (!this.debtStartDateInput || !this.debtDueDayInput) return;
    const dateValue = this.debtStartDateInput.value;
    if (!dateValue) return;
    const parts = dateValue.split("-");
    if (parts.length !== 3) return;
    const day = parseInt(parts[2], 10);
    if (isNaN(day)) return;
    this.isSyncingDueDate = true;
    this.debtDueDayInput.value = day;
    this.isSyncingDueDate = false;
  }

  syncStartDateFromDueDay() {
    if (this.isSyncingDueDate) return;
    if (!this.debtStartDateInput || !this.debtDueDayInput) return;
    const dueDay = parseInt(this.debtDueDayInput.value, 10);
    if (isNaN(dueDay) || dueDay < 1 || dueDay > 31) return;
    const baseDate =
      this.debtStartDateInput.value || Utils.formatDateString(new Date());
    const parts = baseDate.split("-");
    if (parts.length !== 3) return;
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    if (!year || !month) return;
    const lastDay = new Date(year, month, 0).getDate();
    const clampedDay = Math.min(Math.max(dueDay, 1), lastDay);
    const newDate = `${parts[0]}-${parts[1]}-${String(clampedDay).padStart(
      2,
      "0"
    )}`;
    this.isSyncingDueDate = true;
    this.debtStartDateInput.value = newDate;
    this.isSyncingDueDate = false;
  }

  isValidDateString(dateString) {
    if (!dateString || typeof dateString !== "string") return false;
    const parts = dateString.split("-");
    if (parts.length !== 3) return false;
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const day = Number(parts[2]);
    if (!year || !month || !day) return false;
    const date = new Date(year, month - 1, day);
    return (
      date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
    );
  }

  getDayFromDateString(dateString) {
    if (!this.isValidDateString(dateString)) return null;
    const parts = dateString.split("-");
    return Number(parts[2]);
  }

  replaceDayInDateString(dateString, day) {
    if (!this.isValidDateString(dateString)) {
      return dateString;
    }
    const parts = dateString.split("-");
    const year = Number(parts[0]);
    const month = Number(parts[1]);
    const lastDay = new Date(year, month, 0).getDate();
    const clampedDay = Math.min(Math.max(Number(day) || 1, 1), lastDay);
    return `${parts[0]}-${parts[1]}-${String(clampedDay).padStart(2, "0")}`;
  }

  getDebtStartDateValue(debt) {
    const candidate = debt?.dueStartDate;
    if (this.isValidDateString(candidate)) {
      return candidate;
    }
    const now = new Date();
    const today = Utils.formatDateString(now);
    // Anchor the day-of-month to the CURRENT month (not January) when a debt
    // has no explicit start date. A January anchor would back-date the
    // minimum-payment recurrence and fabricate months of "paid" history for
    // legacy or imported debts.
    const monthStart = Utils.formatDateString(
      new Date(now.getFullYear(), now.getMonth(), 1)
    );
    if (!debt) return today;
    const recurrence = debt.recurrence || "monthly";
    if (recurrence === "monthly" && typeof debt.dueDay === "number") {
      return this.replaceDayInDateString(monthStart, debt.dueDay);
    }
    if (
      recurrence === "semi-monthly" &&
      Array.isArray(debt.semiMonthlyDays) &&
      debt.semiMonthlyDays.length
    ) {
      return this.replaceDayInDateString(monthStart, debt.semiMonthlyDays[0]);
    }
    return today;
  }

  getDefaultStartDate(debt) {
    return this.getDebtStartDateValue(debt);
  }

  populateDebtAdvancedOptions(debt) {
    if (!this.debtRecurrenceInput || !this.debtAdvancedOptions) return;
    const recurrence = this.debtRecurrenceInput.value || "monthly";
    if (recurrence === "once") return;

    if (recurrence === "semi-monthly") {
      const firstDay = document.getElementById("debtSemiMonthlyFirstDay");
      const secondDay = document.getElementById("debtSemiMonthlySecondDay");
      if (firstDay && secondDay && Array.isArray(debt?.semiMonthlyDays)) {
        firstDay.value = debt.semiMonthlyDays[0] || 1;
        if (debt.semiMonthlyLastDay === true) {
          secondDay.value = "last";
        } else {
          secondDay.value = debt.semiMonthlyDays[1] || 15;
        }
      }
    }

    if (recurrence === "custom") {
      const intervalValue = document.getElementById("debtCustomIntervalValue");
      const intervalUnit = document.getElementById("debtCustomIntervalUnit");
      if (intervalValue && intervalUnit && debt?.customInterval) {
        intervalValue.value = debt.customInterval.value || 1;
        intervalUnit.value = debt.customInterval.unit || "days";
      }
    }

    const businessDayAdjustment = document.getElementById(
      "debtBusinessDayAdjustment"
    );
    if (businessDayAdjustment) {
      businessDayAdjustment.value = debt?.businessDayAdjustment || "none";
    }

    const endConditionNone = document.getElementById("debtEndConditionNone");
    const endConditionDate = document.getElementById("debtEndConditionDate");
    const endConditionOccurrence = document.getElementById(
      "debtEndConditionOccurrence"
    );
    const endDateInput = document.getElementById("debtEndDate");
    const maxOccurrencesInput = document.getElementById("debtMaxOccurrences");

    if (debt?.endDate && endConditionDate && endDateInput) {
      endConditionDate.checked = true;
      endDateInput.disabled = false;
      endDateInput.value = debt.endDate;
      if (maxOccurrencesInput) maxOccurrencesInput.disabled = true;
    } else if (debt?.maxOccurrences && endConditionOccurrence && maxOccurrencesInput) {
      endConditionOccurrence.checked = true;
      maxOccurrencesInput.disabled = false;
      maxOccurrencesInput.value = debt.maxOccurrences;
      if (endDateInput) endDateInput.disabled = true;
    } else if (endConditionNone) {
      endConditionNone.checked = true;
      if (endDateInput) endDateInput.disabled = true;
      if (maxOccurrencesInput) maxOccurrencesInput.disabled = true;
    }
  }

  collectDebtAdvancedOptions(recurrence) {
    const options = {
      businessDayAdjustment: "none",
      endDate: "",
      maxOccurrences: null,
      semiMonthlyDays: null,
      semiMonthlyLastDay: false,
      customInterval: null,
    };

    if (recurrence === "semi-monthly") {
      const firstDay = document.getElementById("debtSemiMonthlyFirstDay");
      const secondDay = document.getElementById("debtSemiMonthlySecondDay");
      if (firstDay && secondDay) {
        const days = [];
        days.push(parseInt(firstDay.value, 10));
        if (secondDay.value === "last") {
          options.semiMonthlyLastDay = true;
          days.push(31);
        } else {
          days.push(parseInt(secondDay.value, 10));
        }
        options.semiMonthlyDays = days;
      }
    }

    if (recurrence === "custom") {
      const intervalValue = document.getElementById("debtCustomIntervalValue");
      const intervalUnit = document.getElementById("debtCustomIntervalUnit");
      if (intervalValue && intervalUnit) {
        options.customInterval = {
          value: parseInt(intervalValue.value, 10),
          unit: intervalUnit.value,
        };
      }
    }

    const businessDayAdjustment = document.getElementById(
      "debtBusinessDayAdjustment"
    );
    if (businessDayAdjustment) {
      options.businessDayAdjustment = businessDayAdjustment.value;
    }

    const endConditionRadios = document.querySelectorAll(
      'input[name="debtEndCondition"]'
    );
    for (const radio of endConditionRadios) {
      if (!radio.checked) continue;
      if (radio.value === "date") {
        const endDate = document.getElementById("debtEndDate");
        if (endDate && endDate.value) {
          options.endDate = endDate.value;
        }
      } else if (radio.value === "occurrence") {
        const maxOccurrences = document.getElementById("debtMaxOccurrences");
        if (maxOccurrences) {
          const parsed = parseInt(maxOccurrences.value, 10);
          if (!isNaN(parsed) && parsed > 0) {
            options.maxOccurrences = parsed;
          }
        }
      }
      break;
    }

    return options;
  }

  showDebtForm(debt = null) {
    if (!this.debtForm) return;
    this.populateDueDayPatternOptions();
    this.debtForm.style.display = "block";
    this.editingDebtId = debt ? debt.id : null;
    if (this.debtFormTitle) {
      this.debtFormTitle.textContent = debt ? "Edit Debt" : "Add Debt";
    }
    if (this.debtNameInput) {
      this.debtNameInput.value = debt?.name || "";
      this.debtNameInput.focus();
    }
    if (this.debtBalanceInput) {
      this.debtBalanceInput.value =
        debt && typeof debt.balance === "number" ? debt.balance : "";
    }
    // A prefilled debt that is not saved yet (Convert to Debt) brings its own
    // default balance date; everything else defaults to today.
    this._balanceAsOfTouched = false;
    this._balanceAsOfDefault =
      debt && !debt.id && this._strictDayString(debt.balanceAsOf)
        ? debt.balanceAsOf
        : null;
    if (this.debtBalanceAsOfInput) {
      this.debtBalanceAsOfInput.max = Utils.formatDateString(new Date());
      this.debtBalanceAsOfInput.value = this._expectedBalanceAsOf(
        debt && typeof debt.balance === "number" ? debt.balance : NaN
      );
    }
    if (this.debtMinPaymentInput) {
      this.debtMinPaymentInput.value =
        debt && typeof debt.minPayment === "number" ? debt.minPayment : "";
    }
    if (this.debtRecurrenceInput) {
      this.debtRecurrenceInput.value = debt?.recurrence || "monthly";
    }
    if (this.debtStartDateInput) {
      this.debtStartDateInput.value = this.getDefaultStartDate(debt);
    }
    if (this.debtDueDayInput) {
      this.debtDueDayInput.value =
        debt && typeof debt.dueDay === "number" ? debt.dueDay : 1;
    }
    if (this.debtDueDayPatternInput) {
      this.debtDueDayPatternInput.value =
        debt && typeof debt.dueDayPattern === "string" ? debt.dueDayPattern : "";
    }
    if (this.debtInterestInput) {
      this.debtInterestInput.value =
        debt && typeof debt.interestRate === "number"
          ? debt.interestRate
          : "";
    }
    if (this.debtPayoffPriorityInput) {
      this.debtPayoffPriorityInput.value =
        debt && Number.isInteger(debt.payoffPriority) ? debt.payoffPriority : "";
    }
    if (!debt || debt.dueStartDate) {
      this.syncDueDayFromStartDate();
    }
    // The start date only carries the clamped day (a last-day debt starting
    // in June reads 30), so a re-save from it would quietly turn "last day"
    // into "the 30th". Show 31, which saveDebt reads back as last day.
    if (
      debt &&
      debt.dueLastDay === true &&
      (debt.recurrence || "monthly") === "monthly" &&
      this.debtDueDayInput
    ) {
      this.debtDueDayInput.value = 31;
    }
    this.updateDebtRecurrenceOptions();
    this.populateDebtAdvancedOptions(debt);
  }

  hideDebtForm() {
    if (!this.debtForm) return;
    this.debtForm.style.display = "none";
    this.editingDebtId = null;
    this.convertingFromRecurringId = null; // Clear conversion tracking
    if (this.debtNameInput) this.debtNameInput.value = "";
    if (this.debtBalanceInput) this.debtBalanceInput.value = "";
    if (this.debtBalanceAsOfInput) this.debtBalanceAsOfInput.value = "";
    this._balanceAsOfTouched = false;
    this._balanceAsOfDefault = null;
    if (this.debtMinPaymentInput) this.debtMinPaymentInput.value = "";
    if (this.debtRecurrenceInput) this.debtRecurrenceInput.value = "monthly";
    if (this.debtStartDateInput) this.debtStartDateInput.value = "";
    if (this.debtDueDayInput) this.debtDueDayInput.value = 1;
    if (this.debtDueDayPatternInput) this.debtDueDayPatternInput.value = "";
    if (this.debtInterestInput) this.debtInterestInput.value = "";
    if (this.debtPayoffPriorityInput) this.debtPayoffPriorityInput.value = "";
    if (this.debtAdvancedOptions) {
      this.debtAdvancedOptions.innerHTML = "";
      this.debtAdvancedOptions.style.display = "none";
    }
    if (this.debtEndConditionOptions) {
      this.debtEndConditionOptions.innerHTML = "";
      this.debtEndConditionOptions.style.display = "none";
    }
  }

  // A strict "YYYY-MM-DD" naming a real day, or null (the store's rule; the
  // snapshot compares these as strings).
  _strictDayString(value) {
    return typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      this.isValidDateString(value)
      ? value
      : null;
  }

  // What "Balance as of" reads when the user has not set it: the debt's own
  // date while the balance is the stored one — blank for a debt saved before
  // the field, which keeps that debt's meaning — and otherwise the form's
  // default, today (Convert to Debt: see showDebtFormFromRecurring). So
  // changing the balance re-stamps the date, and changing it back restores
  // it. Derived from the stored debt, not from form state, so saveDebt applies
  // the same rule with or without the live listener.
  _expectedBalanceAsOf(balance) {
    const today = Utils.formatDateString(new Date());
    const preset = this._strictDayString(this._balanceAsOfDefault);
    const fallback = preset && preset <= today ? preset : today;
    const stored = this.editingDebtId
      ? this.store.getDebts().find((d) => d.id === this.editingDebtId)
      : null;
    if (!stored) return fallback;
    const cents = (value) => Math.round(Number(value) * 100) / 100;
    if (!Number.isFinite(balance) || cents(balance) !== cents(stored.balance)) {
      return fallback;
    }
    return this._strictDayString(stored.balanceAsOf) || "";
  }

  saveDebt() {
    const name = this.debtNameInput?.value.trim();
    const balance = parseFloat(this.debtBalanceInput?.value || "0");
    const minPayment = parseFloat(this.debtMinPaymentInput?.value || "0");
    const recurrence = this.debtRecurrenceInput?.value || "monthly";
    const startDateInput = this.debtStartDateInput?.value || "";
    const dueDayInput = parseInt(this.debtDueDayInput?.value || "1", 10);
    const dueDayPatternInput = this.debtDueDayPatternInput?.value || "";
    const interestRate = parseFloat(this.debtInterestInput?.value || "0");
    const priorityInput = (this.debtPayoffPriorityInput?.value || "").trim();
    const payoffPriority = priorityInput === "" ? null : Number(priorityInput);
    const advancedOptions = this.collectDebtAdvancedOptions(recurrence);
    const dueDayPattern =
      recurrence === "monthly" ? dueDayPatternInput : "";
    if (!this.isValidDateString(startDateInput)) {
      Utils.showNotification("Please enter a valid start date", "error");
      return;
    }
    let normalizedStartDate = startDateInput;
    if (recurrence === "monthly" && !dueDayPattern) {
      if (isNaN(dueDayInput) || dueDayInput < 1 || dueDayInput > 31) {
        Utils.showNotification("Due day must be between 1 and 31", "error");
        return;
      }
      normalizedStartDate = this.replaceDayInDateString(
        startDateInput,
        dueDayInput
      );
    }
    const startDay = this.getDayFromDateString(normalizedStartDate);
    const dueDay = !isNaN(startDay) ? startDay : 1;
    // "Last day of the month" is decided HERE, from the due day the user
    // typed, because it cannot be recovered from the start date afterwards: a
    // due day of 30 with a first due date in June and one of 31 both start on
    // Jun 30. A 31, or a day the first due month is too short for (a 30 in
    // February), means the last day; anything else is that day every month.
    const dueLastDay =
      recurrence === "monthly" &&
      !dueDayPattern &&
      (dueDayInput >= 31 || dueDayInput > dueDay);

    if (!name) {
      Utils.showNotification("Please enter a debt name", "error");
      return;
    }
    // Reject ±Infinity too ("1e999" survives a number input's sanitization):
    // an infinite balance persists as null and reloads as 0, so the debt reads
    // as paid off. Same idiom as the transaction amount guards.
    if (!Number.isFinite(balance) || balance < 0) {
      Utils.showNotification("Please enter a valid balance", "error");
      return;
    }
    if (!Number.isFinite(minPayment) || minPayment < 0) {
      Utils.showNotification("Please enter a valid minimum payment", "error");
      return;
    }
    if (!Number.isFinite(interestRate) || interestRate < 0) {
      Utils.showNotification("Please enter a valid interest rate", "error");
      return;
    }
    // The balance date: what the form would show for this balance unless the
    // user set it (see _expectedBalanceAsOf). null = a debt saved before the
    // field whose balance was not changed.
    // The input still showing what the form opened with (no live listener ran)
    // is not the user's choice either.
    const expectedAsOf = this._expectedBalanceAsOf(balance);
    const storedDebt = this.editingDebtId
      ? this.store.getDebts().find((d) => d.id === this.editingDebtId)
      : null;
    const openedAsOf = this._expectedBalanceAsOf(
      storedDebt ? Number(storedDebt.balance) : NaN
    );
    const typedAsOf = this.debtBalanceAsOfInput
      ? String(this.debtBalanceAsOfInput.value || "").trim()
      : null;
    let balanceAsOf = expectedAsOf || null;
    if (
      typedAsOf !== null &&
      (this._balanceAsOfTouched === true ||
        (typedAsOf !== expectedAsOf && typedAsOf !== openedAsOf))
    ) {
      if (!this._strictDayString(typedAsOf)) {
        Utils.showNotification("Please enter the date this balance is from", "error");
        return;
      }
      if (typedAsOf > Utils.formatDateString(new Date())) {
        Utils.showNotification("The balance date can't be after today", "error");
        return;
      }
      balanceAsOf = typedAsOf;
    }
    // A semi-monthly pair that shares a date in a 28-day February pays once
    // there (RecurringTransactionManager.semiMonthlyDaysError). A debt saved
    // before the rule keeps its pair until the days themselves are edited, so
    // an unrelated edit (a new balance) is never blocked by it.
    const semiMonthlyError = RecurringTransactionManager.semiMonthlyDaysError({
      recurrence,
      ...advancedOptions,
    });
    if (semiMonthlyError) {
      const stored = this.editingDebtId
        ? this.store.getDebts().find((d) => d.id === this.editingDebtId)
        : null;
      const unchanged =
        !!stored &&
        stored.recurrence === "semi-monthly" &&
        Array.isArray(stored.semiMonthlyDays) &&
        stored.semiMonthlyDays.map(Number).join() ===
          advancedOptions.semiMonthlyDays.map(Number).join() &&
        (stored.semiMonthlyLastDay === true) === (advancedOptions.semiMonthlyLastDay === true);
      if (!unchanged) {
        Utils.showNotification(semiMonthlyError, "error");
        return;
      }
    }
    if (
      payoffPriority !== null &&
      !(Number.isInteger(payoffPriority) && payoffPriority >= 1 && payoffPriority <= 99)
    ) {
      Utils.showNotification(
        "Payoff priority must be a whole number from 1 to 99",
        "error"
      );
      return;
    }

    if (this.editingDebtId) {
      const debt = this.store.getDebts().find((d) => d.id === this.editingDebtId);
      if (!debt) {
        Utils.showNotification("Debt not found", "error");
        return;
      }
      this.store.updateDebt(this.editingDebtId, {
        name,
        balance,
        balanceAsOf,
        minPayment,
        dueDay,
        dueDayPattern,
        dueLastDay,
        recurrence,
        dueStartDate: normalizedStartDate,
        ...advancedOptions,
        interestRate: Number.isFinite(interestRate) ? interestRate : 0,
        payoffPriority,
      });
      const updatedDebt = {
        ...debt,
        name,
        balance,
        balanceAsOf,
        minPayment,
        dueDay,
        dueDayPattern,
        dueLastDay,
        recurrence,
        dueStartDate: normalizedStartDate,
        ...advancedOptions,
        interestRate: Number.isFinite(interestRate) ? interestRate : 0,
        payoffPriority,
      };
      this.ensureMinimumPaymentRecurring(updatedDebt);
      Utils.showNotification("Debt updated");
    } else {
      const debt = {
        name,
        balance,
        balanceAsOf,
        minPayment,
        dueDay,
        dueDayPattern,
        dueLastDay,
        recurrence,
        dueStartDate: normalizedStartDate,
        ...advancedOptions,
        interestRate: Number.isFinite(interestRate) ? interestRate : 0,
        payoffPriority,
      };
      const debtId = this.store.addDebt(debt);
      const createdDebt = this.store.getDebts().find((d) => d.id === debtId);
      if (createdDebt) {
        this.ensureMinimumPaymentRecurring(createdDebt);
      }

      if (this.convertingFromRecurringId) {
        this.endConvertedSeries(
          this.convertingFromRecurringId,
          normalizedStartDate,
          debtId
        );
        this.convertingFromRecurringId = null;
        Utils.showNotification("Recurring transaction converted to debt");
      } else {
        Utils.showNotification("Debt added");
      }
    }
    this.hideDebtForm();
    this.refresh();
    this.onUpdate();
  }

  // Convert to Debt hands the old series' future to the debt's minimum
  // series. The old one is ENDED, not deleted: the payments already made stay
  // on the calendar as plain history, exactly as they were, and are not
  // debt-linked, so they never come off the balance the user just typed. It
  // ends before the new series' first payment, judged on the earlier of that
  // payment's scheduled and landing dates, so an occurrence pulled back
  // across the boundary by a business-day adjustment is never paid by both.
  // A series with nothing before that point has no history to keep and is
  // deleted, as before.
  endConvertedSeries(recurringId, firstDueDate, debtId) {
    const oldSeries = this.recurringManager.getRecurringTransactionById(recurringId);
    if (!oldSeries) return;
    let cutoff = firstDueDate;
    const debt = this.store.getDebts().find((d) => d.id === debtId);
    const minimumSeries = debt?.minRecurringId
      ? this.recurringManager.getRecurringTransactionById(debt.minRecurringId)
      : null;
    const first = minimumSeries
      ? this.recurringManager.occurrenceOnOrAfter(minimumSeries, minimumSeries.startDate)
      : null;
    if (first && first.landing < cutoff) cutoff = first.landing;
    if (typeof oldSeries.startDate !== "string" || oldSeries.startDate >= cutoff) {
      this.store.deleteRecurringTransaction(recurringId);
      this.recurringManager.invalidateCache();
      return;
    }
    this.recurringManager.endSeriesFrom(recurringId, cutoff);
  }

  editDebt(debtId) {
    const debt = this.store.getDebts().find((d) => d.id === debtId);
    if (!debt) {
      Utils.showNotification("Debt not found", "error");
      return;
    }
    this.showDebtForm(debt);
  }

  async deleteDebt(debtId) {
    const debt = this.store.getDebts().find((d) => d.id === debtId);
    if (!debt) {
      Utils.showNotification("Debt not found", "error");
      return;
    }
    const shouldDelete = await Utils.showModalConfirm(
      `Delete debt "${debt.name}"?`,
      "Delete Debt",
      { confirmText: "Delete", cancelText: "Cancel" }
    );
    if (!shouldDelete) {
      return;
    }
    if (debt.minRecurringId) {
      this.store.deleteRecurringTransaction(debt.minRecurringId);
      this.recurringManager.invalidateCache();
    }
    this.store.deleteDebt(debtId);
    Utils.showNotification("Debt deleted");
    this.refresh();
    this.onUpdate();
  }

  setCurrentViewMonth(year, month) {
    this.currentViewYear = year;
    this.currentViewMonth = month;
  }


  saveSnowballSettings() {
    const dailyFloor = parseFloat(this.snowballFloorInput?.value || "0");
    const autoGenerate = this.snowballAutoCheckbox?.checked === true;
    const extraPaymentStartMonth = (
      this.snowballExtraStartInput?.value || ""
    ).trim();
    if (!Number.isFinite(dailyFloor) || dailyFloor < 0) {
      Utils.showNotification("Minimum daily cashflow must be 0 or greater", "error");
      return;
    }
    if (
      extraPaymentStartMonth &&
      !/^\d{4}-\d{2}$/.test(extraPaymentStartMonth)
    ) {
      Utils.showNotification("Invalid floor start month", "error");
      return;
    }
    this.store.setDebtSnowballSettings({
      dailyFloor,
      extraPaymentStartMonth,
      autoGenerate,
    });
    Utils.showNotification("Snowball settings saved");
    this.refresh();
    this.onUpdate();
  }

  generateSnowballForCurrentMonth(force) {
    const today = new Date();
    const snowballAdded = this.ensureSnowballPaymentForMonth(
      today.getFullYear(),
      today.getMonth(),
      force,
      { silent: true }
    );
    if (snowballAdded) {
      Utils.showNotification("Snowball payment generated");
      this.refresh();
      this.onUpdate();
    } else if (force) {
      Utils.showNotification("No snowball payment generated", "error");
    }
  }

  ensureSnowballPaymentForMonth(year, month, force = false, opts = {}) {
    const settings = this.store.getDebtSnowballSettings() || {};
    const autoGenerate = settings.autoGenerate === true;
    const includeExtra = autoGenerate || force;

    // When materializing a forward window (ensureSnowballPaymentsForHorizon),
    // the caller supplies one shared projection and handles the view-month and
    // plan-render side effects once, so this per-month call runs silently.
    const sharedProjection = opts.projection || null;
    const silent = opts.silent === true;

    if (!silent) {
      this.setCurrentViewMonth(year, month);
    }
    const projection =
      sharedProjection ||
      this.calculateSnowballProjection(year, month, includeExtra);
    // End each debt's minimum-payment recurrence at its projected payoff so the
    // payment never expands past payoff on any surface (calendar, day modal,
    // balances, search, CSV). Persisted locally; rides the next real sync. With
    // a shared projection the caller has already synced end dates once for the
    // whole window, so skip the redundant per-month sync.
    if (!sharedProjection) {
      if (this.syncMinimumPaymentEndDates(projection.payoffByDebtId)) {
        this.store.saveData(false);
      }
    }
    const today = new Date();
    const currentIndex = this.getMonthIndex(today.getFullYear(), today.getMonth());
    const viewIndex = this.getMonthIndex(year, month);
    const allowMutation = force || viewIndex >= currentIndex;
    const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
    let changed = false;
    let snowballAdded = false;

    if (
      allowMutation &&
      this.prunePaidOffDebtMinimumPayments(year, month, projection.payoffByDebtId)
    ) {
      changed = true;
    }

    const monthInfo = projection.monthTargets?.[monthKey] || {};
    const minPaidByDebtId = monthInfo.minPaidByDebtId || {};
    // Floor model: a debt is paid off in full on the exact day the projected
    // checking surplus above the floor can cover it (lumpSumDateByDebtId), which
    // is independent of the debt's due date. Most months have no payoff; a payoff
    // month has one entry per cleared debt.
    const lumpSumPaidByDebtId = monthInfo.lumpSumPaidByDebtId || {};
    const lumpSumDateByDebtId = monthInfo.lumpSumDateByDebtId || {};

    if (allowMutation) {
      if (this.adjustMinimumPaymentTransactions(year, month, minPaidByDebtId)) {
        changed = true;
      }

      const expectedSnowballPayments = [];
      if (includeExtra) {
        const debtsById = new Map(
          this.store.getDebts().map((debt) => [debt.id, debt])
        );
        Object.keys(lumpSumPaidByDebtId).forEach((debtId) => {
          const amount = Number(lumpSumPaidByDebtId[debtId]) || 0;
          if (amount <= 0) {
            return;
          }
          const debt = debtsById.get(debtId);
          if (!debt) {
            return;
          }
          // Place the payoff on the availability date the projection computed,
          // not the debt's due date.
          const dueDateString = lumpSumDateByDebtId[debtId] || null;
          if (!dueDateString) {
            return;
          }
          expectedSnowballPayments.push({
            debtId,
            amount,
            dateString: dueDateString,
            debtName: debt.name,
          });
        });
      }

      const syncResult = this.syncSnowballTransactionsForMonth(
        year,
        month,
        monthKey,
        expectedSnowballPayments,
        includeExtra,
        force === true
      );
      if (syncResult.changed) {
        changed = true;
      }
      if (syncResult.snowballAdded) {
        snowballAdded = true;
      }
      if (changed || snowballAdded) {
        // Single save point for everything this pass touched (adjusted
        // minimums, pruned/added snowball rows). force = the explicit
        // Generate button → user-grade save that schedules a cloud push;
        // routine render-time maintenance saves quiet and rides the next
        // real sync instead of pushing on mere navigation.
        this.store.saveData(force === true);
      }
    }

    if (!silent) {
      this.renderPlan();
    }
    return snowballAdded;
  }

  // Materialize snowball payments and minimum-payment adjustments for the viewed
  // month AND the forward window that the balance walk spans, anchored at the
  // current real month. Forward day balances (CalculationService projects +6
  // months) and the today-anchored 30-day Minimum read materialized
  // transactions, so without this the displayed Minimum would change just by
  // navigating. One projection drives every month in the window.
  ensureSnowballPaymentsForHorizon(viewYear, viewMonth, monthsAhead = SNOWBALL_FORWARD_HORIZON) {
    const settings = this.store.getDebtSnowballSettings() || {};
    const includeExtra = settings.autoGenerate === true;

    const today = new Date();
    const currentIndex = this.getMonthIndex(today.getFullYear(), today.getMonth());
    const viewIndex = this.getMonthIndex(viewYear, viewMonth);
    // Always start at the current real month so the today-anchored Minimum is
    // stable; extend through the forward span of whichever month is later
    // (viewed or current). Past months are never mutated (allowMutation guards
    // inside ensureSnowballPaymentForMonth), so a past view collapses to the
    // current-month-forward window.
    const startIndex = currentIndex;
    const endIndex = Math.max(viewIndex, currentIndex) + monthsAhead;

    this.setCurrentViewMonth(viewYear, viewMonth);
    // Put every minimum series back on its debt's schedule first, so the
    // projection below pays each minimum on the day the calendar does.
    if (this.reconcileMinimumSeriesSchedules()) {
      this.recurringManager.invalidateCache();
      this.store.saveData(false);
    }
    // Self-heal stranded/duplicate minimum-payment instances before the
    // projection reads "paid so far" or materializes anything, so balances and
    // payoff dates are computed from a clean set.
    if (this.cleanupOrphanedDebtMinimums()) {
      this.recurringManager.invalidateCache();
      this.store.saveData(false);
    }
    const project = () =>
      this.calculateSnowballProjection(viewYear, viewMonth, includeExtra, {
        captureThroughIndex: endIndex,
      });
    let projection = project();
    // Sync minimum-payment end dates for the whole window before materializing
    // individual months (each month then skips the redundant sync), and iterate
    // until they are stable. The projection expanded the horizon under the OLD
    // endDates, and it seeds itself from the rows those endDates admit (a
    // later endDate can re-admit a past minimum), so a sync that MOVES an
    // endDate leaves the projection describing a calendar that no longer
    // exists: a payoff that moved later found no row in its new final month
    // to trim, and updateMonthlyBalances then expanded it at the FULL minimum
    // — the plan paid a partial one, the first render a full one, and only the
    // next render agreed. So each sync that changes something re-expands the
    // window and re-projects. Bounded at three projections: the loop only runs
    // at all when an endDate moved, and a sync after the last projection is
    // kept (and swept) exactly as before, so the worst case is today's.
    const MAX_PROJECTIONS = 3;
    let endDatesChanged = false;
    for (let pass = 1; ; pass++) {
      if (!this.syncMinimumPaymentEndDates(projection.payoffByDebtId)) break;
      endDatesChanged = true;
      // Sweep AGAIN, because that sync just moved the goalposts. The cleanup
      // above ran against the PREVIOUS endDates; tightening a series to its
      // projected payoff puts every already-materialized instance beyond the
      // new payoff out of window, and nothing else would remove them until the
      // next render. One extra idempotent pass keeps phantom minimums off the
      // calendar.
      if (this.cleanupOrphanedDebtMinimums()) {
        this.recurringManager.invalidateCache();
      }
      if (pass >= MAX_PROJECTIONS) break;
      this.recurringManager.invalidateCache();
      // From the month BEFORE the window: an occurrence scheduled there can
      // land inside it after a business-day adjustment.
      for (let idx = startIndex - 1; idx <= endIndex; idx++) {
        this.recurringManager.applyRecurringTransactions(
          Math.floor(idx / 12),
          idx % 12
        );
      }
      projection = project();
    }
    if (endDatesChanged) {
      this.store.saveData(false);
    }
    // Capture the exact payoff days from the final projection so the calendar
    // can flag them at a glance.
    this._payoffDates = this.buildPayoffDateSet(projection.payoffByDebtId);

    let snowballAdded = false;
    const horizonMonths = new Set();
    for (let idx = startIndex; idx <= endIndex; idx++) {
      const y = Math.floor(idx / 12);
      const m = idx % 12;
      horizonMonths.add(`${y}-${String(m + 1).padStart(2, "0")}`);
      if (
        this.ensureSnowballPaymentForMonth(y, m, false, {
          projection,
          silent: true,
        })
      ) {
        snowballAdded = true;
      }
    }

    // Sweep future snowballGenerated rows whose snowballMonth fell outside the
    // reconciled [startIndex..endIndex] horizon (e.g. materialized when viewing
    // a later month before autoGenerate was turned off or a payoff moved earlier).
    const projectionStartString = Utils.formatDateString(
      new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
    );
    const transactions = this.store.getTransactions();
    let sweptOutOfHorizon = false;
    Object.keys(transactions).forEach((dateKey) => {
      if (dateKey < projectionStartString) return;
      const list = transactions[dateKey];
      if (!Array.isArray(list)) return;
      const filtered = list.filter((t) => {
        if (!t || t.snowballGenerated !== true) return true;
        if (horizonMonths.has(t.snowballMonth)) return true;
        if (!includeExtra && t.snowballForced === true) return true;
        this.store.trackDeletedTransaction(t.id);
        sweptOutOfHorizon = true;
        return false;
      });
      if (filtered.length !== list.length) {
        if (filtered.length === 0) {
          delete transactions[dateKey];
        } else {
          transactions[dateKey] = filtered;
        }
      }
    });
    if (sweptOutOfHorizon) {
      this.store.saveData(false);
    }

    // Render the plan once, for the viewed month, from the shared projection —
    // but only when that projection IS the plan. With auto-generate off it is
    // the minimums-only projection (includeExtra = false), while the hero, the
    // infusion list and the plan list all belong to refresh()'s advisory
    // full-snowball projection (includeExtra = true). refresh() already runs
    // on every path that changes the panel's inputs (showView, saveDebt,
    // settings, infusions, cloud sync), so re-rendering the list here only
    // overwrote it with a plan that contradicted the hero above it.
    if (includeExtra) {
      this.renderPlan(projection);
    }
    return snowballAdded;
  }
}

window.DebtSnowballUI = DebtSnowballUI;
