class RecurringTransactionManager {

  // An occurrence is inside [startDate, endDate] iff its SCHEDULED date is
  // on/after startDate and its LANDING (business-day-adjusted) date is on/before
  // endDate. Every endDate writer (the debt payoff sync, the already-paid bound,
  // "delete all future" and the "this and future" split) writes a landing date,
  // and cleanup (DebtSnowballUI._outsideRecurrenceWindow) judges the same way.
  //
  // The expansion loops, though, step through SCHEDULED dates (and month
  // starts), and a backward adjustment lands an occurrence EARLIER than it was
  // scheduled: a Sunday-the-1st payment with "previous business day" lands on
  // Friday the 30th of the month before. Gating the scheduled date against
  // endDate dropped exactly that occurrence — a debt's final payment vanished.
  // So every gate that compares a scheduled date or a month start to endDate
  // allows this much slack, and the post-adjustment `<= endDate` check on the
  // landing date stays the only thing that decides. The largest backward shift
  // is a weekend plus an observed holiday (<= 4 days); 7 leaves margin. Extra
  // iterations past endDate generate nothing: their landing date fails the
  // final check.
  static END_GATE_SLACK_DAYS = 7;

  // How many months ahead nextOccurrenceAfter looks. Two years covers every
  // interval the recurrence form offers short of a custom multi-year one.
  static NEXT_OCCURRENCE_LOOKAHEAD = 24;

  constructor(store) {
    this.store = store;
    // Cache for expanded recurring transactions per month
    // Key format: "YYYY-MM" + hash of recurring transaction data
    this.expansionCache = new Map();
    this.lastRecurringHash = null;
    this._holidayCache = new Map();
  }

  // Generate a simple hash of recurring transactions to detect changes
  _generateRecurringHash() {
    const recurringData = this.store.getRecurringTransactions();
    const skippedData = this.store.getSkippedTransactions();
    const dataStr = JSON.stringify({
      recurring: recurringData,
      skipped: skippedData
    });
    let hash = 0;
    for (let i = 0; i < dataStr.length; i++) {
      const char = dataStr.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    return hash.toString();
  }

  // endDate widened by END_GATE_SLACK_DAYS, for the SCHEDULED-date gates only
  // (see the note on END_GATE_SLACK_DAYS). Never use it for the final landing
  // check. Null passes through, so `!endDate ||` guards read the same.
  _endGate(endDate) {
    if (!endDate) return endDate;
    return new Date(
      endDate.getFullYear(),
      endDate.getMonth(),
      endDate.getDate() + RecurringTransactionManager.END_GATE_SLACK_DAYS,
      12,
      0,
      0
    );
  }

  // Invalidate cache when recurring templates change
  invalidateCache() {
    this.expansionCache.clear();
    this.lastRecurringHash = null;
  }

  _isCacheValid() {
    const currentHash = this._generateRecurringHash();
    if (this.lastRecurringHash !== currentHash) {
      this.expansionCache.clear();
      this.lastRecurringHash = currentHash;
      return false;
    }
    return true;
  }

  // Drop a date's pure recurring expansions (regenerated on every render) while
  // preserving hand-edited modified instances. A row that carries a recurringId
  // but is NOT a modifiedInstance yet still has a persisted `id` is an anomaly
  // (its hand-edit flag was cleared while the synced id lingered); tombstone
  // its id so a sync-merge can't resurrect the remote copy. Pure expansions are
  // id-less and never persisted, so they need no tombstone.
  _clearRecurringExpansions(transactions, dateString) {
    if (!transactions[dateString]) {
      return;
    }
    transactions[dateString] = transactions[dateString].filter((t) => {
      if (!t.recurringId || t.modifiedInstance) {
        return true;
      }
      if (t.id) {
        this.store.trackDeletedTransaction(t.id);
      }
      return false;
    });
    if (transactions[dateString].length === 0) {
      delete transactions[dateString];
    }
  }

  _getCacheKey(year, month) {
    const monthStr = `${year}-${String(month + 1).padStart(2, '0')}`;
    return monthStr;
  }

  getCached(year, month) {
    const cacheKey = this._getCacheKey(year, month);
    return this.expansionCache.get(cacheKey);
  }


  getRecurringTransactions() {
    return this.store.getRecurringTransactions();
  }


  addRecurringTransaction(recurringTransaction) {
    this.invalidateCache();
    return this.store.addRecurringTransaction(recurringTransaction);
  }


  getRecurringTransactionById(id) {
    const rt = this.store.getRecurringTransactions().find((rt) => rt.id === id);
    return rt || null;
  }


  isTransactionSkipped(date, recurringId) {
    return this.store.isTransactionSkipped(date, recurringId) === true;
  }


  toggleSkipTransaction(date, recurringId) {
    const isCurrentlySkipped = this.isTransactionSkipped(date, recurringId);
    const newStatus = !isCurrentlySkipped;
    this.store.setTransactionSkipped(date, recurringId, newStatus);
    this.invalidateCache();
    return newStatus;
  }


  // Calculate days between two dates using local timezone with noon to avoid DST issues
  daysBetween(startDate, endDate) {
    const startLocal = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate(),
      12, 0, 0
    );
    const endLocal = new Date(
      endDate.getFullYear(),
      endDate.getMonth(),
      endDate.getDate(),
      12, 0, 0
    );
    return Math.round((endLocal.getTime() - startLocal.getTime()) / (1000 * 60 * 60 * 24));
  }

  // How many whole `stepDays` intervals it takes to reach or pass `target` from
  // `startDate` — O(1) instead of stepping a period at a time, which would make
  // a render O(months x history). Both dates are normalised to noon by
  // daysBetween, so DST cannot shift the count.
  _catchUpSteps(startDate, target, stepDays) {
    const days = this.daysBetween(startDate, target);
    if (days <= 0) return 0;
    return Math.ceil(days / stepDays);
  }

