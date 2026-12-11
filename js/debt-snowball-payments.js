// DebtSnowballUI — minimum-payment recurring maintenance and snowball
// transaction sync: creating/ending the per-debt minimum series at payoff,
// pruning paid-off minimums, healing orphaned/stranded modified instances,
// auto-adjusting minimum amounts, and materializing snowball payment rows.
// Prototype companion of DebtSnowballUI (class declared in debt-snowball.js);
// no build step — loaded as a plain script after the class file and before
// app.js (see index.html).

Object.assign(DebtSnowballUI.prototype, {

  ensureMinimumPaymentRecurring(debt) {
    if (!debt || !debt.id) return;
    const recurringUpdates = this.buildDebtRecurringTransaction(debt);
    if (debt.minRecurringId) {
      const updated = this.store.updateRecurringTransaction(
        debt.minRecurringId,
        recurringUpdates
      );
      if (updated) {
        this.recurringManager.invalidateCache();
        return;
      }
    }
    const recurringTransaction = {
      ...recurringUpdates,
      id: Utils.generateUniqueId(),
    };
    const recurringId = this.store.addRecurringTransaction(recurringTransaction);
    this.store.updateDebt(debt.id, { minRecurringId: recurringId });
    this.recurringManager.invalidateCache();
  },

  // Bring each debt's minimum-payment series back onto one schedule with the
  // debt record. The projection (and the payoff endDate) schedule minimums
  // from buildDebtRecurringTransaction(debt), while the calendar expands the
  // stored series — so any drift between the two makes the snowball pay a
  // minimum on a different day than the calendar does, and its floor check
  // reads checking on the wrong side of that payment. Every current writer
  // keeps them identical (saveDebt rewrites the series from the debt), but
  // data from older builds may not.
  //
  // A series whose only difference is its start date adopts that start into
  // the debt, keeping the day the calendar pays on (it is what the user
  // reconciled against the bank) and never moving an existing series' start,
  // which would push its paid history outside the window for
  // cleanupOrphanedDebtMinimums. Any other schedule field is rewritten from
  // the debt, the source of truth. Quiet maintenance: mutates in place and
  // returns whether anything changed; the caller saves and drops the cache.
  reconcileMinimumSeriesSchedules() {
    const recurrings = this.store.getRecurringTransactions();
    const scheduleKeys = (recurrence) => {
      const keys = ["startDate", "recurrence", "businessDayAdjustment"];
      if (recurrence === "monthly") {
        keys.push("daySpecific", "daySpecificData", "lastDayOfMonth");
      } else if (recurrence === "semi-monthly") {
        keys.push("semiMonthlyDays", "semiMonthlyLastDay");
      } else if (recurrence === "custom") {
        keys.push("customInterval");
      }
      return keys;
    };
    // The value each key has for EXPANSION purposes, so an absent flag and a
    // false one (or "none" and no adjustment) compare equal.
    const scheduleValue = (rt, key) => {
      const v = rt[key];
      switch (key) {
        case "daySpecific":
        case "lastDayOfMonth":
        case "semiMonthlyLastDay":
          return v === true;
        case "daySpecificData":
          return rt.daySpecific === true && typeof v === "string" ? v : null;
        case "businessDayAdjustment":
          return typeof v === "string" && v && v !== "none" ? v : "none";
        case "semiMonthlyDays":
          return Array.isArray(v) ? v.map((d) => Number(d)).join(",") : null;
        case "customInterval":
          return v && typeof v === "object"
            ? `${Number(v.value)}:${v.unit}`
            : null;
        default:
          return typeof v === "string" ? v : null;
      }
    };
    const diffKeys = (rt, template) =>
      scheduleKeys(template.recurrence).filter(
        (key) => scheduleValue(rt, key) !== scheduleValue(template, key)
      );

    let changed = false;
    const now = new Date().toISOString();
    this.store.getDebts().forEach((debt) => {
      if (!debt || !debt.minRecurringId) return;
      const rt = recurrings.find((r) => r && r.id === debt.minRecurringId);
      if (!rt) return;
      let template = this.buildDebtRecurringTransaction(debt);
      // What the series PAYS and what it is CALLED come from the debt too.
      // saveDebt writes the debt and its series together, but they are two
      // rows, and the cloud merge keeps the newer copy of each on its own:
      // every payoff-date sync re-stamps the series, so a device that has not
      // yet pulled a debt edit can hold a stale series with the NEWER stamp.
      // The merge then pairs the edited debt with the old series — the new
      // minimum (or the new name) on the debt, the old one on the calendar.
      // The projection pays debt.minPayment while the calendar expanded
      // rt.amount; the monthly adjustment could only trim the difference off
      // the month's last payment, and only when the series was the larger of
      // the two, so each payment landed on a different amount than the plan
      // used, and the day one passed the calendar and the plan disagreed for
      // a render (TEST 158). A negative amount (a backup an older build
      // wrote, booked as INCOME by the expansion) is the same repair (TEST
      // 144). Adjusted instances are untouched: they are rows, not the
      // definition, and the adjust pass re-fits them to the new amount.
      const cents = (value) => Math.round((Number(value) || 0) * 100);
      if (
        !Number.isFinite(Number(rt.amount)) ||
        cents(rt.amount) !== cents(template.amount)
      ) {
        rt.amount = template.amount;
        rt._lastModified = now;
        changed = true;
      }
      ["description", "debtName"].forEach((key) => {
        if (rt[key] !== template[key]) {
          rt[key] = template[key];
          rt._lastModified = now;
          changed = true;
        }
      });
      let diff = diffKeys(rt, template);
      if (!diff.length) return;
      if (diff.includes("startDate") && this.isValidDateString(rt.startDate)) {
        debt.dueStartDate = rt.startDate;
        if (template.recurrence === "monthly" && !template.daySpecific) {
          // Take the series' own last-day flag with its start, or a legacy
          // debt would re-infer it from the new start date and move the
          // payment the calendar already makes.
          debt.dueLastDay = rt.lastDayOfMonth === true;
          const day = this.getDayFromDateString(rt.startDate);
          if (!debt.dueLastDay && typeof day === "number" && day >= 1) {
            debt.dueDay = day;
          }
        }
        debt._lastModified = now;
        changed = true;
        template = this.buildDebtRecurringTransaction(debt);
        diff = diffKeys(rt, template);
      }
      if (!diff.length) return;
      diff.forEach((key) => {
        rt[key] = template[key];
      });
      rt._lastModified = now;
      changed = true;
    });
    return changed;
  },

  buildDebtRecurringTransaction(debt) {
    const recurrence = debt.recurrence || "monthly";
    const startDate = this.getDebtStartDateValue(debt);
    const dueDayPattern =
      recurrence === "monthly" && typeof debt.dueDayPattern === "string"
        ? debt.dueDayPattern
        : "";
    const recurringTransaction = {
      startDate,
      amount: debt.minPayment,
      type: "expense",
      description: `Debt Payment: ${debt.name}`,
      recurrence,
      daySpecific: Boolean(dueDayPattern),
      daySpecificData: dueDayPattern || null,
      // "Due on the last day" comes from the debt's explicit dueLastDay, which
      // saveDebt records from the due day the user typed. Inferring it from
      // the start date (still the fallback for debts saved before the flag)
      // cannot tell a due day of 31 from one of 30 whose first due month
      // happens to have 30 days. Set explicitly on the series, never inferred
      // at expansion time, so a later due-day edit can never leave a stale
      // last-day flag behind.
      lastDayOfMonth:
        recurrence === "monthly" &&
        !dueDayPattern &&
        (typeof debt.dueLastDay === "boolean"
          ? debt.dueLastDay
          : Utils.isLastCalendarDayOfMonth(startDate)),
      semiMonthlyDays:
        recurrence === "semi-monthly" && Array.isArray(debt.semiMonthlyDays)
          ? [...debt.semiMonthlyDays]
          : null,
      semiMonthlyLastDay:
        recurrence === "semi-monthly" ? debt.semiMonthlyLastDay === true : null,
      customInterval:
        recurrence === "custom" && debt.customInterval
          ? { ...debt.customInterval }
          : null,
      businessDayAdjustment: debt.businessDayAdjustment || "none",
      endDate: debt.endDate || null,
      maxOccurrences:
        typeof debt.maxOccurrences === "number" && debt.maxOccurrences > 0
          ? debt.maxOccurrences
          : null,
      debtId: debt.id,
      debtRole: "minimum",
      debtName: debt.name,
    };
    return recurringTransaction;
  },

  // Resolve the LANDING (business-day-adjusted) date of a debt's last minimum
  // payment in its payoff month, the date the recurring endDate is set to.
  // endDate is judged on the landing date everywhere (the expansion's final
  // check, _outsideRecurrenceWindow, and the scheduled-date gates' slack in
  // RecurringTransactionManager.END_GATE_SLACK_DAYS), so the payment that
  // clears the debt is kept however it was adjusted, and the next one is not.
  //
  // Payoffs are recorded in the month the clearing payment LANDS in, so a
  // payment adjusted forward across the month end is already that later
  // month's in-month occurrence. When no minimum lands in the payoff month at
  // all (the debt clears from an infusion or a lump sum before any minimum
  // there), the bound is the payoff month's LAST day, never next month's
  // occurrence: that occurrence would sit inside the window after the debt is
  // paid, and the paid-off prune and re-expansion then fight over it, leaving
  // a phantom full-amount minimum after the payoff. Null only if the month
  // cannot be resolved.
  getMinimumPaymentPayoffDate(debt, payoffYear, payoffMonth) {
    const template = this.buildDebtRecurringTransaction(debt);
    template.id = template.id || debt.minRecurringId || debt.id || Utils.generateUniqueId();
    // Ignore any cap so the payoff-month occurrence is always resolvable.
    template.endDate = null;
    template.maxOccurrences = null;

    const inMonth = this.getRecurringOccurrencesForMonth(
      template,
      payoffYear,
      payoffMonth
    );
    if (inMonth.length) {
      return inMonth[inMonth.length - 1].dateString;
    }
    const lastDay = new Date(payoffYear, payoffMonth + 1, 0, 12, 0, 0);
    if (isNaN(lastDay.getTime())) {
      return null;
    }
    return Utils.formatDateString(lastDay);
  },

  // Latest real (amount > 0) materialized minimum-payment occurrence for this
  // debt that has already happened (landed before the projection start, i.e.
  // on/before today). Compared and returned on the LANDING date, because that
  // is what it becomes: computeMinimumPaymentEndDate writes it as the series'
  // endDate, and endDate is judged on the landing date by the expansion and by
  // _outsideRecurrenceWindow alike. Returning the scheduled date put a payment
  // adjusted FORWARD (due Sat the 5th, landed Mon the 7th) outside its own
  // window, so cleanup deleted the payment that cleared the debt and the debt
  // flipped between paid and unpaid on every render.
  getLatestPaidMinimumOccurrence(debt) {
    if (!debt || !debt.id) return null;
    const now = new Date();
    const projectionStartString = Utils.formatDateString(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    );
    const transactions = this.store.getTransactions();
    let latest = null;
    Object.keys(transactions).forEach((dateKey) => {
      if (dateKey >= projectionStartString) return;
      transactions[dateKey].forEach((t) => {
        if (t.debtRole !== "minimum" || t.debtId !== debt.id) return;
        if (!(Number(t.amount) > 0)) return;
        if (!latest || dateKey > latest) {
          latest = dateKey;
        }
      });
    });
    return latest;
  },

  // Compute the date a debt's minimum-payment recurring should stop expanding.
  // The recurrence is ended at the debt's projected payoff so the minimum
  // payment never appears after the debt is paid off. Any user-set debt.endDate
  // still applies and wins if it is earlier. Every bound written here is a
  // LANDING date (the payoff-month occurrence, the month end when none lands
  // there, the last paid payment's landing date), the same basis as "delete
  // all future" and the "this and future" split — see
  // RecurringTransactionManager.END_GATE_SLACK_DAYS.
  computeMinimumPaymentEndDate(debt, payoff) {
    const userEnd = debt && debt.endDate ? debt.endDate : null;
    let payoffEnd = null;
    if (payoff && typeof payoff.year === "number" && typeof payoff.month === "number") {
      if (payoff.alreadyPaid === true && this._strictDayString(payoff.clearedOn)) {
        // Already at zero, and the snapshot knows the day it got there (the
        // payment or infusion that cleared it, or the date of a balance typed
        // as 0): the series ends ON that day. It is a landing date like every
        // other bound here, so a minimum that cleared the debt stays inside
        // its own window, and nothing after it is ever generated.
        //
        // The old bound was "the last day of the month before now", which is
        // a function of today: it slid forward every month, and each slide
        // pulled one more occurrence of a paid-off debt back inside the
        // window. A debt cleared in May grew a full-amount minimum in June
        // once July began, another in July once August began, and so on —
        // each one a real row that lowered every balance after it and counted
        // as "paid" on a debt that owed nothing (TEST 159).
        payoffEnd = payoff.clearedOn;
      } else if (payoff.alreadyPaid === true) {
        // Already at zero with no day to pin it to (a balance typed as 0 on a
        // debt saved before balance dates): end the month before "now" so no
        // payment shows in the current or future months.
        // syncMinimumPaymentEndDates never lets this bound move LATER.
        let endYear = payoff.year;
        let endMonth = payoff.month - 1;
        if (endMonth < 0) {
          endMonth = 11;
          endYear -= 1;
        }
        const lastDay = new Date(endYear, endMonth + 1, 0, 12, 0, 0);
        payoffEnd = Utils.formatDateString(lastDay);
        // ...but never before a real payment already made this month. The
        // payment that cleared the debt is often days old (minimum due the
        // 3rd, today the 5th); an earlier endDate would put that historical
        // row outside the recurrence window, so cleanupOrphanedDebtMinimums
        // would delete it and flip the debt back to unpaid.
        const lastPaid = this.getLatestPaidMinimumOccurrence(debt);
        if (lastPaid && lastPaid > payoffEnd) {
          payoffEnd = lastPaid;
        }
      } else {
        // Pays off during the projection: keep the payment that clears it,
        // anchored to its real (possibly adjusted) date.
        payoffEnd = this.getMinimumPaymentPayoffDate(
          debt,
          payoff.year,
          payoff.month
        );
        if (!payoffEnd) {
          const lastDay = new Date(payoff.year, payoff.month + 1, 0, 12, 0, 0);
          payoffEnd = Utils.formatDateString(lastDay);
        }
      }
    }
    if (userEnd && payoffEnd) {
      return userEnd < payoffEnd ? userEnd : payoffEnd;
    }
    return userEnd || payoffEnd || null;
  },

  // Keep each debt's minimum-payment recurring transaction ended at its
  // projected payoff. Ending the recurrence (rather than deleting materialized
  // instances) is durable: every consumer that re-expands recurring
  // transactions — the calendar grid, the day-detail modal, balance
  // calculations, search and CSV export — naturally stops generating the
  // payment past payoff. Writes only when the value actually changes so this
  // does not churn cloud sync, and invalidates the expansion cache so the next
  // expansion reflects the new bound.
  syncMinimumPaymentEndDates(payoffByDebtId) {
    const recurrings = this.store.getRecurringTransactions();
    let changed = false;
    this.store.getDebts().forEach((debt) => {
      if (!debt || !debt.minRecurringId) {
        return;
      }
      const rt = recurrings.find((r) => r.id === debt.minRecurringId);
      if (!rt) {
        return;
      }
      const payoff = payoffByDebtId ? payoffByDebtId[debt.id] : null;
      let desired = this.computeMinimumPaymentEndDate(debt, payoff);
      const current = rt.endDate ? rt.endDate : null;
      // A debt already at zero with no known clearing day gets a bound that is
      // relative to today (see computeMinimumPaymentEndDate). It may tighten,
      // never loosen: a later one would re-admit occurrences of a debt that
      // owes nothing.
      if (
        payoff &&
        payoff.alreadyPaid === true &&
        !this._strictDayString(payoff.clearedOn) &&
        typeof current === "string" &&
        desired &&
        desired > current
      ) {
        desired = current;
      }
      if (current !== desired) {
        rt.endDate = desired;
        rt._lastModified = new Date().toISOString();
        changed = true;
      }
    });
    if (changed) {
      this.recurringManager.invalidateCache();
    }
    return changed;
  },

  prunePaidOffDebtMinimumPayments(year, month, payoffByDebtId) {
    const transactions = this.store.getTransactions();
    const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
    const viewIndex = this.getMonthIndex(year, month);
    let changed = false;
    // Rows dated before the projection start are historical facts — payments
    // already reflected in the real running balance — and must never be pruned
    // even when the debt is already at zero (same boundary rule as
    // adjustMinimumPaymentTransactions); otherwise the very payment that
    // cleared a debt earlier this month would be deleted.
    const now = new Date();
    const projectionStartString = Utils.formatDateString(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    );

    Object.keys(transactions).forEach((dateKey) => {
      if (!dateKey.startsWith(monthPrefix) || dateKey < projectionStartString) {
        return;
      }
      const list = transactions[dateKey];
      const filtered = list.filter((t) => {
        if (t.debtRole !== "minimum" || !t.debtId || !t.recurringId) {
          return true;
        }
        const payoff = payoffByDebtId?.[t.debtId];
        if (!payoff) {
          return true;
        }
        const payoffIndex = this.getMonthIndex(payoff.year, payoff.month);
        const shouldPrune =
          payoff.alreadyPaid === true
            ? payoffIndex <= viewIndex
            : payoffIndex < viewIndex;
        if (shouldPrune) {
          // Tombstone persisted rows so a sync-merge doesn't resurrect them.
          this.store.trackDeletedTransaction(t.id);
          changed = true;
          return false;
        }
        return true;
      });
      if (filtered.length !== list.length) {
        if (filtered.length === 0) {
          delete transactions[dateKey];
        } else {
          transactions[dateKey] = filtered;
        }
      }
    });

    return changed;
  },

  // Is this materialized instance outside the window its recurrence would
  // actually generate? The two bounds are judged on DIFFERENT dates, and that
  // asymmetry is the whole point:
  //
  //   startDate → the SCHEDULED occurrence (originalDate when a business-day
  //     adjustment moved the landing date). The series' very first occurrence
  //     IS startDate, and a backward adjustment legitimately lands it earlier;
  //     judging that by its landing date would delete a payment the expansion
  //     correctly created.
  //
  //   endDate → the LANDING date, because that is the date the expansion
  //     itself compares (`targetDate <= endDate`, on the adjusted date) and the
  //     date computeMinimumPaymentEndDate writes there (it anchors the payoff
  //     to the payment's "real (possibly adjusted) date").
  //
  // Using one date for both would make expansion and cleanup disagree forever
  // about a business-day-adjusted final payment.
  _outsideRecurrenceWindow(rt, scheduledDate, landingDate) {
    if (!rt) return false;
    if (rt.startDate && scheduledDate < rt.startDate) return true;
    if (rt.endDate && (landingDate || scheduledDate) > rt.endDate) return true;
    return false;
  },

  // Remove debt minimum-payment instances that the recurrence would no longer
  // generate: occurrences that fall outside the recurring's [startDate,endDate]
  // window, or duplicate occurrences on the same date. These strand when a
  // debt's recurrence window changes — Convert-to-Debt deriving a new start
  // date, a due-date edit, or the payoff-driven endDate sync. Because the
  // snowball engine flags every minimum it adjusts (zeroed/partial/hidden) with
  // modifiedInstance, the recurring manager treats them as hand-edits and never
  // deletes or regenerates them, so they would persist with stale amounts.
  // Scans all dates (strandings can sit far outside the materialized horizon)
  // and runs once per render via ensureSnowballPaymentsForHorizon, which then
  // re-expands and re-adjusts a clean set within the current window.
  //
  // Also sweeps snowball payoff rows whose debt no longer exists:
  // syncSnowballTransactionsForMonth only reconciles the months it is
  // materializing, so a payoff materialized further out would otherwise
  // survive deleting its debt.
  cleanupOrphanedDebtMinimums() {
    const transactions = this.store.getTransactions();
    const recurringById = new Map(
      this.store.getRecurringTransactions().map((rt) => [rt.id, rt])
    );
    const liveDebtIds = new Set(
      (this.store.getDebts() || []).map((debt) => debt && debt.id).filter(Boolean)
    );
    let changed = false;

    // Elect one keeper per occurrence ACROSS all dates, not just within one
    // date: a schedule change (due-day edit, business-day adjustment change)
    // relocates an occurrence's landing date, so a previously adjusted
    // (modifiedInstance) copy strands at the old date while re-expansion places
    // a fresh copy at the new one — two rows for the same occurrence on
    // different days, double-counting the payment. Prefer keeping a
    // non-modified copy (it sits at the schedule's current date; the adjust
    // pass re-applies any reduction there); among equals keep the earliest.
    const keeperByOccurrence = new Map();
    Object.keys(transactions)
      .sort()
      .forEach((dateKey) => {
        const list = transactions[dateKey];
        if (!Array.isArray(list)) {
          return;
        }
        list.forEach((t) => {
          if (t.debtRole !== "minimum" || !t.debtId || !t.recurringId) {
            return;
          }
          const rt = recurringById.get(t.recurringId);
          if (!rt) {
            return;
          }
          const occurrence = t.originalDate || dateKey;
          if (this._outsideRecurrenceWindow(rt, occurrence, dateKey)) {
            // Deleted by the sweep below — never a keeper candidate.
            return;
          }
          const key = `${t.recurringId}|${occurrence}`;
          const current = keeperByOccurrence.get(key);
          if (
            !current ||
            (current.modifiedInstance === true && t.modifiedInstance !== true)
          ) {
            keeperByOccurrence.set(key, t);
          }
        });
      });

    Object.keys(transactions).forEach((dateKey) => {
      const list = transactions[dateKey];
      if (!Array.isArray(list)) {
        return;
      }
      const filtered = list.filter((t) => {
        // Engine-generated payoff row for a debt that has since been deleted.
        if (
          t.snowballGenerated === true &&
          t.debtId &&
          !liveDebtIds.has(t.debtId)
        ) {
          this.store.trackDeletedTransaction(t.id);
          changed = true;
          return false;
        }
        if (t.debtRole !== "minimum" || !t.debtId || !t.recurringId) {
          return true;
        }
        const rt = recurringById.get(t.recurringId);
        if (!rt) {
          // Recurrence definition is gone — orphaned instance. Tombstone so a
          // sync-merge doesn't resurrect the remote copy.
          this.store.trackDeletedTransaction(t.id);
          changed = true;
          return false;
        }
        const occurrence = t.originalDate || dateKey;
        if (this._outsideRecurrenceWindow(rt, occurrence, dateKey)) {
          this.store.trackDeletedTransaction(t.id);
          changed = true;
          return false;
        }
        const occurrenceKey = `${t.recurringId}|${occurrence}`;
        // Keep only the keeper elected across all dates above; every other copy
        // of the same occurrence (a stranded modifiedInstance at an old date, a
        // re-expanded duplicate) is a double-count and gets tombstoned.
        if (keeperByOccurrence.get(occurrenceKey) !== t) {
          this.store.trackDeletedTransaction(t.id);
          changed = true;
          return false;
        }
        return true;
      });
      if (filtered.length !== list.length) {
        if (filtered.length === 0) {
          delete transactions[dateKey];
        } else {
          transactions[dateKey] = filtered;
        }
      }
    });

    return changed;
  },

  adjustMinimumPaymentTransactions(year, month, minPaidByDebtId) {
    if (!minPaidByDebtId || typeof minPaidByDebtId !== "object") {
      return false;
    }
    const transactions = this.store.getTransactions();
    const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
    const minOccurrencesByDebtId = {};

    // The projection walk only schedules and pays occurrences from its start
    // date (tomorrow) forward — anything dated earlier has already happened and
    // is baked into the starting balances/checking. So reconcile only the
    // walk's window: instances dated before the projection start are historical
    // facts (real payments already reflected in every balance) and must never
    // be zeroed or re-amounted against a future-only target (e.g. the early
    // payment of a semi-monthly month straddling today).
    const now = new Date();
    const projectionStartString = Utils.formatDateString(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    );

    Object.keys(transactions).forEach((dateKey) => {
      if (!dateKey.startsWith(monthPrefix) || dateKey < projectionStartString) {
        return;
      }
      transactions[dateKey].forEach((t) => {
        if (t.debtRole !== "minimum" || !t.debtId || !t.recurringId) {
          return;
        }
        if (!Object.prototype.hasOwnProperty.call(minPaidByDebtId, t.debtId)) {
          return;
        }
        // A skipped occurrence pays nothing, and the projection's target leaves
        // it out — so it must not count toward the month's total either, or the
        // month's OTHER, real payment would be zeroed to make the sum match.
        if (this.store.isTransactionSkipped(dateKey, t.recurringId) === true) {
          return;
        }
        if (!minOccurrencesByDebtId[t.debtId]) {
          minOccurrencesByDebtId[t.debtId] = [];
        }
        minOccurrencesByDebtId[t.debtId].push({ dateKey, transaction: t });
      });
    });

    const epsilon = 0.005;
    let changed = false;
    const recurringById = new Map(
      this.store.getRecurringTransactions().map((rt) => [rt.id, rt])
    );

    // Promoting an expanded recurring instance to a hand-edit (modifiedInstance)
    // must also assign an id + _lastModified, or the cloud merge (_mergeById)
    // drops it on the next sync. Mirrors setTransactionSettled /
    // autoSettleExpiredRecurring, which both promote expansions the same way.
    const markModified = (transaction) => {
      transaction.modifiedInstance = true;
      if (!transaction.id) {
        transaction.id = Utils.generateUniqueId();
      }
      transaction._lastModified = new Date().toISOString();
    };

    Object.keys(minOccurrencesByDebtId).forEach((debtId) => {
      const targetTotal = Math.max(0, Number(minPaidByDebtId[debtId]) || 0);
      const occurrences = minOccurrencesByDebtId[debtId].sort((a, b) =>
        a.dateKey.localeCompare(b.dateKey)
      );
      const totalOf = () =>
        occurrences.reduce(
          (sum, occ) => sum + (Number(occ.transaction.amount) || 0),
          0
        );
      let currentTotal = totalOf();
      if (currentTotal <= targetTotal + epsilon) {
        // At or below target. If strictly below AND we previously hid/reduced
        // instances, the target has since risen (e.g. a debt's projected payoff
        // moved later, so more minimums are now genuinely due). Release those
        // instances back to plain expansions at their definition amount, then
        // carry on and re-reduce only what is truly needed. Otherwise a zeroed
        // minimum would be trapped here.
        if (!(currentTotal < targetTotal - epsilon)) {
          return;
        }
        let released = false;
        occurrences.forEach(({ transaction }) => {
          if (transaction.modifiedInstance !== true) {
            return;
          }
          transaction.hidden = false;
          transaction.modifiedInstance = false;
          // Back to the definition's amount NOW, not on the next expansion.
          // Leaving the reduced figure for the expansion to replace meant this
          // pass ended with the released rows unfitted: the render then
          // re-expanded them at the full amount, over a target they had not
          // been trimmed to, and only the NEXT render's pass trimmed them — so
          // the day a month's first payment passed into history, the calendar
          // paid a different final amount than the plan until something
          // re-rendered (TEST 158).
          const definition = recurringById.get(transaction.recurringId);
          if (definition && Number.isFinite(Number(definition.amount))) {
            transaction.amount = Number(definition.amount);
          }
          changed = true;
          released = true;
        });
        if (!released) {
          return;
        }
        // A released row is a plain expansion again, so the next expansion
        // clears and regenerates it — and a cached month replays only what it
        // captured, which never includes a row that was a modified instance at
        // capture time. Force a full re-expansion so it comes back rather than
        // disappearing.
        if (
          this.recurringManager &&
          typeof this.recurringManager.invalidateCache === "function"
        ) {
          this.recurringManager.invalidateCache();
        }
        currentTotal = totalOf();
        if (currentTotal <= targetTotal + epsilon) {
          return;
        }
      }
      // Allocate the target chronologically: the walk pays minimums in date
      // order until the payoff day and suppresses everything after it, so the
      // earliest occurrences are the ones that were (or will be) actually paid.
      let remaining = targetTotal;
      for (let i = 0; i < occurrences.length; i++) {
        const { transaction } = occurrences[i];
        const amount = Number(transaction.amount) || 0;
        if (remaining <= epsilon) {
          if (amount !== 0 || transaction.hidden !== true) {
            transaction.amount = 0;
            transaction.hidden = true;
            markModified(transaction);
            changed = true;
          } else if (transaction.modifiedInstance !== true) {
            markModified(transaction);
            changed = true;
          }
          continue;
        }
        if (amount > remaining + epsilon) {
          const roundedRemaining = Math.round(remaining * 100) / 100;
          if (Math.abs(amount - roundedRemaining) > epsilon || transaction.hidden === true) {
            transaction.amount = roundedRemaining;
            transaction.hidden = false;
            markModified(transaction);
            changed = true;
          } else if (transaction.modifiedInstance !== true) {
            markModified(transaction);
            changed = true;
          }
          remaining = 0;
        } else {
          if (transaction.hidden === true) {
            transaction.hidden = false;
            markModified(transaction);
            changed = true;
          }
          remaining = Math.round((remaining - amount) * 100) / 100;
        }
      }
    });

    return changed;
  },

  syncSnowballTransactionsForMonth(
    year,
    month,
    monthKey,
    expectedPayments,
    includeExtra,
    forced = false
  ) {
    const transactions = this.store.getTransactions();
    const expectedByDebtId = new Map();
    expectedPayments.forEach((payment) => {
      expectedByDebtId.set(payment.debtId, { ...payment, matched: false });
    });
    const epsilon = 0.005;
    let changed = false;
    let snowballAdded = false;

    // A payoff dated before the projection start has HAPPENED: it is in the
    // running balance the projection seeds from and in the debt snapshot,
    // exactly like a minimum that has passed (same boundary as
    // adjustMinimumPaymentTransactions and prunePaidOffDebtMinimumPayments).
    // The projection only schedules from tomorrow, so it never "expects" such
    // a row — and reconciling it against that forward-only list deleted every
    // payoff on the day it arrived. The debt then read unpaid again, the next
    // render scheduled the payoff for tomorrow, and the same thing happened
    // tomorrow: the debt was never paid, and the first render of each day
    // showed balances a whole payoff higher than the second (TEST 159).
    const now = new Date();
    const projectionStartString = Utils.formatDateString(
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    );

    // Scan every date (not just this month's) so a snowball row that drifted
    // into an adjacent month — e.g. a payoff payment pushed by a business-day
    // adjustment — is still reconciled against monthKey instead of being left
    // behind as a stray that double-counts.
    Object.keys(transactions).forEach((dateKey) => {
      if (dateKey < projectionStartString) {
        return;
      }
      const list = transactions[dateKey];
      const filtered = list.filter((t) => {
        const isSnowball =
          t.snowballGenerated === true && t.snowballMonth === monthKey;
        if (!isSnowball) {
          return true;
        }
        if (!includeExtra) {
          // A row the user force-generated ("Generate for Current Month" with
          // auto-generate off) is a deliberate one-shot materialization — keep
          // it, or the very next calendar render's horizon sweep silently
          // deletes what the button just created. It reconciles normally once
          // auto-generate is turned on.
          if (t.snowballForced === true) {
            return true;
          }
          // Tombstone persisted snowball rows so a sync-merge doesn't
          // resurrect them (they'd double-count until the next maintenance
          // pass on every device).
          this.store.trackDeletedTransaction(t.id);
          changed = true;
          return false;
        }
        const expected = expectedByDebtId.get(t.debtId);
        // Drop rows that are no longer expected, drifted to the wrong date, or
        // duplicate an expected payment we already matched (a duplicate would
        // double-count as a real outflow).
        if (
          !expected ||
          expected.dateString !== dateKey ||
          expected.matched === true
        ) {
          this.store.trackDeletedTransaction(t.id);
          changed = true;
          return false;
        }
        const expectedDescription = `Snowball Payoff: ${expected.debtName}`;
        if (Math.abs(Number(t.amount) - expected.amount) > epsilon) {
          t.amount = expected.amount;
          changed = true;
        }
        if (t.description !== expectedDescription) {
          t.description = expectedDescription;
          changed = true;
        }
        expected.matched = true;
        return true;
      });
      if (filtered.length !== list.length) {
        if (filtered.length === 0) {
          delete transactions[dateKey];
        } else {
          transactions[dateKey] = filtered;
        }
      }
    });

    if (includeExtra) {
      expectedByDebtId.forEach((expected) => {
        if (expected.matched || expected.amount <= epsilon || !expected.dateString) {
          return;
        }
        const transaction = {
          amount: expected.amount,
          type: "expense",
          description: `Snowball Payoff: ${expected.debtName}`,
          debtId: expected.debtId,
          debtRole: "snowball",
          debtName: expected.debtName,
          snowballMonth: monthKey,
          snowballGenerated: true,
        };
        if (forced) {
          // Mark rows created by the Generate button so the auto-generate-off
          // maintenance sweep keeps them (see the !includeExtra branch above).
          transaction.snowballForced = true;
        }
        // Insert directly rather than via store.addTransaction: that is a
        // user-grade mutation (modified save → cloud push), and this runs on
        // every calendar render — a payoff date drifting a day would push to
        // the cloud on mere navigation. The id + _lastModified stamp keep the
        // row mergeable (_mergeById) when it rides the next real sync. The
        // caller (ensureSnowballPaymentForMonth) persists via saveData.
        transaction.id = Utils.generateUniqueId();
        transaction._lastModified = new Date().toISOString();
        if (!transactions[expected.dateString]) {
          transactions[expected.dateString] = [];
        }
        transactions[expected.dateString].push(transaction);
        snowballAdded = true;
      });
    }

    // Persistence is the caller's job (single save point in
    // ensureSnowballPaymentForMonth) so forced generation can save user-grade
    // while routine maintenance stays quiet.
    return { changed, snowballAdded };
  },

});