  // Adjust day for months with fewer days (handles Feb 29 in non-leap years, etc.)
  adjustDayForMonth(year, month, preferredDay) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    return Math.min(preferredDay, daysInMonth);
  }

  // Get observed date for a fixed holiday (handles weekend shifts)
  _getObservedHoliday(year, month, day) {
    const holiday = new Date(year, month, day, 12, 0, 0);
    const dayOfWeek = holiday.getDay();
    if (dayOfWeek === 6) {
      // Saturday -> observed Friday
      return new Date(year, month, day - 1, 12, 0, 0);
    } else if (dayOfWeek === 0) {
      // Sunday -> observed Monday
      return new Date(year, month, day + 1, 12, 0, 0);
    }
    return holiday;
  }

  getUSBankingHolidays(year) {
    if (this._holidayCache.has(year)) {
      return this._holidayCache.get(year);
    }

    const holidays = [];

    // New Year's Day (Jan 1, observed)
    holidays.push(this._getObservedHoliday(year, 0, 1));

    // MLK Day (3rd Monday of January)
    holidays.push(this.getNthDayOfMonth(year, 0, 1, 3));

    // Presidents' Day (3rd Monday of February)
    holidays.push(this.getNthDayOfMonth(year, 1, 1, 3));

    // Memorial Day (Last Monday of May)
    holidays.push(this.getNthDayOfMonth(year, 4, 1, -1));

    // Juneteenth (June 19, observed)
    holidays.push(this._getObservedHoliday(year, 5, 19));

    // Independence Day (July 4, observed)
    holidays.push(this._getObservedHoliday(year, 6, 4));

    // Labor Day (1st Monday of September)
    holidays.push(this.getNthDayOfMonth(year, 8, 1, 1));

    // Columbus Day (2nd Monday of October)
    holidays.push(this.getNthDayOfMonth(year, 9, 1, 2));

    // Veterans Day (Nov 11, observed)
    holidays.push(this._getObservedHoliday(year, 10, 11));

    // Thanksgiving (4th Thursday of November)
    holidays.push(this.getNthDayOfMonth(year, 10, 4, 4));

    // Christmas Day (Dec 25, observed)
    holidays.push(this._getObservedHoliday(year, 11, 25));

    const validHolidays = holidays.filter(h => h !== null);
    this._holidayCache.set(year, validHolidays);
    return validHolidays;
  }

  // Check if a date is a US banking holiday.
  //
  // A holiday's OBSERVED date can fall in the previous calendar year: when
  // Jan 1 lands on a Saturday, New Year's Day is observed on Dec 31, which
  // getUSBankingHolidays files under the January year. So December dates also
  // consult the next year's list; that list is cached, so the extra lookup
  // happens once per year.
  isUSBankingHoliday(date) {
    const year = date.getFullYear();
    const sameDay = (holiday) =>
      holiday.getFullYear() === date.getFullYear() &&
      holiday.getMonth() === date.getMonth() &&
      holiday.getDate() === date.getDate();

    if (this.getUSBankingHolidays(year).some(sameDay)) {
      return true;
    }
    // December is the only month that can carry a next-year observance.
    return (
      date.getMonth() === 11 &&
      this.getUSBankingHolidays(year + 1).some(sameDay)
    );
  }


  isBusinessDay(date) {
    const day = date.getDay();
    if (day === 0 || day === 6) return false;
    return !this.isUSBankingHoliday(date);
  }


  adjustForBusinessDay(date, adjustment) {
    if (!adjustment || adjustment === "none" || this.isBusinessDay(date)) {
      return { adjustedDate: date, originalDateString: null };
    }

    const newDate = new Date(date);
    const originalDateString = Utils.formatDateString(date);

    if (adjustment === "previous") {
      let maxIterations = 10; // Prevent infinite loop in edge cases
      while (!this.isBusinessDay(newDate) && maxIterations-- > 0) {
        newDate.setDate(newDate.getDate() - 1);
      }
    } else if (adjustment === "next") {
      let maxIterations = 10; // Prevent infinite loop in edge cases
      while (!this.isBusinessDay(newDate) && maxIterations-- > 0) {
        newDate.setDate(newDate.getDate() + 1);
      }
    } else if (adjustment === "nearest") {
      const prevDate = new Date(date);
      const nextDate = new Date(date);
      let prevDays = 0;
      let nextDays = 0;

      while (!this.isBusinessDay(prevDate) && prevDays <= 3) {
        prevDate.setDate(prevDate.getDate() - 1);
        prevDays++;
      }

      while (!this.isBusinessDay(nextDate) && nextDays <= 3) {
        nextDate.setDate(nextDate.getDate() + 1);
        nextDays++;
      }
      if (prevDays <= nextDays) {
        return { adjustedDate: prevDate, originalDateString };
      } else {
        return { adjustedDate: nextDate, originalDateString };
      }
    }

    return { adjustedDate: newDate, originalDateString };
  }


  getNthDayOfMonth(year, month, dayOfWeek, occurrence) {
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 ||
        !Number.isInteger(occurrence) || occurrence === 0 || Math.abs(occurrence) > 5 ||
        !Number.isFinite(new Date(year, month, 1).getTime())) {
      return null;
    }
    if (occurrence > 0) {
      let date = new Date(year, month, 1);
      while (date.getDay() !== dayOfWeek) {
        date.setDate(date.getDate() + 1);
      }
      date.setDate(date.getDate() + (occurrence - 1) * 7);
      if (date.getMonth() !== month) {
        return null;
      }

      return date;
    } else if (occurrence < 0) {
      const lastDay = new Date(year, month + 1, 0);
      const daysInMonth = lastDay.getDate();
      let date = new Date(year, month, daysInMonth);
      while (date.getDay() !== dayOfWeek) {
        date.setDate(date.getDate() - 1);
      }
      if (occurrence < -1) {
        date.setDate(date.getDate() + (occurrence + 1) * 7);
        if (date.getMonth() !== month) {
          return null;
        }
      }

      return date;
    }

    return null;
  }


  parseDaySpecificData(daySpecificData) {
    if (!daySpecificData || typeof daySpecificData !== "string") {
      return null;
    }
    const parts = daySpecificData.split("-");
    let occurrence;
    let dayOfWeek;

    if (parts.length === 2) {
      occurrence = parseInt(parts[0], 10);
      dayOfWeek = parseInt(parts[1], 10);
    } else if (parts.length === 3 && parts[0] === "") {
      occurrence = -parseInt(parts[1], 10);
      dayOfWeek = parseInt(parts[2], 10);
    } else {
      return null;
    }

    if (isNaN(occurrence) || isNaN(dayOfWeek)) {
      return null;
    }

    return { occurrence, dayOfWeek };
  }


  applyRecurringTransactions(year, month) {
    const cacheKey = this._getCacheKey(year, month);
    const cacheValid = this._isCacheValid();

    if (cacheValid && this.expansionCache.has(cacheKey)) {
      const cachedData = this.expansionCache.get(cacheKey);
      this._applyCachedTransactions(year, month, cachedData);
      return;
    }

    // Cache miss - perform full expansion
    const endOfMonth = new Date(year, month + 1, 0);
    const transactions = this.store.getTransactions();
    for (let day = 1; day <= endOfMonth.getDate(); day++) {
      const dateObj = new Date(year, month, day);
      const dateString = Utils.formatDateString(dateObj);

      this._clearRecurringExpansions(transactions, dateString);
    }

    this.store.getRecurringTransactions().forEach((rt) => {
      const startDate = Utils.parseDateString(rt.startDate);
      // A series with no usable start date has no schedule to expand, and this
      // is the only place to catch it cheaply: the guard below is
      // `startDate <= targetEndOfMonth`, and `null <= aDate` is always true, so
      // every apply*Recurrence branch would then dereference the null and take
      // the calendar render down. Recurring definitions are not normalized on
      // the way in from an import or a cloud merge.
      if (!startDate) {
        console.warn(
          `Recurring transaction ${rt && rt.id} has no usable startDate ` +
            `(${rt && rt.startDate}); skipping its expansion.`
        );
        return;
      }
      const endDate = rt.endDate ? Utils.parseDateString(rt.endDate) : null;
      const maxOccurrences = rt.maxOccurrences || null;
      // Always check adjacent months when business day adjustment is enabled
      // because adjustment can push transaction across month boundaries
      const needsCrossMonth =
        rt.businessDayAdjustment && rt.businessDayAdjustment !== "none";
      // Check previous and next month to handle cross-month adjustments
      const monthOffsets = needsCrossMonth ? [-1, 0, 1] : [0];

      monthOffsets.forEach((offset) => {
        const targetDate = new Date(year, month + offset, 1);
        const targetYear = targetDate.getFullYear();
        const targetMonth = targetDate.getMonth();
        const targetStartOfMonth = new Date(targetYear, targetMonth, 1, 12, 0, 0);
        const targetEndOfMonth = new Date(targetYear, targetMonth + 1, 0, 12, 0, 0);

        if (
          startDate <= targetEndOfMonth &&
          (!endDate || this._endGate(endDate) >= targetStartOfMonth)
        ) {
          switch (rt.recurrence) {
            case "once":
              this.applyOnceRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "daily":
              this.applyDailyRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "weekly":
              this.applyWeeklyRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "bi-weekly":
              this.applyBiWeeklyRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "monthly":
              this.applyMonthlyRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "semi-monthly":
              this.applySemiMonthlyRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "quarterly":
              this.applyQuarterlyRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "semi-annual":
              this.applySemiAnnualRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "yearly":
              this.applyYearlyRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            case "custom":
              this.applyCustomRecurrence(
                rt,
                startDate,
                endDate,
                maxOccurrences,
                targetYear,
                targetMonth,
                year,
                month
              );
              break;

            default:
              console.warn(`Unsupported recurrence type: ${rt.recurrence}`);
              break;
          }
        }
      });
    });

    // Collapse superseded rolling-allocation expansions before capturing the
    // cache, so the cached month and every re-render reflect the live bucket
    // only (see method comment for why the per-occurrence supersede guard alone
    // is insufficient here).
    this._collapseSupersededRollingAllocations();

    // Store in cache for future use - capture ALL recurring transactions for this month
    // not just newly added ones, to ensure cache restore works correctly
    const allRecurringForMonth = [];
    const endOfMonthForCache = new Date(year, month + 1, 0);
    for (let day = 1; day <= endOfMonthForCache.getDate(); day++) {
      const dateObj = new Date(year, month, day);
      const dateString = Utils.formatDateString(dateObj);
      if (transactions[dateString]) {
        transactions[dateString].forEach(t => {
          if (t.recurringId && !t.modifiedInstance) {
            allRecurringForMonth.push({
              dateString,
              transaction: { ...t }
            });
          }
        });
      }
    }
    this.expansionCache.set(cacheKey, allRecurringForMonth);

    // Derived data (expanded transactions) is updated in memory
    // No need to persist to disk as it's re-generated on load/view
  }

  // Apply cached transactions to the store (used on cache hit)
  _applyCachedTransactions(year, month, cachedData) {
    const endOfMonth = new Date(year, month + 1, 0);
    const transactions = this.store.getTransactions();

    // First, collect existing modified instances to preserve them
    const modifiedInstances = new Map();
    for (let day = 1; day <= endOfMonth.getDate(); day++) {
      const dateObj = new Date(year, month, day);
      const dateString = Utils.formatDateString(dateObj);

      if (transactions[dateString]) {
        transactions[dateString].forEach(t => {
          if (t.recurringId && t.modifiedInstance) {
            const key = `${t.recurringId}-${t.originalDate || dateString}`;
            modifiedInstances.set(key, { dateString, transaction: t });
          }
        });
      }
    }

    // Clear existing recurring transactions for this month (same as full expansion)
    for (let day = 1; day <= endOfMonth.getDate(); day++) {
      const dateObj = new Date(year, month, day);
      const dateString = Utils.formatDateString(dateObj);

      this._clearRecurringExpansions(transactions, dateString);
    }

    // Apply cached transactions (but skip if modified instance exists)
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    let addedLiveRollingBucket = false;
    for (const item of cachedData) {
      const { dateString, transaction } = item;

      const key = `${transaction.recurringId}-${transaction.originalDate || dateString}`;
      if (modifiedInstances.has(key)) {
        // Modified instance exists - don't overwrite it
        continue;
      }

      if (!transactions[dateString]) {
        transactions[dateString] = [];
      }
      const existsAlready = transactions[dateString].some(t =>
        t.recurringId === transaction.recurringId &&
        (t.originalDate || dateString) === (transaction.originalDate || dateString)
      );
      if (!existsAlready) {
        transactions[dateString].push({ ...transaction });
        if (
          transaction.type === "expense" &&
          transaction.allocated === true &&
          transaction.autoCloseout !== true &&
          transaction.recurringId &&
          dateString <= todayStr
        ) {
          addedLiveRollingBucket = true;
        }
      }
    }

    // Replaying a cached month can put a rolling-allocation bucket back on the
    // board, and the supersede rule is cross-month: whichever occurrence is the
    // LATEST on/before today wins, so re-adding one can retire an occurrence in
    // some OTHER month. Any path that replaces the transactions map wholesale
    // (a cloud merge importing the merged copy) drops the ephemeral expansions
    // while leaving these caches populated, so the next render replays them in
    // exactly this shape and the collapse must run here too.
    //
    // Gated on actually having re-added a live-eligible bucket, which is an
    // O(cached rows) check; running the full-dataset pass per expanded month on
    // every render would be quadratic in history.
    if (addedLiveRollingBucket) {
      this._collapseSupersededRollingAllocations();
    }
  }


  // A rolling recurring allocation (allocated, no autoCloseout) keeps only its
  // latest occurrence on/before today live; earlier periods are forfeited so
  // their unspent reserve releases when the next period's bucket arrives. The
  // per-occurrence supersede guard in addRecurringTransactionToDate can't enforce
  // this on its own: applyRecurringTransactions clears the month's recurring
  // instances and re-expands chronologically, so when an early period is being
  // re-added its later siblings haven't been re-materialized yet and the guard
  // finds no supersedor. closeOutExpiredAllocations also runs *before* expansion,
  // so on a fresh render every past period of the same series piles up. This pass
  // runs right after expansion to drop the superseded ephemeral expansions,
  // mirroring closeOutExpiredAllocations' rolling branch. It only removes pure
  // expansions (no id, not a modified instance); persisted/drawn buckets are left
  // to the sweep, which records the deletion in _deletedItems for sync safety.
  _collapseSupersededRollingAllocations() {
    // Nothing can be collapsed unless some series IS a rolling allocation
    // (allocated, no auto close-out). This pass only ever removes pure
    // expansions — no id, not a modified instance — and a pure expansion's
    // flags always come from its definition, so checking the definitions is
    // exactly equivalent and costs O(series) instead of a full-dataset scan
    // per expanded month.
    const hasRollingAllocationSeries = this.store
      .getRecurringTransactions()
      .some((rt) => rt && rt.allocated === true && rt.autoCloseout !== true);
    if (!hasRollingAllocationSeries) {
      return;
    }

    const transactions = this.store.getTransactions();
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    // ONE pass over the dataset, collecting both things the collapse needs:
    //
    //  - liveDate: per rolling series, the latest occurrence dated on/before
    //    today, skipped or not (see the note below, and
    //    closeOutExpiredAllocations, which applies the same rule). Drawn,
    //    id-bearing instances count, so the live date is right even when the
    //    latest period was drawn from.
    //  - collapsible: per series, the dates carrying a PURE expansion (no id,
    //    not a modified instance) — the only rows this pass may remove.
    //
    // The collapse runs once per expanded month, so removal visits only the
    // dates that actually hold a candidate rather than re-walking every row.
    const liveDate = new Map();
    const collapsible = new Map();
    Object.keys(transactions).forEach((date) => {
      if (date > todayStr) return;
      const arr = transactions[date];
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const t = arr[i];
        if (
          t.allocated !== true ||
          t.autoCloseout === true ||
          !t.recurringId ||
          t.type !== "expense"
        ) {
          continue;
        }
        // A skipped occurrence still ends the period before it (it just holds
        // no money of its own) — same rule as getAllocations and
        // closeOutExpiredAllocations, which is what keeps a skip from handing
        // the role back to the previous bucket.
        const cur = liveDate.get(t.recurringId);
        if (!cur || date > cur) liveDate.set(t.recurringId, date);
        if (!t.id && !t.modifiedInstance) {
          let dates = collapsible.get(t.recurringId);
          if (!dates) collapsible.set(t.recurringId, (dates = []));
          if (dates[dates.length - 1] !== date) dates.push(date);
        }
      }
    });

    if (liveDate.size === 0) return;

    // Dates above todayStr can never qualify: removal needs date < live, and
    // every live date is on/before today.
    const affected = new Set();
    collapsible.forEach((dates, recurringId) => {
      const live = liveDate.get(recurringId);
      if (!live) return;
      dates.forEach((date) => {
        if (date < live) affected.add(date);
      });
    });

    // Months this pass actually took rows out of. Their cached expansion was
    // captured BEFORE the supersedor existed, so it still lists the row — and
    // _applyCachedTransactions replays a cached month verbatim without running
    // this pass. Drop those cache entries so the next expansion of that month
    // is a miss that re-derives (and re-collapses) it. See the note below.
    const staleMonths = new Set();

    affected.forEach((date) => {
      const arr = transactions[date];
      if (!Array.isArray(arr)) return;
      for (let i = arr.length - 1; i >= 0; i--) {
        const t = arr[i];
        if (
          t.type !== "expense" ||
          t.allocated !== true ||
          t.autoCloseout === true ||
          !t.recurringId ||
          t.id ||
          t.modifiedInstance
        ) {
          continue;
        }
        const live = liveDate.get(t.recurringId);
        if (live && date < live) {
          arr.splice(i, 1);
          staleMonths.add(date.slice(0, 7));
        }
      }
      if (arr.length === 0) delete transactions[date];
    });

    // A superseded bucket is collapsed only once its SUPERSEDOR has been
    // materialized, which happens when a LATER month is expanded — after the
    // earlier month's cache entry was already captured with the bucket still in
    // it. On the next render that month would be a cache hit, and
    // _applyCachedTransactions would re-add the row verbatim, subtracting the
    // superseded period's reserve from every projected balance.
    //
    // Invalidating just the affected months keeps this cheap: re-running the
    // collapse on every cache HIT would be O(months x whole dataset) per
    // render. Each month pays one extra expansion, once.
    staleMonths.forEach((monthKey) => {
      this.expansionCache.delete(monthKey);
    });
  }


  applyOnceRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    let targetDate = new Date(startDate);
    let originalDateString = null;
    if (rt.businessDayAdjustment) {
      const { adjustedDate, originalDateString: origDate } =
        this.adjustForBusinessDay(targetDate, rt.businessDayAdjustment);
      targetDate = adjustedDate;
      originalDateString = origDate;
    }
    if (endDate && targetDate > endDate) {
      return;
    }
    if (
      targetDate.getFullYear() === filterYear &&
      targetDate.getMonth() === filterMonth
    ) {
      const dateString = Utils.formatDateString(targetDate);
      this.addRecurringTransactionToDate(
        rt,
        dateString,
        targetDate,
        startDate,
        originalDateString
      );
    }
  }


  applyDailyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    const startOfMonth = new Date(year, month, 1, 12, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 12, 0, 0);

    let currentDate = new Date(
      Math.max(startDate.getTime(), startOfMonth.getTime())
    );
    let occurrenceCount = 0;

    if (startDate < startOfMonth && maxOccurrences) {
      occurrenceCount = this.daysBetween(startDate, startOfMonth);
    }

    // Scheduled-date gate; the landing check below decides (END_GATE_SLACK_DAYS).
    const endGate = this._endGate(endDate);
    while (
      currentDate <= endOfMonth &&
      (!endDate || currentDate <= endGate) &&
      (!maxOccurrences || occurrenceCount < maxOccurrences)
    ) {
      let targetDate = currentDate;
      let originalDateString = null;
      if (rt.businessDayAdjustment) {
        const { adjustedDate, originalDateString: origDate } =
          this.adjustForBusinessDay(targetDate, rt.businessDayAdjustment);
        targetDate = adjustedDate;
        originalDateString = origDate;
      }
      if (!endDate || targetDate <= endDate) {
        if (
          targetDate.getFullYear() === filterYear &&
          targetDate.getMonth() === filterMonth
        ) {
          const dateString = Utils.formatDateString(targetDate);
          this.addRecurringTransactionToDate(
            rt,
            dateString,
            targetDate,
            startDate,
            originalDateString
          );
        }
      }
      currentDate.setDate(currentDate.getDate() + 1);
      occurrenceCount++;
    }
  }


  applyWeeklyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    const startOfMonth = new Date(year, month, 1, 12, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 12, 0, 0);
    let currentDate = new Date(startDate);
    // Skip straight to the first occurrence on/after this month instead of
    // stepping a week at a time (which would be O(weeks since startDate) per
    // rendered month). ceil() lands on exactly the date the loop would stop at:
    // startDate + steps*7 >= startOfMonth while startDate + (steps-1)*7 < it.
    let occurrenceCount = this._catchUpSteps(startDate, startOfMonth, 7);
    if (occurrenceCount > 0) {
      currentDate.setDate(currentDate.getDate() + occurrenceCount * 7);
    }
    // Scheduled-date gate; the landing check below decides (END_GATE_SLACK_DAYS).
    const endGate = this._endGate(endDate);
    while (
      currentDate <= endOfMonth &&
      (!endDate || currentDate <= endGate) &&
      (!maxOccurrences || occurrenceCount < maxOccurrences)
    ) {
      let targetDate = currentDate;
      let originalDateString = null;
      if (rt.businessDayAdjustment) {
        const { adjustedDate, originalDateString: origDate } =
          this.adjustForBusinessDay(targetDate, rt.businessDayAdjustment);
        targetDate = adjustedDate;
        originalDateString = origDate;
      }
      if (!endDate || targetDate <= endDate) {
        if (
          targetDate.getFullYear() === filterYear &&
          targetDate.getMonth() === filterMonth
        ) {
          const dateString = Utils.formatDateString(targetDate);
          this.addRecurringTransactionToDate(
            rt,
            dateString,
            targetDate,
            startDate,
            originalDateString
          );
        }
      }
      currentDate.setDate(currentDate.getDate() + 7);
      occurrenceCount++;
    }
  }


  applyBiWeeklyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    const startOfMonth = new Date(year, month, 1, 12, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 12, 0, 0);
    let currentDate = new Date(startDate);
    // See applyWeeklyRecurrence: arithmetic catch-up instead of stepping.
    let occurrenceCount = this._catchUpSteps(startDate, startOfMonth, 14);
    if (occurrenceCount > 0) {
      currentDate.setDate(currentDate.getDate() + occurrenceCount * 14);
    }
    // Scheduled-date gate; the landing check below decides (END_GATE_SLACK_DAYS).
    const endGate = this._endGate(endDate);
    while (
      currentDate <= endOfMonth &&
      (!endDate || currentDate <= endGate) &&
      (!maxOccurrences || occurrenceCount < maxOccurrences)
    ) {
      let targetDate = currentDate;
      let originalDateString = null;
      if (rt.businessDayAdjustment) {
        const { adjustedDate, originalDateString: origDate } =
          this.adjustForBusinessDay(targetDate, rt.businessDayAdjustment);
        targetDate = adjustedDate;
        originalDateString = origDate;
      }
      if (!endDate || targetDate <= endDate) {
        if (
          targetDate.getFullYear() === filterYear &&
          targetDate.getMonth() === filterMonth
        ) {
          const dateString = Utils.formatDateString(targetDate);
          this.addRecurringTransactionToDate(
            rt,
            dateString,
            targetDate,
            startDate,
            originalDateString
          );
        }
      }
      currentDate.setDate(currentDate.getDate() + 14);
      occurrenceCount++;
    }
  }


  applyMonthlyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    if (rt.daySpecific) {
      this.applyDaySpecificMonthlyRecurrence(
        rt,
        startDate,
        endDate,
        maxOccurrences,
        year,
        month,
        filterYear,
        filterMonth
      );
      return;
    }
    const startOfMonth = new Date(year, month, 1, 12, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 12, 0, 0);

    if ((endDate && this._endGate(endDate) < startOfMonth) || startDate > endOfMonth) {
      return;
    }
    const monthsSinceStart =
      (year - startDate.getFullYear()) * 12 + (month - startDate.getMonth());
    if (maxOccurrences && monthsSinceStart >= maxOccurrences) {
      return;
    }
    const startDay = startDate.getDate();
    // "Last day of every month" is an explicit opt-in flag, not inferred from
    // the start date — otherwise a bill started on the 30th (or a Feb-28 start)
    // would jump to the 31st in longer months. Legacy recurrences that relied
    // on the inference are migrated to carry the flag on load (see
    // TransactionStore.loadData).
    const isLastDayOfMonth = rt.lastDayOfMonth === true;
    let targetDay;

    if (isLastDayOfMonth) {
      targetDay = endOfMonth.getDate();
    } else {
      targetDay = this.adjustDayForMonth(year, month, startDay);
    }
    let targetDate = new Date(year, month, targetDay, 12, 0, 0);
    let originalDateString = null;
    if (rt.businessDayAdjustment) {
      const { adjustedDate, originalDateString: origDate } =
        this.adjustForBusinessDay(targetDate, rt.businessDayAdjustment);
      targetDate = adjustedDate;
      originalDateString = origDate;
    }
    if (!endDate || targetDate <= endDate) {
      if (
        targetDate.getFullYear() === filterYear &&
        targetDate.getMonth() === filterMonth
      ) {
        const dateString = Utils.formatDateString(targetDate);
        this.addRecurringTransactionToDate(
          rt,
          dateString,
          targetDate,
          startDate,
          originalDateString
        );
      }
    }
  }


  applyDaySpecificMonthlyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    const startOfMonth = new Date(year, month, 1, 12, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 12, 0, 0);

    if ((endDate && this._endGate(endDate) < startOfMonth) || startDate > endOfMonth) {
      return;
    }
    const parsed = this.parseDaySpecificData(rt.daySpecificData);
    if (!parsed) {
      return;
    }
    const targetDate = this.getNthDayOfMonth(
      year,
      month,
      parsed.dayOfWeek,
      parsed.occurrence
    );

    // targetDate is still the SCHEDULED day here, so this is a slack gate; the
    // landing check after the adjustment decides (END_GATE_SLACK_DAYS).
    if (!targetDate || (endDate && targetDate > this._endGate(endDate))) {
      return;
    }
    // Lower-bound guard: an "Nth weekday" can fall earlier in the month than
    // the recurrence start (start Jan 20, rule "1st Monday" → Jan 5), which
    // would materialize a phantom occurrence dated before the rule began.
    // Compare by calendar date because getNthDayOfMonth returns local midnight
    // while parseDateString (startDate) returns noon. The sibling
    // countOccurrencesBefore gates the same way.
    if (Utils.formatDateString(targetDate) < Utils.formatDateString(startDate)) {
      return;
    }
    // The cap counts real OCCURRENCES, not months. The start month often has
    // no occurrence at all (start Jan 20, "1st Monday"), so counting months
    // would spend one of the user's N payments on that empty month.
    // countOccurrencesBefore is the same count the "this and future" split
    // sizes its new cap with.
    if (
      maxOccurrences &&
      this.countOccurrencesBefore(rt, targetDate) >= maxOccurrences
    ) {
      return;
    }
    let adjustedDate = targetDate;
    let originalDateString = null;

    if (rt.businessDayAdjustment) {
      const result = this.adjustForBusinessDay(targetDate, rt.businessDayAdjustment);
      adjustedDate = result.adjustedDate;
      originalDateString = result.originalDateString;
    }
    if (!endDate || adjustedDate <= endDate) {
      if (
        adjustedDate.getFullYear() === filterYear &&
        adjustedDate.getMonth() === filterMonth
      ) {
        const dateString = Utils.formatDateString(adjustedDate);
        this.addRecurringTransactionToDate(
          rt,
          dateString,
          adjustedDate,
          startDate,
          originalDateString
        );
      }
    }
  }


  // A semi-monthly series' two days, in the order they fall in a month.
  // The form never forced "first < second", so "the 20th and the 5th" is a
  // stored shape, and both readers below assume the first day comes first: the
  // cap's catch-up count credited a start between the two days with the whole
  // start month, and the emit blocks paid the 20th before the 5th, so a capped
  // series lost an occurrence. Ordering the pair changes no date either series
  // pays on, only which one is called "first". "Last day" stays with the day
  // it was chosen for (index 1, or a stored 31), which is never earlier than
  // the other day, so a last-day pair is already in order. Days are coerced
  // with Number() because nothing coerces them on the way in from an import.
  _semiMonthlyDays(rt) {
    const stored = rt.semiMonthlyDays;
    let first = Number(stored ? stored[0] : 1);
    let second = Number(stored ? stored[1] : 15);
    const isLastDay = Boolean(rt.semiMonthlyLastDay) || second === 31;
    if (!isLastDay && second < first) {
      [first, second] = [second, first];
    }
    return { first, second, isLastDay };
  }

  // Why a semi-monthly pair can't be saved, or null if it can. The two halves
  // must land on different dates in EVERY month, and the tightest month is a
  // 28-day February: each day clamps to the 28th, and "Last day" IS the 28th.
  // A first day of the 28th or later with "Last day" (or two equal days) puts
  // both halves on one date, where they share an occurrence key and one of
  // the two payments is silently dropped — while countOccurrencesBefore still
  // counts two, so a cap or a split disagrees with the calendar.
  //
  // The two forms that let the user pick the days (add transaction, debt)
  // refuse such a pair. Nothing else writes new days: an import, a cloud
  // merge, a series split, a convert-to-debt pre-fill and the debt's own
  // series rebuild all carry days already stored, so a pair saved before this
  // rule (or imported) is left alone and keeps expanding the way it always
  // has — one payment on Feb 28. Editing a debt refuses it only once the days
  // themselves change.
  static semiMonthlyDaysError(rt) {
    if (!rt || rt.recurrence !== "semi-monthly") return null;
    const { first, second, isLastDay } =
      RecurringTransactionManager.prototype._semiMonthlyDays.call(null, rt);
    if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
    const inShortFeb = (day, last) => (last ? 28 : Math.min(day, 28));
    if (inShortFeb(first, false) !== inShortFeb(second, isLastDay)) return null;
    if (isLastDay) {
      return 'A first day of the 28th or later falls on the same date as "Last day" in February, so one of the two payments would be lost. Pick a first day before the 28th, or a second day other than "Last day".';
    }
    return "Pick two different days of the month: both payments would fall on the same date.";
  }

  applySemiMonthlyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    const startOfMonth = new Date(year, month, 1, 12, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 12, 0, 0);
    const lastDayOfMonth = endOfMonth.getDate();
    const days = this._semiMonthlyDays(rt);
    let firstDate = days.first;
    let secondDate = days.second;
    const isLastDayOfMonthSpecial = days.isLastDay;
    if (isLastDayOfMonthSpecial) {
      secondDate = lastDayOfMonth;
    }

    let occurrenceCount = 0;
    if (maxOccurrences && startDate < startOfMonth) {
      const monthsDifference =
        (startOfMonth.getFullYear() - startDate.getFullYear()) * 12 +
        (startOfMonth.getMonth() - startDate.getMonth());
      // Compare against the start month's effective second day, not the
      // viewing month's. When isLastDayOfMonthSpecial, the start month's
      // second occurrence falls on its own last day.
      const startMonthSecondDate = isLastDayOfMonthSpecial
        ? new Date(
            startDate.getFullYear(),
            startDate.getMonth() + 1,
            0
          ).getDate()
        : days.second;
      if (startDate.getDate() <= firstDate) {
        occurrenceCount = monthsDifference * 2;
      } else if (startDate.getDate() <= startMonthSecondDate) {
        occurrenceCount = monthsDifference * 2 - 1;
      } else {
        occurrenceCount = monthsDifference * 2 - 2;
      }
    }
    // Clamp only after counting the start month's occurrences, whose days
    // must not depend on the viewing month's length. February still owes a
    // payment scheduled for the 30th; Date overflow would skip it entirely.
    firstDate = Math.min(firstDate, lastDayOfMonth);
    secondDate = Math.min(secondDate, lastDayOfMonth);
    if (
      (!maxOccurrences || occurrenceCount < maxOccurrences) &&
      (!endDate || new Date(year, month, firstDate, 12, 0, 0) <= this._endGate(endDate)) &&
      startDate <= new Date(year, month, firstDate, 12, 0, 0)
    ) {
      let firstDateObj = new Date(year, month, firstDate, 12, 0, 0);
      let originalDateString = null;
      if (rt.businessDayAdjustment) {
        const result = this.adjustForBusinessDay(
          firstDateObj,
          rt.businessDayAdjustment
        );
        firstDateObj = result.adjustedDate;
        originalDateString = result.originalDateString;
      }
      if (!endDate || firstDateObj <= endDate) {
        if (
          firstDateObj.getFullYear() === filterYear &&
          firstDateObj.getMonth() === filterMonth
        ) {
          const dateString = Utils.formatDateString(firstDateObj);
          this.addRecurringTransactionToDate(
            rt,
            dateString,
            firstDateObj,
            startDate,
            originalDateString
          );
        }
      }

      occurrenceCount++;
    }
    if (
      (!maxOccurrences || occurrenceCount < maxOccurrences) &&
      (!endDate || new Date(year, month, secondDate, 12, 0, 0) <= this._endGate(endDate)) &&
      startDate <= new Date(year, month, secondDate, 12, 0, 0)
    ) {
      let secondDateObj = new Date(year, month, secondDate, 12, 0, 0);
      let originalDateString = null;
      if (rt.businessDayAdjustment) {
        const result = this.adjustForBusinessDay(
          secondDateObj,
          rt.businessDayAdjustment
        );
        secondDateObj = result.adjustedDate;
        originalDateString = result.originalDateString;
      }
      if (!endDate || secondDateObj <= endDate) {
        if (
          secondDateObj.getFullYear() === filterYear &&
          secondDateObj.getMonth() === filterMonth
        ) {
          const dateString = Utils.formatDateString(secondDateObj);
          this.addRecurringTransactionToDate(
            rt,
            dateString,
            secondDateObj,
            startDate,
            originalDateString
          );
        }
      }
    }
  }


  applyQuarterlyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    const startMonth = startDate.getMonth();
    const monthsSinceStart =
      (year - startDate.getFullYear()) * 12 + (month - startMonth);
    if (monthsSinceStart % 3 !== 0) {
      return;
    }
    const occurrenceNumber = monthsSinceStart / 3;
    if (maxOccurrences && occurrenceNumber >= maxOccurrences) {
      return;
    }
    const startDay = startDate.getDate();
    const targetDay = this.adjustDayForMonth(year, month, startDay);
    let targetDate = new Date(year, month, targetDay, 12, 0, 0);
    let originalDateString = null;
    if (rt.businessDayAdjustment) {
      const result = this.adjustForBusinessDay(
        targetDate,
        rt.businessDayAdjustment
      );
      targetDate = result.adjustedDate;
      originalDateString = result.originalDateString;
    }
    if (!endDate || targetDate <= endDate) {
      if (
        targetDate.getFullYear() === filterYear &&
        targetDate.getMonth() === filterMonth
      ) {
        const dateString = Utils.formatDateString(targetDate);
        this.addRecurringTransactionToDate(
          rt,
          dateString,
          targetDate,
          startDate,
          originalDateString
        );
      }
    }
  }


  applySemiAnnualRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    const startMonth = startDate.getMonth();
    const monthsSinceStart =
      (year - startDate.getFullYear()) * 12 + (month - startMonth);
    if (monthsSinceStart % 6 !== 0) {
      return;
    }
    const occurrenceNumber = monthsSinceStart / 6;
    if (maxOccurrences && occurrenceNumber >= maxOccurrences) {
      return;
    }
    const startDay = startDate.getDate();
    const targetDay = this.adjustDayForMonth(year, month, startDay);
    let targetDate = new Date(year, month, targetDay, 12, 0, 0);
    let originalDateString = null;
    if (rt.businessDayAdjustment) {
      const result = this.adjustForBusinessDay(
        targetDate,
        rt.businessDayAdjustment
      );
      targetDate = result.adjustedDate;
      originalDateString = result.originalDateString;
    }
    if (!endDate || targetDate <= endDate) {
      if (
        targetDate.getFullYear() === filterYear &&
        targetDate.getMonth() === filterMonth
      ) {
        const dateString = Utils.formatDateString(targetDate);
        this.addRecurringTransactionToDate(
          rt,
          dateString,
          targetDate,
          startDate,
          originalDateString
        );
      }
    }
  }


  applyYearlyRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    if (month !== startDate.getMonth()) {
      return;
    }
    const yearsSinceStart = year - startDate.getFullYear();
    if (maxOccurrences && yearsSinceStart >= maxOccurrences) {
      return;
    }
    const targetDay = this.adjustDayForMonth(year, month, startDate.getDate());
    let targetDate = new Date(year, month, targetDay, 12, 0, 0);
    let originalDateString = null;
    if (rt.businessDayAdjustment) {
      const result = this.adjustForBusinessDay(
        targetDate,
        rt.businessDayAdjustment
      );
      targetDate = result.adjustedDate;
      originalDateString = result.originalDateString;
    }
    if (!endDate || targetDate <= endDate) {
      if (
        targetDate.getFullYear() === filterYear &&
        targetDate.getMonth() === filterMonth
      ) {
        const dateString = Utils.formatDateString(targetDate);
        this.addRecurringTransactionToDate(
          rt,
          dateString,
          targetDate,
          startDate,
          originalDateString
        );
      }
    }
  }


  applyCustomRecurrence(
    rt,
    startDate,
    endDate,
    maxOccurrences,
    year,
    month,
    filterYear = year,
    filterMonth = month
  ) {
    if (!rt.customInterval) {
      console.warn("Custom recurrence missing interval data");
      return;
    }
    // A zero/negative/NaN interval would leave the catch-up loop below stepping
    // in place forever (browser hang); the add form does not validate the value.
    const intervalStep = Number(rt.customInterval.value);
    if (!Number.isFinite(intervalStep) || intervalStep < 1) {
      console.warn("Custom recurrence has a non-positive interval; skipping");
      return;
    }
    // Same hang, other field. getCustomIntervalDate only knows days/weeks/months
    // and returns the START date unchanged for anything else, so the
    // month-stepped catch-up loop below would never advance. The form's select
    // can only emit the three known units, but recurring definitions arrive
    // unnormalized from imports and cloud merges.
    const intervalUnit = rt.customInterval.unit;
    if (
      intervalUnit !== "days" &&
      intervalUnit !== "weeks" &&
      intervalUnit !== "months"
    ) {
      console.warn(
        `Custom recurrence has an unsupported interval unit (${intervalUnit}); skipping`
      );
      return;
    }

    const startOfMonth = new Date(year, month, 1, 12, 0, 0);
    const endOfMonth = new Date(year, month + 1, 0, 12, 0, 0);
    // Jump to the first occurrence on/after this month rather than walking
    // every interval from startDate (see applyWeeklyRecurrence). Only the
    // day-stepped units get the arithmetic shortcut: a month step is not a
    // fixed number of days, and a month-stepped catch-up is bounded by the
    // number of months anyway, so that one keeps the loop.
    let occurrenceCount = 0;
    let currentDate = new Date(startDate);
    const unit = rt.customInterval.unit;
    const stepDays =
      unit === "days" ? intervalStep : unit === "weeks" ? intervalStep * 7 : 0;
    if (stepDays > 0) {
      occurrenceCount = this._catchUpSteps(startDate, startOfMonth, stepDays);
      if (occurrenceCount > 0) {
        currentDate = this.getCustomIntervalDate(
          startDate,
          rt.customInterval,
          occurrenceCount
        );
      }
    } else {
      while (currentDate < startOfMonth) {
        currentDate = this.getCustomIntervalDate(
          startDate,
          rt.customInterval,
          occurrenceCount + 1
        );
        occurrenceCount++;
      }
    }
    // Scheduled-date gate; the landing check below decides (END_GATE_SLACK_DAYS).
    const endGate = this._endGate(endDate);
    while (
      currentDate <= endOfMonth &&
      (!endDate || currentDate <= endGate) &&
      (!maxOccurrences || occurrenceCount < maxOccurrences)
    ) {
      let targetDate = currentDate;
      let originalDateString = null;

      if (rt.businessDayAdjustment) {
        const result = this.adjustForBusinessDay(
          targetDate,
          rt.businessDayAdjustment
        );
        targetDate = result.adjustedDate;
        originalDateString = result.originalDateString;
      }
      if (!endDate || targetDate <= endDate) {
        if (
          targetDate.getFullYear() === filterYear &&
          targetDate.getMonth() === filterMonth
        ) {
          const dateString = Utils.formatDateString(targetDate);
          this.addRecurringTransactionToDate(
            rt,
            dateString,
            targetDate,
            startDate,
            originalDateString
          );
        }
      }
      occurrenceCount++;
      currentDate = this.getCustomIntervalDate(
        startDate,
        rt.customInterval,
        occurrenceCount
      );
    }
  }


  getCustomIntervalDate(startDate, customInterval, occurrenceCount) {
    const result = new Date(startDate);

    if (customInterval.unit === "days") {
      result.setDate(result.getDate() + customInterval.value * occurrenceCount);
    } else if (customInterval.unit === "weeks") {
      result.setDate(
        result.getDate() + customInterval.value * 7 * occurrenceCount
      );
    } else if (customInterval.unit === "months") {
      // Advance whole months from the start date, clamping the day to the target
      // month's last day. Using setMonth alone lets a month-end start overflow
      // into the following month — e.g. "every 2 months from Jan 31" turns the
      // September occurrence (Sep 31) into Oct 1, which skips September entirely
      // and doubles an occurrence into October. Clamping mirrors how the standard
      // monthly recurrence handles short months (adjustDayForMonth).
      const startDay = startDate.getDate();
      const totalMonths =
        startDate.getMonth() + customInterval.value * occurrenceCount;
      const targetYear = startDate.getFullYear() + Math.floor(totalMonths / 12);
      const targetMonth = ((totalMonths % 12) + 12) % 12;
      const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
      result.setFullYear(targetYear, targetMonth, Math.min(startDay, lastDay));
    }

    return result;
  }


  addRecurringTransactionToDate(rt, dateString, currentDate, startDate, originalDateString = null) {
    const transactions = this.store.getTransactions();

    // The day's array is created only when there is actually something to put
    // in it (see the push at the end). The allocation guards below `return`
    // early, and an empty array left under a date would widen
    // updateMonthlyBalances' month range and show up in every scan.
    const occurrenceKey = originalDateString || dateString;
    const existingList = transactions[dateString];
    const existingInstance =
      Array.isArray(existingList) &&
      existingList.some((t) => {
        if (t.recurringId !== rt.id) {
          return false;
        }
        const existingKey = t.originalDate || dateString;
        return existingKey === occurrenceKey;
      });
    if (!existingInstance) {
      if (rt.allocated === true) {
        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        if (dateString < todayStr) {
          if (rt.autoCloseout === true) {
            // Auto-close-out allocations close out once their own date passes,
            // so never materialize an instance for a date already in the past.
            return;
          }
          // A series whose endDate has already passed has no live period left
          // — every occurrence it still owns is in the past, and no later one
          // will arrive to supersede the newest. Materializing it would
          // resurrect a bucket that already closed out, at its full definition
          // amount, and reserve that money forever. "Delete all future
          // occurrences" ends the series the day before the deleted
          // occurrence, so it lands here; closeOutExpiredAllocations retires
          // the ones already stored.
          if (typeof rt.endDate === "string" && rt.endDate && rt.endDate < todayStr) {
            return;
          }
          // Rolling allocation (no auto close-out): the live bucket is the
          // latest occurrence on/before today and must persist even though its
          // date is in the past. Earlier, superseded periods are forfeited by
          // closeOutExpiredAllocations and must not be re-materialized. A period
          // is superseded when a sibling instance already exists in
          // (dateString, today]. for...in rather than Object.keys().some():
          // this runs once per materialized past occurrence of every allocated
          // series, and Object.keys would allocate an array of every date in
          // the dataset each time.
          let superseded = false;
          for (const d in transactions) {
            if (d <= dateString || d > todayStr) continue;
            const siblings = transactions[d];
            if (
              Array.isArray(siblings) &&
              // A skipped sibling supersedes too: the period turned over, it
              // simply set nothing aside (same rule as getAllocations / the two
              // sweeps).
              siblings.some(
                (t) => t.recurringId === rt.id && t.allocated === true
              )
            ) {
              superseded = true;
              break;
            }
          }
          if (superseded) {
            return;
          }
        }
      }
      const newTransaction = {
        amount: rt.amount,
        type: rt.type,
        description: rt.description,
        recurringId: rt.id,
      };
      if (rt.debtId) {
        newTransaction.debtId = rt.debtId;
      }
      if (rt.debtRole) {
        newTransaction.debtRole = rt.debtRole;
      }
      if (rt.debtName) {
        newTransaction.debtName = rt.debtName;
      }
      if (originalDateString) {
        newTransaction.originalDate = originalDateString;
      }
      if (rt.type === "expense") {
        newTransaction.settled = rt.settled !== false;
        newTransaction.allocated = rt.allocated === true;
        if (rt.allocated === true && rt.autoCloseout === true) {
          newTransaction.autoCloseout = true;
        }
      }

      if (!transactions[dateString]) {
        transactions[dateString] = [];
      }
      transactions[dateString].push(newTransaction);
    }
  }

  // Expand ONE definition for one month into an isolated map and return its
  // occurrences there, sorted by landing date: `{ dateString, originalDate,
  // amount }` (originalDate only when a business-day adjustment moved it).
  // Nothing the real store holds — skips, modified instances, moves, other
  // series — can colour the result, and nothing is written anywhere. The
  // snowball projection reads clean scheduled amounts through it
  // (DebtSnowballUI.getRecurringOccurrencesForMonth delegates here) and
  // nextOccurrenceAfter reads the schedule through it.
  static expandIsolated(recurringTransaction, year, month) {
    if (!recurringTransaction?.startDate || !recurringTransaction?.recurrence) {
      return [];
    }
    const transactions = {};
    // Throwaway store for a throwaway manager. This has to cover everything
    // applyRecurringTransactions can call on a store. Keep this list in step
    // with the `this.store.*` calls in this file (TEST 68 reads both).
    const readOnly = (name) => () => {
      throw new Error(
        `expandIsolated's throwaway store is read-only; something called ` +
          `${name}(). An isolated expansion must not mutate anything.`
      );
    };
    const dummyStore = {
      getTransactions: () => transactions,
      getRecurringTransactions: () => [recurringTransaction],
      getSkippedTransactions: () => ({}),
      isTransactionSkipped: () => false,
      // Reachable: _clearRecurringExpansions tombstones any instance carrying
      // an id. Rows built here have none, and dropping a tombstone for a
      // throwaway map is the right no-op either way.
      trackDeletedTransaction: () => { },
      saveData: () => { },
      debouncedSave: () => { },
      // Not reachable from applyRecurringTransactions today. Present so the
      // shape is complete, and loud rather than silent if a future path does
      // reach one — a no-op would swallow a real mutation.
      addRecurringTransaction: readOnly("addRecurringTransaction"),
      updateRecurringTransaction: readOnly("updateRecurringTransaction"),
      updateTransaction: readOnly("updateTransaction"),
      deleteTransaction: readOnly("deleteTransaction"),
      setTransactionSkipped: readOnly("setTransactionSkipped"),
      cancelMoveTransaction: readOnly("cancelMoveTransaction"),
      rekeyMovedTransaction: readOnly("rekeyMovedTransaction"),
      // A pure read (the one bank-status rule), reached only by a series
      // split; answered by the real rule so it can never disagree.
      getBankStatus: (t) => TransactionStore.prototype.getBankStatus.call(null, t),
    };
    const manager = new RecurringTransactionManager(dummyStore);
    manager.applyRecurringTransactions(year, month);
    const occurrences = [];
    Object.keys(transactions).forEach((dateString) => {
      transactions[dateString].forEach((t) => {
        if (t.recurringId === recurringTransaction.id) {
          const occurrence = { dateString, amount: Number(t.amount) || 0 };
          if (t.originalDate) occurrence.originalDate = t.originalDate;
          occurrences.push(occurrence);
        }
      });
    });
    occurrences.sort((a, b) => a.dateString.localeCompare(b.dateString));
    return occurrences;
  }

  // Landing date of the series' next occurrence after the one landing on
  // `fromDate`, or null when there is none within NEXT_OCCURRENCE_LOOKAHEAD
  // months (the series ended, ran out of occurrences, or recurs more rarely
  // than that). `occurrenceKey` (the scheduled date, when known) keeps a
  // business-day-adjusted twin of this occurrence from being taken for the next
  // one.
  //
  // This is the SCHEDULE, not what the calendar currently shows: a skipped next
  // occurrence still counts (the period turns over whether or not it holds
  // money), and the allocation flags are dropped before expanding, because the
  // rolling-bucket materialization guards in addRecurringTransactionToDate
  // depend on today and would hide past periods from the schedule.
  nextOccurrenceAfter(rt, fromDate, occurrenceKey = null) {
    const from = Utils.parseDateString(fromDate);
    if (!rt || !from) return null;
    const schedule = { ...rt };
    delete schedule.allocated;
    delete schedule.autoCloseout;
    for (let i = 0; i <= RecurringTransactionManager.NEXT_OCCURRENCE_LOOKAHEAD; i++) {
      const month = new Date(from.getFullYear(), from.getMonth() + i, 1, 12, 0, 0);
      const occurrences = RecurringTransactionManager.expandIsolated(
        schedule,
        month.getFullYear(),
        month.getMonth()
      );
      const next = occurrences.find(
        (o) =>
          o.dateString > fromDate &&
          (!occurrenceKey || (o.originalDate || o.dateString) > occurrenceKey)
      );
      if (next) return next.dateString;
    }
    return null;
  }

  // The series' first occurrence whose SCHEDULED date is on/after `fromDate`,
  // as `{ scheduled, landing }`, or null when there is none within
  // NEXT_OCCURRENCE_LOOKAHEAD months. Read from the schedule the same way
  // nextOccurrenceAfter is (skips and hand edits don't count). The search
  // starts a month early because a backward business-day adjustment can land
  // an occurrence scheduled early in fromDate's month in the month before.
  occurrenceOnOrAfter(rt, fromDate) {
    const from = Utils.parseDateString(fromDate);
    if (!rt || !from) return null;
    const schedule = { ...rt };
    delete schedule.allocated;
    delete schedule.autoCloseout;
    for (let i = -1; i <= RecurringTransactionManager.NEXT_OCCURRENCE_LOOKAHEAD; i++) {
      const month = new Date(from.getFullYear(), from.getMonth() + i, 1, 12, 0, 0);
      const hit = RecurringTransactionManager.expandIsolated(
        schedule,
        month.getFullYear(),
        month.getMonth()
      ).find((o) => (o.originalDate || o.dateString) >= fromDate);
      if (hit) {
        return { scheduled: hit.originalDate || hit.dateString, landing: hit.dateString };
      }
    }
    return null;
  }


  countOccurrencesBefore(rt, beforeDate) {
    const startDate = Utils.parseDateString(rt.startDate);
    // Same unusable-startDate case applyRecurringTransactions guards: with no
    // anchor there are no occurrences to count, and every branch below would
    // deref the null.
    if (!startDate || !beforeDate) {
      return 0;
    }
    let count = 0;

    // Count of occurrences strictly before `beforeDate`, with index 0 = startDate.
    // For day-stepped intervals, ceil(days/step) gives the right answer for both
    // boundary days and non-boundary days. For month-stepped intervals, the count
    // is the number of completed step-periods plus 1 if the anniversary in the
    // current period has already passed (beforeDate.day > startDate.day).
    const daysStep = (step) => {
      const d = this.daysBetween(startDate, beforeDate);
      if (d <= 0) return 0;
      return Math.ceil(d / step);
    };
    const monthsStep = (step, lastDayOfMonth = false) => {
      const monthsDiff =
        (beforeDate.getFullYear() - startDate.getFullYear()) * 12 +
        (beforeDate.getMonth() - startDate.getMonth());
      if (monthsDiff < 0) return 0;
      const k = Math.floor(monthsDiff / step);
      const remainder = monthsDiff % step;
      if (remainder !== 0) {
        // Most recent anniversary is in a prior period — definitely passed
        return k + 1;
      }
      // Anniversary is in the current period; counted only if it has passed.
      // It falls where the expansion puts it: the month's last day for a
      // "last day of every month" series (a Jun 30 start pays Jul 31, which
      // comparing against the start's 30 counted as already past), otherwise
      // the start day clamped to the month.
      const daysInMonth = new Date(
        beforeDate.getFullYear(),
        beforeDate.getMonth() + 1,
        0
      ).getDate();
      const anniversaryDay = lastDayOfMonth
        ? daysInMonth
        : Math.min(startDate.getDate(), daysInMonth);
      return k + (beforeDate.getDate() > anniversaryDay ? 1 : 0);
    };

    switch (rt.recurrence) {
      case "once":
        count = beforeDate > startDate ? 1 : 0;
        break;
      case "daily":
        count = Math.max(0, this.daysBetween(startDate, beforeDate));
        break;

      case "weekly":
        count = daysStep(7);
        break;

      case "bi-weekly":
        count = daysStep(14);
        break;

      case "monthly":
        if (rt.daySpecific) {
          const parsed = this.parseDaySpecificData(rt.daySpecificData);
          if (parsed) {
            // Compared as calendar dates: getNthDayOfMonth returns local
            // MIDNIGHT while startDate/beforeDate are noon, so comparing Date
            // objects would be off by one at both ends.
            const startStr = Utils.formatDateString(startDate);
            const beforeStr = Utils.formatDateString(beforeDate);
            let y = startDate.getFullYear();
            let m = startDate.getMonth();
            const endY = beforeDate.getFullYear();
            const endM = beforeDate.getMonth();
            while (y < endY || (y === endY && m <= endM)) {
              const occDate = this.getNthDayOfMonth(
                y, m, parsed.dayOfWeek, parsed.occurrence
              );
              const occStr = occDate ? Utils.formatDateString(occDate) : null;
              if (occStr && occStr >= startStr && occStr < beforeStr) {
                count++;
              }
              m++;
              if (m > 11) { m = 0; y++; }
            }
            break;
          }
        }
        count = monthsStep(1, rt.lastDayOfMonth === true);
        break;

      case "semi-monthly": {
        const {
          first: firstDay,
          second: secondDay,
          isLastDay,
        } = this._semiMonthlyDays(rt);
        const startMs = new Date(
          startDate.getFullYear(),
          startDate.getMonth(),
          startDate.getDate(),
          12, 0, 0
        ).getTime();
        const beforeMs = new Date(
          beforeDate.getFullYear(),
          beforeDate.getMonth(),
          beforeDate.getDate(),
          12, 0, 0
        ).getTime();
        let y = startDate.getFullYear();
        let m = startDate.getMonth();
        const endY = beforeDate.getFullYear();
        const endM = beforeDate.getMonth();
        while (y < endY || (y === endY && m <= endM)) {
          const lastDayThisMonth = new Date(y, m + 1, 0).getDate();
          const day1 = Math.min(firstDay, lastDayThisMonth);
          const day2 = isLastDay
            ? lastDayThisMonth
            : Math.min(secondDay, lastDayThisMonth);
          [day1, day2].forEach((d) => {
            const occMs = new Date(y, m, d, 12, 0, 0).getTime();
            if (occMs >= startMs && occMs < beforeMs) count++;
          });
          m++;
          if (m > 11) { m = 0; y++; }
        }
        break;
      }

      case "quarterly":
        count = monthsStep(3);
        break;

      case "semi-annual":
        count = monthsStep(6);
        break;

      case "yearly":
        count = beforeDate.getFullYear() - startDate.getFullYear();
        // The next anniversary in beforeDate's year is at (startDate.month, startDate.day);
        // if (beforeDate.month, beforeDate.day) is past it, that anniversary has happened.
        if (
          beforeDate.getMonth() > startDate.getMonth() ||
          (beforeDate.getMonth() === startDate.getMonth() &&
            beforeDate.getDate() > startDate.getDate())
        ) {
          count++;
        }
        break;

      case "custom": {
        if (rt.customInterval) {
          const intervalValue = rt.customInterval.value || 1;
          if (rt.customInterval.unit === "days") {
            count = daysStep(intervalValue);
          } else if (rt.customInterval.unit === "weeks") {
            count = daysStep(intervalValue * 7);
          } else if (rt.customInterval.unit === "months") {
            count = monthsStep(intervalValue);
          }
        }
        break;
      }
    }

    return Math.max(0, count);
  }


  // The amount a series-scope edit ("future" / "all") writes into the series
  // DEFINITION. A drawn recurring-allocation bucket's `amount` is its
  // REMAINDER (debited in place), and the edit form is pre-filled with it, so
  // a save that only renamed the bucket would otherwise write the remainder
  // into the definition and shrink every later period. So when the clicked
  // row is a bucket of an allocation series and the amount field was left
  // alone, the definition keeps its own amount; a typed change is taken as
  // the new period amount. Known edge: the floor-suggestion Apply button
  // (transaction-ui-daydetail.js) that happens to suggest exactly the current
  // remainder reads as "unchanged" and leaves the definition as it was.
  _seriesAmountForEdit(transaction, recurringTransaction, updatedTransaction) {
    const cents = (v) => Math.round((Number(v) || 0) * 100);
    const isBucket =
      transaction.allocated === true && recurringTransaction.allocated === true;
    const amountUnchanged =
      cents(updatedTransaction.amount) === cents(transaction.amount);
    return isBucket && amountUnchanged && Number.isFinite(recurringTransaction.amount)
      ? recurringTransaction.amount
      : updatedTransaction.amount;
  }


  // Hand the per-occurrence state of `oldRt` from `cutoffStr` on to the series
  // a "this and future" split just created. The old series is ended the day
  // before the cutoff, and an occurrence is inside a series' window by its
  // LANDING date, so the rows the old series stops generating are exactly
  // those dated on/after the cutoff. Anything the old series had recorded
  // about those occurrences has to follow them, or the new series expands the
  // same occurrence a second time (a modified instance left behind is counted
  // twice), a skip is lost (the skipped occurrence comes back) and a move
  // stops suppressing the original date (the moved occurrence is paid twice).
  //
  // Four kinds of state, each written through the store so it is timestamped
  // for the cloud merge:
  //   (a) persisted rows of the old series (modified instances, id-bearing
  //       rows), except the clicked one;
  //   (b) skips — recorded as skip EVENTS on both ids, never spliced;
  //   (c) move records, re-keyed to the new id;
  //   (d) moved copies (`originalRecurringId`) of occurrences from the cutoff.
  //
  // Rows (a) and (d) ADOPT the new values field by field: a field still equal
  // to the old definition's was never hand-edited, so it takes the split's
  // value; one that differs is a hand edit and is kept. A posted row (bank
  // status "cleared") is a fact about what the bank did and keeps every field.
  _migrateOccurrenceState(oldRt, newId, cutoffStr, newValues, clickedDate, clickedIndex) {
    if (!oldRt || !oldRt.id || !newId || typeof cutoffStr !== "string") {
      return;
    }
    const oldId = oldRt.id;
    const cents = (v) => Math.round((Number(v) || 0) * 100);
    const adopt = (t, updates) => {
      if (this.store.getBankStatus(t) !== "cleared") {
        if (cents(t.amount) === cents(oldRt.amount)) {
          updates.amount = newValues.amount;
        }
        if (t.type === oldRt.type) {
          updates.type = newValues.type;
        }
        if (t.description === oldRt.description) {
          updates.description = newValues.description;
        }
      }
      const finalType = updates.type !== undefined ? updates.type : t.type;
      if (finalType !== "expense") {
        updates.settled = undefined;
        updates.allocated = undefined;
        updates.autoCloseout = undefined;
        updates.closeoutDate = undefined;
      }
      return updates;
    };

    // (a) + (d): collect first, then write — updateTransaction replaces the
    // row object in place, so positions stay valid.
    const transactions = this.store.getTransactions();
    const pending = [];
    Object.keys(transactions).forEach((dateKey) => {
      const list = transactions[dateKey];
      if (!Array.isArray(list)) return;
      list.forEach((t, i) => {
        if (!t || typeof t !== "object") return;
        if (dateKey === clickedDate && i === clickedIndex) return;
        if (
          t.recurringId === oldId &&
          (t.modifiedInstance === true || t.id) &&
          dateKey >= cutoffStr
        ) {
          pending.push([dateKey, i, adopt(t, { recurringId: newId })]);
        } else if (
          t.originalRecurringId === oldId &&
          typeof t.movedFrom === "string" &&
          t.movedFrom >= cutoffStr
        ) {
          pending.push([dateKey, i, adopt(t, { originalRecurringId: newId })]);
        }
      });
    });
    pending.forEach(([dateKey, i, updates]) => {
      this.store.updateTransaction(dateKey, i, updates);
    });

    // (b) skips
    const skipped = this.store.getSkippedTransactions();
    Object.keys(skipped)
      .filter(
        (skipDate) =>
          skipDate >= cutoffStr &&
          Array.isArray(skipped[skipDate]) &&
          skipped[skipDate].includes(oldId)
      )
      .forEach((skipDate) => {
        this.store.setTransactionSkipped(skipDate, oldId, false);
        this.store.setTransactionSkipped(skipDate, newId, true);
      });

    // (c) move records
    const moves = this.store.movedTransactions || {};
    Object.keys(moves)
      .map((key) => moves[key])
      .filter(
        (move) =>
          move &&
          move.recurringId === oldId &&
          typeof move.fromDate === "string" &&
          move.fromDate >= cutoffStr
      )
      .forEach((move) => {
        this.store.rekeyMovedTransaction(oldId, newId, move.fromDate);
      });
  }


  editTransaction(date, index, updatedTransaction, editScope) {
    const transactions = this.store.getTransactions();
    if (!transactions[date] || !transactions[date][index]) {
      return false;
    }
    const transaction = transactions[date][index];

    const isRecurring = transaction.recurringId !== undefined;

    if (isRecurring) {
      this.invalidateCache();
    }

    if (!isRecurring || editScope === "this") {
      this.store.updateTransaction(date, index, {
        ...updatedTransaction,
        modifiedInstance: isRecurring ? true : undefined,
      });
      return true;
    }

    const recurringId = transaction.recurringId;
    const recurringTransaction = this.getRecurringTransactionById(recurringId);

    // Both scoped edits rewrite the SERIES, so neither can run without its
    // definition. An instance can outlive its definition (a cloud merge that
    // keeps a modified instance while the other device's tombstone removes
    // the series), so fall back to editing just this occurrence.
    if (!recurringTransaction) {
      console.warn(
        `Recurring definition ${recurringId} is missing; editing this occurrence only.`
      );
      this.store.updateTransaction(date, index, {
        ...updatedTransaction,
        modifiedInstance: true,
      });
      return true;
    }

    if (editScope === "future") {
      const startDate = Utils.parseDateString(date);
      // Anchor the new series on the SCHEDULED occurrence date, not the
      // business-day-adjusted landing date the instance rendered on. Splitting
      // at the landing date silently rewrites the recurrence pattern — e.g. a
      // monthly bill due the 1st, adjusted back to Fri Oct 30, would become
      // "monthly on the 30th" from the split forward.
      let scheduledStart = transaction.originalDate
        ? Utils.parseDateString(transaction.originalDate)
        : startDate;
      // Month-end clamp. A monthly series due on the 29th-31st lands on the
      // last day of every shorter month, and anchoring the new series on that
      // clamped occurrence would rewrite the pattern (split on Feb 28, a bill
      // due the 29th becomes "monthly on the 28th"). So a clamped occurrence is
      // edited IN PLACE (a modified instance of the old series) and the new
      // series starts at the next occurrence instead — which is never clamped,
      // because every month that follows a short month has 31 days.
      const originalStart = Utils.parseDateString(recurringTransaction.startDate);
      let editClickedInPlace = false;
      if (
        recurringTransaction.recurrence === "monthly" &&
        !recurringTransaction.daySpecific &&
        recurringTransaction.lastDayOfMonth !== true &&
        originalStart &&
        scheduledStart &&
        originalStart.getDate() > scheduledStart.getDate()
      ) {
        const next = new Date(
          scheduledStart.getFullYear(),
          scheduledStart.getMonth() + 1,
          originalStart.getDate(),
          12, 0, 0
        );
        if (next.getDate() === originalStart.getDate()) {
          editClickedInPlace = true;
          scheduledStart = next;
        }
      }
      // Split boundary for ending the old series / clearing skips: the earlier
      // of the scheduled and landing dates, so the edited occurrence can't
      // re-expand from the old series whichever direction the adjustment moved.
      // When the clicked occurrence stays with the old series, the boundary is
      // the NEXT occurrence's, computed the same way.
      const splitLanding = editClickedInPlace
        ? this.adjustForBusinessDay(
            scheduledStart,
            recurringTransaction.businessDayAdjustment
          ).adjustedDate
        : startDate;
      const splitCutoff =
        scheduledStart < splitLanding ? scheduledStart : splitLanding;
      if (editClickedInPlace) {
        this.store.updateTransaction(date, index, {
          ...updatedTransaction,
          modifiedInstance: true,
        });
        // Nothing left for a new series to carry: the old one ends (or runs
        // out of occurrences) before the next occurrence's landing date.
        const nextLandingString = Utils.formatDateString(splitLanding);
        const endedBefore =
          typeof recurringTransaction.endDate === "string" &&
          recurringTransaction.endDate &&
          recurringTransaction.endDate < nextLandingString;
        const exhausted =
          recurringTransaction.maxOccurrences &&
          recurringTransaction.maxOccurrences -
            this.countOccurrencesBefore(recurringTransaction, scheduledStart) < 1;
        if (endedBefore || exhausted) {
          this.store.saveData();
          return true;
        }
      }
      const newRecurringId = Utils.generateUniqueId();

      const newRecurringTransaction = {
        id: newRecurringId,
        startDate: Utils.formatDateString(scheduledStart),
        amount: updatedTransaction.amount,
        type: updatedTransaction.type,
        description: updatedTransaction.description,
        recurrence: recurringTransaction.recurrence,
      };
      if (recurringTransaction.daySpecific) {
        newRecurringTransaction.daySpecific = recurringTransaction.daySpecific;
        newRecurringTransaction.daySpecificData =
          recurringTransaction.daySpecificData;
      }

      if (recurringTransaction.businessDayAdjustment) {
        newRecurringTransaction.businessDayAdjustment =
          recurringTransaction.businessDayAdjustment;
      }

      if (recurringTransaction.semiMonthlyDays) {
        newRecurringTransaction.semiMonthlyDays = [
          ...recurringTransaction.semiMonthlyDays,
        ];
      }
      if (recurringTransaction.semiMonthlyLastDay) {
        newRecurringTransaction.semiMonthlyLastDay = true;
      }
      if (recurringTransaction.lastDayOfMonth) {
        newRecurringTransaction.lastDayOfMonth = true;
      }

      if (recurringTransaction.customInterval) {
        newRecurringTransaction.customInterval = {
          ...recurringTransaction.customInterval,
        };
      }

      if (recurringTransaction.settled !== undefined) {
        newRecurringTransaction.settled = recurringTransaction.settled;
      }
      // Allocation-bucket flags only carry over while the series remains an
      // expense — carrying them across a type change off expense would create
      // a phantom recurring allocation (e.g. income flagged as a reserve).
      if (updatedTransaction.type === "expense") {
        if (recurringTransaction.allocated !== undefined) {
          newRecurringTransaction.allocated = recurringTransaction.allocated;
        }
        if (recurringTransaction.autoCloseout !== undefined) {
          newRecurringTransaction.autoCloseout = recurringTransaction.autoCloseout;
        }
        // Carry floor-suggestion settings across the split. Demand history is
        // stamped with the OLD series id, so the new series starts its warm-up
        // over — but the user's opt-in and floor survive.
        if (recurringTransaction.autoAdjustFloor === true) {
          newRecurringTransaction.autoAdjustFloor = true;
          if (recurringTransaction.floorAmount !== undefined) {
            newRecurringTransaction.floorAmount = recurringTransaction.floorAmount;
          }
        }
      }
      // TRANSFER the free-funds designation — it must move, not be copied, and
      // it must not be left behind. The store enforces a single holder, so a
      // copy would leave the most-recently-modified tie-break choosing which
      // series the calendar reads, and a flag left on the ended series would
      // show that series' stale last bucket (or nothing once it has no
      // instance on/before today). A split that moves the type off expense
      // leaves no allocation series to designate, so the flag is dropped.
      if (recurringTransaction.freeFunds === true) {
        delete recurringTransaction.freeFunds;
        if (
          updatedTransaction.type === "expense" &&
          newRecurringTransaction.allocated === true
        ) {
          newRecurringTransaction.freeFunds = true;
        }
      }
      if (recurringTransaction.debtId) {
        newRecurringTransaction.debtId = recurringTransaction.debtId;
      }
      if (recurringTransaction.debtRole) {
        newRecurringTransaction.debtRole = recurringTransaction.debtRole;
      }
      if (recurringTransaction.debtName) {
        newRecurringTransaction.debtName = recurringTransaction.debtName;
      }

      if (recurringTransaction.endDate) {
        const originalEndDate = Utils.parseDateString(
          recurringTransaction.endDate
        );
        if (originalEndDate && originalEndDate >= splitLanding) {
          newRecurringTransaction.endDate = recurringTransaction.endDate;
        }
      }

      // A drawn recurring-allocation bucket's edit form is pre-filled with its
      // REMAINDER, not the period amount (see _seriesAmountForEdit).
      const seriesAmount = this._seriesAmountForEdit(
        transaction,
        recurringTransaction,
        updatedTransaction
      );
      newRecurringTransaction.amount = seriesAmount;

      if (recurringTransaction.maxOccurrences) {
        const occurrencesBefore = this.countOccurrencesBefore(
          recurringTransaction,
          scheduledStart
        );

        // Floor at 1, never "leave it off". The occurrence being edited IS an
        // occurrence of the new series, so the remainder can never legitimately
        // be zero — and omitting the field means NO CAP, not "none left".
        // countOccurrencesBefore is an arithmetic estimate (business-day
        // adjustments and Nth-weekday rules can put it a step out).
        newRecurringTransaction.maxOccurrences = Math.max(
          1,
          recurringTransaction.maxOccurrences - occurrencesBefore
        );
      }
      if (recurringTransaction) {
        const endDate = new Date(splitCutoff);
        endDate.setDate(endDate.getDate() - 1);
        this.store.updateRecurringTransaction(recurringId, {
          endDate: Utils.formatDateString(endDate),
        });
      }
      this.store.addRecurringTransaction(newRecurringTransaction);
      // Everything the old series recorded about its occurrences from the
      // cutoff on now belongs to the new one. The clicked row is handled
      // below (or stays with the old series when edited in place).
      this._migrateOccurrenceState(
        recurringTransaction,
        newRecurringId,
        Utils.formatDateString(splitCutoff),
        {
          amount: seriesAmount,
          type: updatedTransaction.type,
          description: updatedTransaction.description,
        },
        date,
        index
      );
      // A clicked occurrence edited in place (month-end clamp, above) stays
      // with the old series; there is nothing to re-point.
      const instanceUpdates = editClickedInPlace ? null : {
        amount: updatedTransaction.amount,
        type: updatedTransaction.type,
        description: updatedTransaction.description,
        recurringId: newRecurringId,
      };
      // The clicked instance would otherwise keep stale expense-only flags
      // through the spread merge when the series' type moves off expense.
      if (instanceUpdates) {
        if (updatedTransaction.type !== "expense") {
          instanceUpdates.settled = undefined;
          instanceUpdates.allocated = undefined;
          instanceUpdates.autoCloseout = undefined;
          instanceUpdates.closeoutDate = undefined;
        }
        this.store.updateTransaction(date, index, instanceUpdates);
      }

      this.store.saveData();
      return true;
    }

    if (editScope === "all") {
      if (recurringTransaction) {
        // Clear expense-only allocation flags when the series' type moves off
        // expense (mirrors the future-scope guard above) so neither the
        // definition nor its expanded instances linger as phantom buckets.
        const clearAllocation =
          updatedTransaction.type !== "expense" &&
          recurringTransaction.allocated === true;
        const seriesAmount = this._seriesAmountForEdit(
          transaction,
          recurringTransaction,
          updatedTransaction
        );
        const recurringUpdates = {
          amount: seriesAmount,
          type: updatedTransaction.type,
          description: updatedTransaction.description,
        };
        if (clearAllocation) {
          recurringUpdates.allocated = undefined;
          recurringUpdates.autoCloseout = undefined;
          // Floor-suggestion settings only make sense on an allocation series.
          recurringUpdates.autoAdjustFloor = undefined;
          recurringUpdates.floorAmount = undefined;
          // Same for the free-funds designation. getFreeFundsRecurringId also
          // requires `allocated`, so the holder already lapses — but a flag
          // left lying on the definition would re-designate this series the
          // moment anything set `allocated` on it again.
          recurringUpdates.freeFunds = undefined;
        }
        this.store.updateRecurringTransaction(recurringId, recurringUpdates);
        Object.keys(transactions).forEach((dateKey) => {
          transactions[dateKey].forEach((t, i) => {
            // Other modified instances stay as they are (hand edits and
            // posted rows are history), but the row the user actually edited
            // takes what they typed even when it is a modified instance —
            // which any bank-status stamp or settle makes it. Its amount is
            // the form's own figure: for a drawn bucket that is the remainder
            // it was pre-filled with, not the series amount.
            const isClicked = dateKey === date && i === index;
            if (
              t.recurringId === recurringId &&
              (!t.modifiedInstance || isClicked)
            ) {
              const instanceUpdates = {
                amount: isClicked ? updatedTransaction.amount : seriesAmount,
                type: updatedTransaction.type,
                description: updatedTransaction.description,
              };
              if (clearAllocation) {
                instanceUpdates.allocated = undefined;
                instanceUpdates.autoCloseout = undefined;
                instanceUpdates.closeoutDate = undefined;
              }
              this.store.updateTransaction(dateKey, i, instanceUpdates);
            }
          });
        });

        return true;
      }
    }

    return false;
  }


  // End a series the day before `date`: every occurrence dated on/after it
  // (persisted instances tombstoned, pure expansions dropped), every moved
  // copy of one, and every skip from there on go, and the definition's
  // endDate is set so expansion never brings them back. Past occurrences are
  // left exactly as they are. "Delete all future" and Convert to Debt both
  // end a series this way.
  endSeriesFrom(recurringId, date) {
    const currentDate = Utils.parseDateString(date);
    if (!recurringId || !currentDate) return false;
    this.invalidateCache();
    const transactions = this.store.getTransactions();
    const recurringTransaction =
      this.getRecurringTransactionById(recurringId);
    if (recurringTransaction) {
      const endDate = new Date(currentDate);
      endDate.setDate(endDate.getDate() - 1);
      const newEnd = Utils.formatDateString(endDate);
      // Only ever shortens the series. Convert to Debt can end a series that
      // already ended (its prefill falls back to today), and writing a later
      // endDate would bring back the occurrences between the two.
      const oldEnd = recurringTransaction.endDate;
      if (!(typeof oldEnd === "string" && Utils.parseDateString(oldEnd) && oldEnd <= newEnd)) {
        this.store.updateRecurringTransaction(recurringId, { endDate: newEnd });
      }
    }
    Object.keys(transactions).forEach((dateKey) => {
      if (Utils.parseDateString(dateKey) >= currentDate) {
        const newTransactions = transactions[dateKey].filter((t) => {
          if (t.recurringId !== recurringId) {
            return true;
          }
          // Tombstone persisted (id-bearing) instances so a sync-merge
          // can't resurrect them past the new endDate.
          this.store.trackDeletedTransaction(t.id);
          return false;
        });

        if (newTransactions.length === 0) {
          delete transactions[dateKey];
        } else {
          transactions[dateKey] = newTransactions;
        }
      }
    });
    // Moved copies of the occurrences just deleted. A copy carries
    // `originalRecurringId`, not `recurringId`, so the filter above never
    // sees it, and it would keep charging the bill the user just ended on
    // the date it was moved to. Deleted through the store so each is
    // tombstoned and refunds any bucket it drew from; highest index first
    // so the positions still to visit stay valid. Its move record goes
    // with it.
    const copies = [];
    Object.keys(transactions).forEach((dateKey) => {
      const list = transactions[dateKey];
      if (!Array.isArray(list)) return;
      list.forEach((t, i) => {
        if (
          t &&
          t.originalRecurringId === recurringId &&
          typeof t.movedFrom === "string" &&
          t.movedFrom >= date
        ) {
          copies.push([dateKey, i, t.movedFrom]);
        }
      });
    });
    copies
      .sort((a, b) => b[1] - a[1])
      .forEach(([dateKey, i, movedFrom]) => {
        this.store.deleteTransaction(dateKey, i);
        this.store.cancelMoveTransaction(recurringId, movedFrom);
      });
    // Skips on/after the deleted occurrence no longer describe anything
    // the series will generate. Cleared as skip EVENTS, so the cloud
    // merge's union of skip lists can't bring them back.
    const skippedTransactions = this.store.getSkippedTransactions();
    Object.keys(skippedTransactions)
      .filter(
        (skipDate) =>
          skipDate >= date &&
          Array.isArray(skippedTransactions[skipDate]) &&
          skippedTransactions[skipDate].includes(recurringId)
      )
      .forEach((skipDate) => {
        this.store.setTransactionSkipped(skipDate, recurringId, false);
      });

    this.store.debouncedSave();
    return true;
  }

  deleteTransaction(date, index, deleteFuture) {
    const transactions = this.store.getTransactions();
    if (!transactions[date] || !transactions[date][index]) {
      return false;
    }
    const transaction = transactions[date][index];

    if (transaction.recurringId) {
      this.invalidateCache();
      if (deleteFuture) {
        this.endSeriesFrom(transaction.recurringId, date);
      } else {
        this.store.setTransactionSkipped(date, transaction.recurringId, true);
      }

      return true;
    } else {
      this.store.deleteTransaction(date, index);
      return true;
    }
  }
}
