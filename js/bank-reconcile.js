// Bank Reconciliation UI
//
// Lets the user upload a Suncoast Credit Union transaction-history CSV and
// compares it against the app's data over the statement's date window to find:
//   - bank lines missing from the app (you forgot to log them)
//   - amount mismatches (same purchase, wrong amount entered)
//   - app entries the bank hasn't cleared yet (unsettled / expected)
//
// Everything is parsed and compared 100% in the browser (FileReader); nothing
// is uploaded anywhere, consistent with the app's offline-first model.
//
// CRITICAL: the comparison set must include recurring transactions expanded
// into concrete dates (via RecurringTransactionManager.applyRecurringTransactions),
// not just the materialized one-time `transactions` map — otherwise recurring
// debits (subscriptions, ACH) look "missing" when they are actually logged.

class BankReconcileUI {

  constructor(store, recurringManager, onChange, onOpenDay) {
    this.store = store;
    this.recurringManager = recurringManager;
    this.onChange = typeof onChange === "function" ? onChange : () => {};
    // Opens the calendar's day modal for a given ISO date. Lets the user click a
    // reconcile row to jump straight to that day's transactions for context or
    // a manual edit; the reconcile modal stays open underneath (stacked).
    this.onOpenDay = typeof onOpenDay === "function" ? onOpenDay : () => {};

    // Match a bank line to an app entry when the signed amount is equal and the
    // dates are within this many days (Transaction Date vs the day it was
    // logged routinely differ by 1, sometimes 2). When the two also share a
    // distinctive payee word, pass 1 stretches this to unsettledToleranceDays —
    // see _exactMatchPass.
    this.toleranceDays = 2;
    // Unsettled expenses are explicitly waiting to clear and can sit for days
    // before posting, so give them a wider match window than settled entries.
    this.unsettledToleranceDays = 7;
    // A second pass pairs near-but-not-equal amounts (tip/auth drift, e.g. a
    // $41.61 pending hold that settles at $46.61) as "needs review".
    this.amountReviewThreshold = 6; // dollars

    // Pass 3 (name-assisted) lets a shared distinctive word bridge a wider
    // amount gap than pass 2 allows. Guards keep it reliable:
    //  - nameMatchMinRatio: the smaller amount must be at least this fraction of
    //    the larger, so a name hit can't pair $20 with $200.
    //  - distinctiveMaxDocFreq: a shared word only counts if it appears on at
    //    most this many descriptions per side — common merchants that recur all
    //    over the statement (Amazon, Walmart) are excluded; rare names qualify.
    //  - nameMinTokenLen: shared word must be at least this long (prefix-tolerant
    //    for bank truncation like YAIMARAS -> "YAIMARAS BEA").
    this.nameMatchMinRatio = 0.5;
    this.distinctiveMaxDocFreq = 2;
    this.nameMinTokenLen = 4;
    // For the payee-conflict block's app-side attestation only (_attestedIn's
    // strict mode): a prefix match counts when the shorter word is at least
    // this fraction of the longer one — a truncation, not a stem.
    this.attestMinPrefixRatio = 0.6;
    // Dropped from name tokens: transaction-type noise and generic business
    // words that aren't distinguishing on their own.
    this._nameStopwords = new Set([
      "THE", "AND", "FOR", "INC", "LLC", "CORP", "COM", "BILL", "ONLINE",
      "STORE", "SUPERCENTER", "MKTPL", "RETA", "PURCHASE", "PAYMENT",
      "WITHDRAWAL", "DEPOSIT", "RECURRING", "DEBIT", "CARD", "POS", "ACH",
      "ATM", "WWW", "SUB", "USA",
    ]);

    this.result = null;
    this._escHandler = null;
    this._closeBound = false;
  }

  // ---- Modal lifecycle ---------------------------------------------------

  show() {
    const modal = document.getElementById("bankReconcileModal");
    if (!modal) return;
    this.result = null;
    this._renderUploadState();
    modal.style.display = "block";
    modal.setAttribute("aria-hidden", "false");
    ModalManager.openModal(modal);

    if (!this._closeBound) {
      const closeBtn = document.getElementById("bankReconcileClose");
      if (closeBtn) {
        const close = () => this.hide();
        closeBtn.addEventListener("click", close);
        closeBtn.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            close();
          }
        });
      }
      this._closeBound = true;
    }

    if (!this._escHandler) {
      this._escHandler = (e) => {
        if (e.key !== "Escape") return;
        // A day modal opened from a reconcile row stacks on top of this one.
        // Run in the capture phase (before TransactionUI's bubble-phase Escape
        // handler closes that day modal) and only act when we're actually the
        // topmost modal, so Escape dismisses the stacked day modal first and
        // leaves the reconcile report in place.
        if (ModalManager.topModal() !== modal) return;
        this.hide();
      };
      document.addEventListener("keydown", this._escHandler, true);
    }
  }

  hide() {
    const modal = document.getElementById("bankReconcileModal");
    if (!modal) return;
    modal.style.display = "none";
    modal.setAttribute("aria-hidden", "true");
    ModalManager.closeModal(modal);
    if (this._escHandler) {
      document.removeEventListener("keydown", this._escHandler, true);
      this._escHandler = null;
    }
  }

  _renderUploadState() {
    const body = document.getElementById("bankReconcileBody");
    if (!body) return;
    body.innerHTML = `
      <p class="bank-reconcile-hint">
        Upload a Suncoast transaction-history CSV. It's compared against your
        calendar entries for the statement's date range, entirely on this device.
      </p>
      <div class="bank-reconcile-upload">
        <input type="file" id="bankReconcileFile" accept=".csv,text/csv" />
      </div>
      <div id="bankReconcileReport"></div>
    `;
    const input = document.getElementById("bankReconcileFile");
    if (input) {
      input.addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) this._handleFile(file);
      });
    }
  }

  _handleFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = this._parseSuncoastCsv(String(reader.result || ""));
        if (parsed.error) {
          Utils.showNotification(parsed.error, "error");
          return;
        }
        if (parsed.rows.length === 0) {
          Utils.showNotification("No transactions found in that CSV.", "error");
          return;
        }
        this._run(parsed.rows);
      } catch (err) {
        console.error("Bank reconcile parse error:", err);
        Utils.showNotification("Could not read that CSV file.", "error");
      }
    };
    reader.onerror = () => {
      Utils.showNotification("Could not read that file.", "error");
    };
    reader.readAsText(file);
  }

  // ---- CSV parsing (Suncoast format) -------------------------------------
  // Columns: Posted Date, Transaction Date, Description, Deposit, Withdrawal, Balance
  // - Withdrawals are parenthesized negatives.
  // - Pending holds show Balance $0.00 and put the (purchase) amount in the
  //   Deposit column even though it is an outflow.

  _parseSuncoastCsv(text) {
    const lines = this._splitCsvRows(text).filter(
      (cells) => cells.some((c) => c.trim() !== "")
    );
    if (lines.length === 0) return { rows: [], error: "That file is empty." };

    const header = lines[0].map((h) => h.trim().toLowerCase());
    const idx = {
      posted: header.indexOf("posted date"),
      txn: header.indexOf("transaction date"),
      desc: header.indexOf("description"),
      deposit: header.indexOf("deposit"),
      withdrawal: header.indexOf("withdrawal"),
      balance: header.indexOf("balance"),
    };
    if (idx.txn === -1 || idx.desc === -1 || idx.deposit === -1 || idx.withdrawal === -1) {
      return {
        rows: [],
        error: "That doesn't look like a Suncoast CSV (expected Transaction Date / Deposit / Withdrawal columns).",
      };
    }

    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = lines[i];
      const txnRaw = (cells[idx.txn] || "").trim();
      const date = this._toIsoDate(txnRaw);
      if (!date) continue; // skip non-data rows (totals, blanks)

      // Posted Date is when the bank settled the line; used as the settle date
      // when clearing an unsettled app entry. Fall back to Transaction Date.
      const postedDate =
        idx.posted !== -1 ? this._toIsoDate((cells[idx.posted] || "").trim()) : null;

      const deposit = this._parseMoney(cells[idx.deposit]);
      const withdrawal = this._parseMoney(cells[idx.withdrawal]);
      const balance = idx.balance !== -1 ? this._parseMoney(cells[idx.balance]) : null;
      const description = (cells[idx.desc] || "").trim();
      // A pending hold shows Balance $0.00 AND carries its amount in the Deposit
      // column (never Withdrawal) — see the format note above. Gating on
      // `withdrawal === null` keeps a real posted debit that happens to zero the
      // account (Balance $0.00 with a Withdrawal amount) from being misread as a
      // hold, which would suppress its Settle / date-drift actions and give it
      // the wider unsettled match window.
      const pending =
        withdrawal === null && balance !== null && Math.abs(balance) < 0.005;

      let signed = null;
      if (withdrawal !== null) {
        signed = -Math.abs(withdrawal);
      } else if (deposit !== null) {
        // A pending "deposit" is the hold for a purchase -> treat as outflow.
        signed = pending ? -Math.abs(deposit) : Math.abs(deposit);
      } else {
        continue; // no amount on this row
      }

      rows.push({
        date,
        postedDate: postedDate || date,
        signed: Math.round(signed * 100) / 100,
        description,
        pending,
        matched: false,
      });
    }

    // Statement period is the posted-date range (what the bank export filters
    // on); see _statementWindow for why transaction date isn't used here.
    const dates = rows.map((r) => r.postedDate || r.date).sort();
    return {
      rows,
      window: dates.length ? { start: dates[0], end: dates[dates.length - 1] } : null,
    };
  }

  // Minimal CSV row splitter that respects double-quoted fields.
  _splitCsvRows(text) {
    const rows = [];
    let field = "";
    let row = [];
    let inQuotes = false;
    const pushField = () => {
      row.push(field);
      field = "";
    };
    const pushRow = () => {
      pushField();
      rows.push(row);
      row = [];
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        pushField();
      } else if (ch === "\n") {
        pushRow();
      } else if (ch === "\r") {
        // handled by the following \n, or ignore a lone CR
        if (text[i + 1] !== "\n") pushRow();
      } else {
        field += ch;
      }
    }
    // trailing field/row
    if (field !== "" || row.length > 0) pushRow();
    return rows;
  }

  _parseMoney(raw) {
    if (raw === undefined || raw === null) return null;
    let s = String(raw).trim();
    if (s === "") return null;
    const negative = s.includes("(");
    s = s.replace(/[$,()\s]/g, "");
    if (s === "") return null;
    const num = parseFloat(s);
    // Reject ±Infinity too ("1e999" in a statement column): isNaN alone would
    // let it through into match scoring and settled amounts.
    if (!Number.isFinite(num)) return null;
    return negative ? -num : num;
  }

  // Accepts M/D/YYYY (Suncoast) -> YYYY-MM-DD.
  _toIsoDate(raw) {
    if (!raw) return null;
    const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return null;
    const month = parseInt(m[1], 10);
    const day = parseInt(m[2], 10);
    const year = parseInt(m[3], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const parsed = new Date(0);
    parsed.setUTCFullYear(year, month - 1, day);
    if (parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  // ---- Build the app-side comparison set ---------------------------------

  _buildAppItems(startIso, endIso) {
    // Expand recurring definitions into concrete dated instances for every
    // month the window touches. This mutates the store's transactions map the
    // same way the calendar render does, so the recurring instances become
    // visible alongside one-time entries.
    const start = Utils.parseDateString(startIso);
    const end = Utils.parseDateString(endIso);
    const seenMonths = new Set();
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    while (cursor <= end) {
      const key = `${cursor.getFullYear()}-${cursor.getMonth()}`;
      if (!seenMonths.has(key)) {
        this.recurringManager.applyRecurringTransactions(
          cursor.getFullYear(),
          cursor.getMonth()
        );
        seenMonths.add(key);
      }
      cursor.setMonth(cursor.getMonth() + 1);
    }

    const transactions = this.store.getTransactions();
    const items = [];
    const day = new Date(start);
    while (day <= end) {
      const dateIso = Utils.formatDateString(day);
      const list = transactions[dateIso] || [];
      list.forEach((t, index) => {
        if (t.hidden === true) return;
        if (t.type === "balance") return; // anchor, not a cashflow line
        // Allocations (`allocated:true`) are set-aside buckets — funds reserved
        // for a purpose, not money that has left the account — so they never
        // appear on a bank statement. Exclude them so they aren't flagged
        // "missing" or matched against real bank lines. Draws against a bucket
        // carry `drawsFromAllocationId` (a regular expense) and ARE real
        // spending, so they stay in the comparison set.
        if (t.allocated === true) return;
        if (
          t.recurringId &&
          this.recurringManager.isTransactionSkipped(dateIso, t.recurringId)
        ) {
          return;
        }
        const amount = Math.abs(Number(t.amount) || 0);
        const signed = t.type === "income" ? amount : -amount;
        items.push({
          date: dateIso,
          index,
          id: t.id || null,
          recurringId: t.recurringId || null,
          amount: Math.round(amount * 100) / 100,
          signed: Math.round(signed * 100) / 100,
          type: t.type,
          description: typeof t.description === "string" ? t.description : "",
          settled: t.settled,
          // Engine-generated snowball payoff rows are real money leaving the
          // account, so they stay in the comparison set (or the bank line reads
          // as "missing from app") — but they are derived data the projection
          // re-materializes every render, so they must not be offered for
          // re-dating or re-amounting. See _relocateEntry / _fixAmount.
          snowballGenerated: t.snowballGenerated === true,
          matched: false,
        });
      });
      day.setDate(day.getDate() + 1);
    }
    return items;
  }

  // ---- Reconciliation ----------------------------------------------------

  _run(bankRows, isRestamp = false) {
    // Stash the full statement so a re-run after Add/Settle/Fix compares
    // against the same set of bank lines.
    this._allBankRows = bankRows;
    // The reporting window is the posted-date range; the candidate (matching)
    // window also spans the transaction-date range. See _statementWindow.
    const { reportStart, reportEnd, candLo, candHi } = this._statementWindow(bankRows);
    const bankStart = reportStart;
    const bankEnd = reportEnd;

    // Widen the candidate window by the largest tolerance (unsettled entries
    // match up to a week out) so edge-of-statement lines can still match an
    // entry logged earlier/later. Reporting is still clamped to the statement
    // window; margin entries are candidates only.
    const maxTol = Math.max(this.toleranceDays, this.unsettledToleranceDays);
    const appStart = this._shiftIso(candLo, -maxTol);
    const appEnd = this._shiftIso(candHi, maxTol);
    const appItems = this._buildAppItems(appStart, appEnd);

    // Reset match flags. Also clear _match: a re-run after Add/Settle/Fix
    // rebuilds appItems, so a stale _match left from a prior run would point
    // into the discarded array and the clearedUnsettled builder could emit a
    // spurious "still unsettled" row off that ghost reference.
    bankRows.forEach((b) => {
      b.matched = false;
      b._match = null;
    });

    const sortedBank = [...bankRows].sort((a, b) => a.date.localeCompare(b.date));

    // Normalized-merchant name tokens for Pass 2's overlap guard (below). Built
    // from the normalized merchant so a split bank token ("WAL-MART" -> WAL +
    // MART) still lines up with the app's clean name ("Walmart"); raw tokens
    // wouldn't. Pass 3 keeps its own raw-description tokens.
    sortedBank.forEach(
      (b) => (b._normTokens = this._nameTokens(this._normalizeMerchant(b.description)))
    );
    appItems.forEach(
      (a) => (a._normTokens = this._nameTokens(this._normalizeMerchant(a.description)))
    );

    // Raw (un-normalized) tokens. Pass 2's conflict guard (below) needs the
    // product word that normalization discards — "AMAZON MKTPLACE" and "Amazon
    // Prime" both normalize to "Amazon", so only the raw tokens still carry
    // MKTPLACE vs PRIME. Pass 3 also reads these for its rarity scoring.
    sortedBank.forEach((b) => (b._tokens = this._nameTokens(b.description)));
    appItems.forEach((a) => (a._tokens = this._nameTokens(a.description)));

    // Hard rule (see _blockMatch): a bank "Transfer To ... Share" line is a
    // person-to-person share transfer with no merchant. Its round amount
    // collides with unrelated bills (a $40 transfer silently matched a $40
    // recurring bill a day away), so it may pair ONLY with an app entry the user
    // explicitly labeled a transfer.
    sortedBank.forEach((b) => (b._shareTransfer = this._isShareTransfer(b.description)));
    appItems.forEach((a) => (a._isTransferEntry = /transfer/i.test(a.description || "")));

    // Cross-attestation flags for the payee-conflict guard (see _blockMatch).
    // The app vocabulary spans the full dataset — not just the window items —
    // so a payee whose app entry falls outside the statement (a bill logged on
    // its due date weeks out) still attests its bank line.
    const appVocab = this._appPayeeVocabulary();
    const bankVocab = new Set();
    sortedBank.forEach((b) => {
      b._payeeKnownToApp =
        this._attestedIn(b._normTokens, appVocab) ||
        this._attestedIn(b._tokens, appVocab);
      b._normTokens.forEach((t) => bankVocab.add(t));
      b._tokens.forEach((t) => bankVocab.add(t));
    });
    const debtRecurringIds = new Set(
      (this.store.getRecurringTransactions() || [])
        .filter((r) => r && r.debtId)
        .map((r) => r.id)
    );
    appItems.forEach((a) => {
      // A debt payment's description is the creditor's actual name (system-
      // labeled), never a category — authoritative for the conflict guard.
      a._isDebtPayment = !!(a.recurringId && debtRecurringIds.has(a.recurringId));
      // Strict on this side (see _attestedIn): this flag is what turns a
      // category label into "a payee the bank prints", and a stem is not that.
      a._payeeKnownToBank =
        this._attestedIn(a._normTokens, bankVocab, true) ||
        this._attestedIn(a._tokens, bankVocab, true);
    });

    // Pass 1: exact amount, same sign, best name and nearest date within
    // tolerance, ranked across the whole statement (see _exactMatchPass).
    this._exactMatchPass(sortedBank, appItems);

    // Pass 2: near amount (same sign) — "probably the same purchase with a tip
    // or auth-hold difference." Kept deliberately conservative to avoid pairing
    // unrelated lines: same sign, within 1 day, the gap must be both a small
    // absolute amount AND a small fraction of the total (a tip is a few percent;
    // a $5.72 gap on a $9.44 item is a different purchase), AND the two must
    // share a name token — a coincidental near amount alone shouldn't pair
    // unrelated merchants (a $21.42 Walmart debit vs a $25 Mastercard payment).
    const reviewPairs = [];
    this._nearMatchPass(sortedBank, appItems, reviewPairs);

    // Pass 3: name-assisted review match. Amount passes can't bridge a large but
    // legitimate gap (a 25% nail-salon tip, a hold that posts far off). This pass
    // pairs a bank line to an app entry when their descriptions share a
    // *distinctive* word — one rare across this statement, so "AMAZON"/"WALMART"
    // (which recur on many lines) can't carry a match, but "YAIMARAS" can. Still
    // gated by same sign, date tolerance, and a sane amount ratio, and surfaced
    // as a review pair the user confirms — never auto-applied.
    this._nameMatchPass(sortedBank, appItems, reviewPairs);

    const missingFromApp = [];
    const missingPending = [];
    bankRows.forEach((b) => {
      if (b.matched) return;
      if (b.pending) missingPending.push(b);
      else missingFromApp.push(b);
    });

    // Only report app entries that fall inside the statement window. Entries in
    // the ±tolerance margin were pulled in as match candidates (so an edge bank
    // line can match an entry logged a day earlier/later) but are not
    // discrepancies — they belong to a different statement period.
    // Unsettled app expenses split by how far the bank has acknowledged them:
    //   - appPendingAtBank: matched to a pending hold — bank sees it, clearing
    //     soon (a pending hold isn't a clearance, so it stays here rather than
    //     in clearedUnsettled, which requires a posted line).
    //   - appOnlyExpected: no bank line at all — logged here, bank shows nothing
    //     yet, not even pending. Worth a look.
    const appPendingAtBank = [];
    const appOnlyExpected = [];
    const appOnlyUnmatched = [];
    appItems.forEach((a) => {
      if (a.date < bankStart || a.date > bankEnd) return;
      const isUnsettledExpense = a.type === "expense" && a.settled === false;
      const matchedToPending =
        a.matched && a._matchedBank && a._matchedBank.pending;
      if (a.matched && !(isUnsettledExpense && matchedToPending)) return;
      if (isUnsettledExpense) {
        if (matchedToPending) appPendingAtBank.push(a);
        else appOnlyExpected.push(a);
      } else {
        appOnlyUnmatched.push(a);
      }
    });

    // Matched pairs where the app entry is still unsettled but the bank has
    // cleared it -> offer to mark it settled.
    const clearedUnsettled = [];
    bankRows.forEach((b) => {
      if (b.matched && b._match && !b.pending && b._match.type === "expense" && b._match.settled === false) {
        clearedUnsettled.push({ bank: b, app: b._match });
      }
    });

    // Matched posted lines whose app entry sits on a different date. The pair
    // reconciles, so it would otherwise vanish from the report — but the entry
    // is dated off the day the money actually moved, which skews the daily
    // balances between the two dates (a bill scheduled tomorrow that the bank
    // drafted today inflates today's balance). Offer to re-date the entry.
    // clearedUnsettled pairs are excluded (their Settle button already
    // re-dates); pending lines are excluded (a hold's date isn't final — the
    // display-only pendingMatched section covers those). No drift when the app
    // date agrees with EITHER bank date: entries may be logged by transaction
    // date or by posted date, and both are legitimate.
    //
    // EXCEPT when an Ending Balance anchor sits between the two bank dates.
    // Normally the choice of convention is cosmetic: dating a card purchase on
    // the swipe day rather than the posting day just shifts it between two
    // adjacent days, and every balance after both dates is identical. An
    // anchor breaks that. It hard-resets the running balance and absorbs
    // everything dated on or before it, so an entry parked on the pre-anchor
    // side of the anchor is written off entirely while the bank still takes
    // the money on the post-anchor side. The difference stops being cosmetic
    // and never self-corrects, so report it and re-date to the posted day.
    const recurringById = new Map(
      (this.store.getRecurringTransactions() || [])
        .filter((r) => r && r.id)
        .map((r) => [r.id, r])
    );
    const dateDrifted = [];
    bankRows.forEach((b) => {
      if (!(b.matched && b._match && !b.pending)) return;
      const a = b._match;
      if (a.type === "expense" && a.settled === false) return; // clearedUnsettled
      // A snowball payoff row can't be re-dated from here. _relocateEntry
      // rebuilds the row without its snowballGenerated/snowballMonth stamps, so
      // syncSnowballTransactionsForMonth stops recognizing it, treats the
      // month's payoff as unmaterialized, and creates a second one — the payoff
      // is then counted twice on the calendar. The projection owns this date.
      if (a.snowballGenerated) return;
      const posted = b.postedDate || b.date;
      const crossedAnchor = this._anchorBetween(a.date, posted);
      const targetCrossesAnchor = this._anchorBetween(b.date, posted);
      const usePosted = Boolean(crossedAnchor || targetCrossesAnchor);
      if (!crossedAnchor && (a.date === b.date || a.date === posted)) return;
      // An ordinary drift disagrees with both bank dates; re-dating to the
      // transaction date is the long-standing behavior. An anchor-crossing
      // pair (or a pair whose bank transaction date sits behind an anchor
      // before its posted date) must land on the POSTED date instead so it
      // doesn't move onto the absorbed side of the anchor.
      const ordinaryDrift = a.date !== b.date && a.date !== posted;
      dateDrifted.push({
        bank: b,
        app: a,
        crossedAnchor,
        targetDate: usePosted ? posted : b.date,
        // A series shift moves the whole schedule, which can only express a
        // transaction-date change — it has no way to say "posts a day later".
        // A pure anchor crossing is a posting lag, not a mis-scheduled series,
        // so offer only the per-instance move there.
        seriesShiftable:
          ordinaryDrift &&
          !targetCrossesAnchor &&
          this._seriesShiftable(a, recurringById),
      });
    });

    // Pending holds that exact-matched an entry already in the calendar. These
    // reconcile, so they'd otherwise vanish from the report — but surfacing them
    // (with the matched entry and its date) lets the user spot a scheduled item
    // whose date drifted from the bank's (e.g. a recurring bill due on a day the
    // hold lands earlier), so they can adjust the schedule. Only Pass 1 sets
    // `_match`; review-pair pending lines are already shown in their own section.
    // Skip matches whose entry is an in-window unsettled expense: those already
    // appear under "In app — pending at bank" (appPendingAtBank), so listing them
    // here too would just double up.
    const pendingMatched = [];
    bankRows.forEach((b) => {
      if (!(b.matched && b.pending && b._match)) return;
      const a = b._match;
      const inWindow = a.date >= bankStart && a.date <= bankEnd;
      const isUnsettledExpense = a.type === "expense" && a.settled === false;
      if (inWindow && isUnsettledExpense) return; // shown in appPendingAtBank
      pendingMatched.push({ bank: b, app: a });
    });

    // Record what the bank says about each entry, so the day detail's "In
    // bank" figures follow the statement without any tapping. The lists above
    // were built from the pre-stamp entries, and a stamp can unsettle one
    // (which also widens its match tolerance), so a stamp that wrote anything
    // re-runs the report once on the stamped data.
    if (this._stampBankStatuses(bankRows, [...appOnlyExpected, ...appOnlyUnmatched])) {
      this.onChange();
      if (!isRestamp) {
        this._run(bankRows, true);
        return;
      }
    }

    const matchedCount = bankRows.filter((b) => b.matched).length;

    this.result = {
      window: { start: bankStart, end: bankEnd },
      bankCount: bankRows.length,
      matchedCount,
      missingFromApp,
      missingPending,
      reviewPairs,
      appPendingAtBank,
      appOnlyExpected,
      appOnlyUnmatched,
      clearedUnsettled,
      dateDrifted,
      pendingMatched,
      recurringSuggestions: this._detectRecurringCandidates(bankRows),
    };
    this._renderReport();
  }

  // Stamp the bank's status onto every exact (Pass 1) match — a posted line
  // means the entry cleared, a hold means it is pending — and "expected" (not
  // in bank) onto every in-window app entry nothing on the statement matched.
  // The store keeps an expense's `settled` in step, so pending and not-in-bank
  // entries carry forward. A posted match to an unsettled expense is left for
  // "Cleared at bank — still unsettled": its Mark settled moves the entry to
  // the day it cleared, which clearing it in place here would skip. Review
  // pairs are unconfirmed and left alone. Only entries after the latest Ending
  // Balance (on/before today) are touched — the rows whose status the bank
  // view reads (see CalculationService.getBankView; an explicit hold keeps
  // being read after a later Ending Balance) — and only when
  // something actually changes, so a re-run writes nothing. Returns whether it
  // wrote.
  _stampBankStatuses(bankRows, unmatchedAppItems = []) {
    const todayStr = Utils.formatDateString(new Date());
    const anchorDate = this.store.getLatestAnchorDate(todayStr);
    if (anchorDate === null) return false;
    let changed = false;
    const stamp = (a, status) => {
      if (!a || a.date > todayStr || a.date <= anchorDate) return;
      const index = this._currentIndex(a);
      if (index === -1) return;
      const row = this.store.getTransactions()[a.date][index];
      const tracksSettled = row.type === "expense" && row.allocated !== true;
      if (status === "cleared" && tracksSettled && row.settled === false) return;
      const settledInStep =
        !tracksSettled || (row.settled !== false) === (status === "cleared");
      // A hold is stamped EXPLICITLY even when an unsettled expense already
      // reads "pending" by default: getBankView reaches back past the next
      // Ending Balance for explicit holds only (an unstamped unsettled row
      // before an anchor is one the anchor reconciled), so an implicit hold
      // vanished from "available" the moment the user entered the bank's
      // ledger balance (TEST 148).
      const current = status === "pending" ? row.bankStatus : this.store.getBankStatus(row);
      if (current === status && settledInStep) return;
      if (this.store.setTransactionBankStatus(a.date, index, status)) {
        // The row may just have gained an id; keep the item pointing at it.
        a.id = row.id;
        changed = true;
      }
    };
    bankRows.forEach((b) => {
      if (b && b._match) stamp(b._match, b.pending ? "pending" : "cleared");
    });
    unmatchedAppItems.forEach((a) => stamp(a, "expected"));
    return changed;
  }

  // ---- Recurring-pattern detection ----------------------------------------
  // Payees that repeat at a regular interval on this statement but have no
  // recurring series in the app are natural candidates for one — setup of
  // recurring transactions is the most tedious data entry, and the statement
  // already carries the schedule. Suggest-only: the user confirms each.

  _detectRecurringCandidates(bankRows) {
    // Group posted lines by normalized merchant + direction. Pending holds are
    // excluded (their amounts/dates aren't final), as are share transfers
    // (person-to-person, no merchant).
    const groups = new Map();
    bankRows.forEach((b) => {
      if (b.pending || b._shareTransfer) return;
      const name = this._normalizeMerchant(b.description);
      if (!name) return;
      const key = `${name.toUpperCase()}|${b.signed < 0 ? "out" : "in"}`;
      if (!groups.has(key)) groups.set(key, { name, rows: [] });
      groups.get(key).rows.push(b);
    });

    // Payees already covered by a recurring series or debt — nothing to suggest.
    const recurringVocab = new Set();
    const addVocab = (desc) => {
      if (!desc) return;
      this._nameTokens(desc).forEach((t) => recurringVocab.add(t));
      this._nameTokens(this._normalizeMerchant(desc)).forEach((t) =>
        recurringVocab.add(t)
      );
    };
    (this.store.getRecurringTransactions() || []).forEach((r) => {
      if (!r) return;
      addVocab(r.description);
      addVocab(r.debtName);
    });
    (this.store.getDebts() || []).forEach((d) => d && addVocab(d.name));

    const todayIso = Utils.formatDateString(new Date());
    const suggestions = [];
    groups.forEach(({ name, rows }) => {
      // Covered by an existing series (a line matched a recurring instance).
      if (rows.some((b) => b._match && b._match.recurringId)) return;
      if (
        this._attestedIn(this._nameTokens(name), recurringVocab) ||
        this._attestedIn(this._nameTokens(rows[0].description), recurringVocab)
      ) {
        return;
      }

      const dates = [...new Set(rows.map((b) => b.date))].sort();
      if (dates.length < 2) return;
      const gaps = [];
      for (let i = 1; i < dates.length; i++) {
        gaps.push(this._dayGap(dates[i - 1], dates[i]));
      }
      const freq = this._inferFrequency(gaps);
      if (!freq) return;

      // Wildly varying amounts mean irregular spending at the same merchant,
      // not a bill — groceries every ~7 days shouldn't become a series.
      const amounts = rows.map((b) => Math.abs(b.signed));
      if (Math.min(...amounts) < 0.7 * Math.max(...amounts)) return;

      // Start the series at the next expected occurrence so past instances
      // (already on the statement, possibly already logged as one-time
      // entries) aren't re-created and double-counted.
      let nextDate = this._nextOccurrence(dates[dates.length - 1], freq);
      while (nextDate <= todayIso) {
        nextDate = this._nextOccurrence(nextDate, freq);
      }

      const latest = rows.reduce((a, b) => (a.date > b.date ? a : b));
      suggestions.push({
        name,
        type: latest.signed < 0 ? "expense" : "income",
        amount: Math.round(Math.abs(latest.signed) * 100) / 100,
        recurrence: freq.recurrence,
        occurrences: dates.length,
        nextDate,
        created: false,
      });
    });

    // Soonest next-occurrence first; suggestions sharing a date keep the order
    // they were detected in (the comparator must return 0 for equal keys).
    suggestions.sort((a, b) =>
      a.nextDate < b.nextDate ? -1 : a.nextDate > b.nextDate ? 1 : 0
    );
    return suggestions;
  }

  // Interval bands allow the usual weekend/settlement jitter. All gaps must
  // agree — one stray interval means it's not a schedule.
  _inferFrequency(gaps) {
    const within = (lo, hi) => gaps.every((g) => g >= lo && g <= hi);
    if (within(6, 8)) return { recurrence: "weekly", unit: "days", step: 7 };
    if (within(12, 16)) return { recurrence: "bi-weekly", unit: "days", step: 14 };
    if (within(27, 34)) return { recurrence: "monthly", unit: "months", step: 1 };
    return null;
  }

  _nextOccurrence(iso, freq) {
    if (freq.unit === "months") {
      const d = Utils.parseDateString(iso);
      // Anchor to the day-of-month; JS Date clamps overflow (Jan 31 -> Mar 3),
      // so land on the last day of the target month instead when it overflows.
      const targetMonth = d.getMonth() + freq.step;
      const next = new Date(d.getFullYear(), targetMonth, d.getDate());
      if (next.getMonth() !== ((targetMonth % 12) + 12) % 12) {
        return Utils.formatDateString(
          new Date(d.getFullYear(), targetMonth + 1, 0)
        );
      }
      return Utils.formatDateString(next);
    }
    return this._shiftIso(iso, freq.step);
  }

  _createRecurringFromSuggestion(suggestion) {
    if (!suggestion || suggestion.created) return;
    const def = {
      id: Utils.generateUniqueId(),
      startDate: suggestion.nextDate,
      amount: suggestion.amount,
      type: suggestion.type,
      description: suggestion.name,
      recurrence: suggestion.recurrence,
    };
    if (def.type === "expense") {
      def.settled = true;
      def.allocated = false;
    }
    this.store.addRecurringTransaction(def);
    this.recurringManager.invalidateCache();
    suggestion.created = true;
    Utils.showNotification(
      `Recurring ${suggestion.recurrence} ${suggestion.type} created for ${suggestion.name}, starting ${this._shortDate(suggestion.nextDate)}`
    );
    // Refresh the calendar (future instances now expand) and re-render this
    // report in place — a full _run would just re-derive the same sections.
    this.onChange();
    this._renderReport();
  }

  // The statement's date window, computed from two different date columns:
  //
  //  - reportStart/reportEnd come from POSTED Date. A bank export is filtered by
  //    posted date, so the posted-date range is the true statement period. This
  //    is what we display and what clamps the "in app, not on statement" report.
  //  - candLo/candHi span the TRANSACTION-date range as well, because each line
  //    is matched by its transaction date (when the purchase happened — which is
  //    how app entries are dated). The candidate window must cover that so an
  //    edge line still finds its app entry.
  //
  // The split matters at the boundary: a line transacted on day N but posted on
  // N+1 lands in an "N+1 to present" download even though most of day N posted
  // earlier and was excluded. Keying the report off transaction date would
  // stretch the window back onto day N and flag that day's (legitimately logged)
  // entries as missing. Posted date keeps the window where the download drew it.
  _statementWindow(bankRows) {
    const posted = bankRows.map((r) => r.postedDate || r.date).sort();
    const txn = bankRows.map((r) => r.date).sort();
    const reportStart = posted[0];
    const reportEnd = posted[posted.length - 1];
    const txnLo = txn[0];
    const txnHi = txn[txn.length - 1];
    return {
      reportStart,
      reportEnd,
      candLo: txnLo < reportStart ? txnLo : reportStart,
      candHi: txnHi > reportEnd ? txnHi : reportEnd,
    };
  }

  // A bank "Transfer To ... Share" line: a person-to-person credit-union share
  // transfer. Both tokens must be present so a regular merchant line that merely
  // contains the word "transfer" isn't swept in.
  _isShareTransfer(desc) {
    if (!desc) return false;
    const s = String(desc).toLowerCase();
    return s.includes("transfer to") && s.includes("share");
  }

  // Hard match guard, applied in every pass. Returns true to block the pairing.
  //
  //  - A share transfer (flagged on the bank row) may match ONLY an app entry
  //    whose description contains "transfer"; its round amount must never
  //    absorb into an unrelated bill.
  //  - A cross-attested payee conflict. A name conflict alone never blocks —
  //    users label by category ("Groceries" for a Publix line) — but when the
  //    bank line's payee is a name the app already knows (it appears among the
  //    user's own entries, recurring definitions, or debt names) AND the app
  //    entry's name is authoritative (a system-labeled debt payment, or a payee
  //    that itself appears elsewhere on this statement), both sides name real,
  //    different payees that each have their own counterpart. Pairing them
  //    cross-wise is wrong: an ACH "MISSION LANE" must not absorb an unsettled
  //    "Debt Payment: Apple Card - Dayra" that simply hasn't posted yet.
  //    Category labels can't trip this — they aren't payees the bank prints,
  //    so the app-side attestation fails and the conflict stays matchable.
  _blockMatch(bankRow, appItem) {
    if (bankRow._shareTransfer && !appItem._isTransferEntry) return true;
    if (
      bankRow._payeeKnownToApp &&
      (appItem._isDebtPayment || appItem._payeeKnownToBank) &&
      this._nameCoherence(bankRow, appItem) === -1
    ) {
      return true;
    }
    return false;
  }

  // Pair bank lines to app entries of the exact same signed amount. Every
  // eligible pair across the statement is ranked before any is assigned — by
  // whether it crosses the latest anchor (below), then name coherence, then
  // closest date, then earlier bank line, then
  // earlier app entry — so a line can't claim an entry that another line fits
  // better. Assigning line by line in date order let an older posted line
  // take a newer entry whose own hold was further down the statement: a 9/21
  // "RVT*Sallie Jones" $75 took the 9/28 "RVT*SALLIE JONES" hold's entry
  // (same name, 7 days out), and the stamp then marked a pending hold cleared.
  //
  // Name coherence outranks date proximity on purpose: when several entries
  // share the bank line's exact amount, a name-agreeing entry beats a
  // name-conflicting one even if the conflict falls a day closer. Without this,
  // equal-amount lines that cluster (two $20 charges on or near the same day)
  // are assigned by date alone and can cross-match unrelated merchants — a
  // "VISIBLE" hold pairing with a "Publix" entry while the real "Visible -
  // Sofia" entry is left to land on the unrelated "Publix" ATM line.
  //
  // One key outranks even name: whether the pair reaches back across the
  // latest Ending Balance. An entry on or before that anchor was already
  // absorbed by it (the previous statement reconciled it), so for a line
  // posted after the anchor it is only a FALLBACK, taken when no entry after
  // the anchor is left to claim the line. Without that, the coherence stretch
  // let this week's "RVT*Sallie Jones" $75 claim last week's reconciled entry
  // of the same name over this week's own "Pounce" $75: Pounce was stamped
  // Not in bank, and the anchor-crossing Move then put a second $75 on the
  // posted day. The anchor-crossing match itself (a posting lag across the
  // anchor, re-dated to the posted day) still happens whenever no in-window
  // entry takes the line.
  _exactMatchPass(sortedBank, appItems) {
    const candidates = [];
    const anchorDate = this.store.getLatestAnchorDate(
      Utils.formatDateString(new Date())
    );
    sortedBank.forEach((bankRow, bankIndex) => {
      appItems.forEach((cand, appIndex) => {
        if (this._blockMatch(bankRow, cand)) return;
        if (Math.abs(cand.signed - bankRow.signed) >= 0.005) return;
        const coh = this._nameCoherence(bankRow, cand);
        // A shared distinctive payee word stretches the date window to the
        // unsettled tolerance even for settled entries. Exact amount plus the
        // same payee is strong evidence of the same money movement, and ACH
        // drafts due before a holiday weekend legitimately post 3-4 days late
        // (a payment due Fri 7/3 — July 4th observed — settles Mon 7/6), which
        // the settled 2-day window can never cover.
        const gap = this._dayGap(bankRow.date, cand.date);
        const tol =
          coh === 1
            ? Math.max(this._toleranceFor(cand), this.unsettledToleranceDays)
            : this._toleranceFor(cand);
        if (gap > tol) return;
        const posted = bankRow.postedDate || bankRow.date;
        const crossed =
          anchorDate !== null && cand.date <= anchorDate && posted > anchorDate
            ? 1
            : 0;
        candidates.push({
          bank: bankRow,
          app: cand,
          crossed,
          coh,
          gap,
          bankIndex,
          appIndex,
        });
      });
    });
    candidates.sort((a, b) =>
      a.crossed - b.crossed ||
      b.coh - a.coh ||
      a.gap - b.gap ||
      a.bankIndex - b.bankIndex ||
      a.appIndex - b.appIndex
    );
    for (const { bank, app } of candidates) {
      if (bank.matched || app.matched) continue;
      bank.matched = true;
      app.matched = true;
      bank._match = app;
      app._matchedBank = bank;
    }
  }

  // Name relationship between a bank line and an app entry, used to rank
  // exact-amount candidates in pass 1:
  //   +1  share a distinctive word — same payee
  //   -1  each names a distinctive payee and none is shared — different payees
  //    0  neutral: at least one side has no distinctive token (a bare amount, a
  //        generic label), so name says nothing either way.
  //
  // "Shares a distinctive word" is checked on BOTH the normalized-merchant
  // tokens (so "WAL-MART" lines up with "Walmart") AND the raw description
  // tokens. Raw matters because normalization can rewrite the payee and hide
  // the user's term: "MURPHY7456ATWALMRT" and "KLARNA*WALMART" both normalize
  // to "Walmart", yet the raw line still carries MURPHY / KLARNA — the word the
  // user actually labeled the entry with. Checking raw recovers those as
  // same-payee instead of misreading them as a Walmart conflict (which would
  // also let a generic "Walmart" entry outrank the real "Murphy Gas" one).
  //
  // This deliberately does NOT block a conflicting pair outright — a -1 still
  // matches when it's the only same-amount candidate, because users routinely
  // label by category ("Groceries" for a Publix line, "Movies" for a cinema).
  // A conflict only loses to a better-named alternative; it isn't forbidden.
  _nameCoherence(bankRow, appItem) {
    const shares =
      this._sharesDistinctiveWord(bankRow._normTokens, appItem._normTokens) ||
      this._sharesDistinctiveWord(bankRow._tokens, appItem._tokens);
    if (shares) return 1;
    if (this._hasConflictingProductToken(bankRow._normTokens, appItem._normTokens)) {
      return -1;
    }
    return 0;
  }

  // True when the two token sets share a distinctive word (prefix-tolerant,
  // length >= nameMinTokenLen). Rarity is ignored here: a shared real word is
  // evidence of the same payee regardless of how often it recurs.
  _sharesDistinctiveWord(aTokens, bTokens) {
    if (!aTokens || !bTokens) return false;
    return (
      this._distinctiveSharedScore(aTokens, bTokens, () => true) >=
      this.nameMinTokenLen
    );
  }

  // Unsettled expenses get the wider window; everything else the default.
  _toleranceFor(cand) {
    return cand.type === "expense" && cand.settled === false
      ? this.unsettledToleranceDays
      : this.toleranceDays;
  }

  // Conservative near-amount pairing for the review pass. Among unmatched
  // candidates within 1 day and the same sign, accept only those whose amount
  // gap is both small in dollars and a small fraction of the total AND that
  // share a name token (prefix-tolerant, on the normalized merchant; no rarity
  // guard since the tight amount gap already constrains the pairing). Rank ALL
  // eligible pairs before assigning any: file order must not let a $13.49 line
  // claim a $16.57 entry when a $16.67 bank line is a much closer partner.
  _nearMatchPass(sortedBank, appItems, reviewPairs) {
    const candidates = [];
    for (const bankRow of sortedBank) {
      if (bankRow.matched) continue;
      const bankAbs = Math.abs(bankRow.signed);
      for (const cand of appItems) {
        if (cand.matched) continue;
        if (this._blockMatch(bankRow, cand)) continue;
        if ((cand.signed < 0) !== (bankRow.signed < 0)) continue;
        if (this._dayGap(bankRow.date, cand.date) > 1) continue;
        const candAbs = Math.abs(cand.signed);
        const diff = Math.abs(candAbs - bankAbs);
        if (diff < 0.005) continue; // exact matches were handled in pass 1
        const bigger = Math.max(candAbs, bankAbs);
        if (diff > this.amountReviewThreshold) continue;
        if (diff > 0.25 * bigger) continue;
        if (
          this._distinctiveSharedScore(cand._normTokens, bankRow._normTokens, () => true) <
          this.nameMinTokenLen
        )
          continue;
        // Same merchant, different product: normalization collapses "AMAZON
        // MKTPLACE" and "Amazon Prime" both to "Amazon", so the shared-token
        // check above passes on a coincidental near amount ($14.97 hold vs $15.16
        // renewal). Reject when the raw descriptions each carry a distinctive word
        // the other lacks — positive evidence they're different charges. A bare
        // "Amazon" entry (no product word) still drift-matches.
        if (this._hasConflictingProductToken(cand._tokens, bankRow._tokens)) continue;
        candidates.push({ bank: bankRow, app: cand, diff });
      }
    }
    this._assignReviewPairs(candidates, reviewPairs, (a, b) => a.diff - b.diff);
  }

  // Each bank line and app entry can appear in only one review pair. Compare
  // fit across the whole statement, then date proximity and stable field
  // values to break ties.
  _assignReviewPairs(candidates, reviewPairs, compareFit) {
    candidates.sort((a, b) =>
      compareFit(a, b) ||
      this._dayGap(a.bank.date, a.app.date) - this._dayGap(b.bank.date, b.app.date) ||
      a.bank.date.localeCompare(b.bank.date) ||
      a.app.date.localeCompare(b.app.date) ||
      a.bank.signed - b.bank.signed ||
      a.app.signed - b.app.signed ||
      String(a.bank.description).localeCompare(String(b.bank.description)) ||
      String(a.app.description).localeCompare(String(b.app.description)) ||
      String(a.app.id).localeCompare(String(b.app.id))
    );
    for (const candidate of candidates) {
      const { bank, app, diff, viaName } = candidate;
      if (bank.matched || app.matched) continue;
      bank.matched = true;
      app.matched = true;
      reviewPairs.push({ bank, app, diff, ...(viaName ? { viaName: true } : {}) });
    }
  }

  // Name-assisted pass: pair still-unmatched bank lines to app entries that
  // share a distinctive word. Distinctiveness is measured against this run's
  // own corpus (statement + app), so the threshold adapts — a word is only a
  // basis for matching if it's rare here, regardless of any hardcoded list.
  _nameMatchPass(sortedBank, appItems, reviewPairs) {
    // _tokens (raw) are built once up front in reconcile(); reused here.
    const bankFreq = this._docFreq(sortedBank.map((b) => b._tokens));
    const appFreq = this._docFreq(appItems.map((a) => a._tokens));
    const rare = (tok) =>
      (bankFreq.get(tok) || 0) <= this.distinctiveMaxDocFreq &&
      (appFreq.get(tok) || 0) <= this.distinctiveMaxDocFreq;

    const candidates = [];
    sortedBank.forEach((b) => {
      if (b.matched) return;
      const bankAbs = Math.abs(b.signed);
      if (bankAbs < 0.005) return;
      for (const a of appItems) {
        if (a.matched) continue;
        if (this._blockMatch(b, a)) continue;
        if ((a.signed < 0) !== (b.signed < 0)) continue;
        if (this._dayGap(b.date, a.date) > this._toleranceFor(a)) continue;
        const appAbs = Math.abs(a.signed);
        if (appAbs < 0.005) continue;
        if (Math.abs(appAbs - bankAbs) < 0.005) continue; // exact: earlier pass
        const ratio = Math.min(appAbs, bankAbs) / Math.max(appAbs, bankAbs);
        if (ratio < this.nameMatchMinRatio) continue;
        const score = this._distinctiveSharedScore(a._tokens, b._tokens, rare);
        if (score < this.nameMinTokenLen) continue;
        candidates.push({
          bank: b,
          app: a,
          diff: Math.abs(appAbs - bankAbs),
          viaName: true,
          score,
          ratio,
        });
      }
    });
    // Preserve the name pass's ranking, applied across all bank rows: the
    // strongest shared word wins, then the closest amount ratio.
    this._assignReviewPairs(candidates, reviewPairs, (a, b) =>
      b.score - a.score || b.ratio - a.ratio
    );
  }

  // Distinctive alphabetic words from a description, for name matching. Strips
  // processor stars (SQ *, TST*, DD *), ref/card/store numbers, and generic
  // stopwords; uppercases so comparison is case-insensitive.
  _nameTokens(desc) {
    if (!desc) return new Set();
    let s = String(desc).toUpperCase();
    // "Debt Payment: " is a system-applied label marking a snowball debt
    // payment, not part of the payee name — strip it so only the debt name
    // drives matching ("DEBT" must not become a false distinctive token; the
    // accompanying "PAYMENT" is already a stopword).
    s = s.replace(/^\s*DEBT PAYMENT:\s*/, " ");
    s = s.replace(/\b[A-Z]{2,4}\s*\*/g, " "); // SQ *, TST*, DD *
    s = s.replace(/[*#]/g, " ");
    s = s.replace(/\b\d[\d.\-]*\b/g, " ");     // amounts, ref/card numbers
    s = s.replace(/[^A-Z ]+/g, " ");
    const out = new Set();
    s.split(/\s+/).forEach((tok) => {
      if (tok.length < 3) return; // also drops 2-letter state codes
      if (this._nameStopwords.has(tok)) return;
      out.add(tok);
    });
    return out;
  }

  // How many descriptions each token appears on (document frequency).
  _docFreq(tokenSets) {
    const freq = new Map();
    tokenSets.forEach((set) => {
      set.forEach((tok) => freq.set(tok, (freq.get(tok) || 0) + 1));
    });
    return freq;
  }

  // Longest distinctive shared word between two token sets, prefix-tolerant so
  // a truncated bank token (YAIMARAS -> "YAIMARA") still matches. Only tokens
  // passing `rare` on both sides count, and only matches of nameMinTokenLen+.
  // Returns the matched length (0 = no distinctive shared word).
  _distinctiveSharedScore(aTokens, bTokens, rare) {
    let best = 0;
    for (const a of aTokens) {
      if (!rare(a)) continue;
      for (const b of bTokens) {
        if (!rare(b)) continue;
        const shorter = a.length <= b.length ? a : b;
        const longer = a.length <= b.length ? b : a;
        if (!longer.startsWith(shorter)) continue;
        if (shorter.length >= this.nameMinTokenLen && shorter.length > best) {
          best = shorter.length;
        }
      }
    }
    return best;
  }

  // Every payee word the app knows, drawn from the full dataset: all logged
  // transaction descriptions, recurring definitions (including debt names),
  // and debts. Both raw and normalized forms are included so a bank token can
  // attest against either (a raw "WAL" fragment misses "Walmart"; the
  // normalized form doesn't). Feeds the cross-attestation guard in _blockMatch.
  _appPayeeVocabulary() {
    const vocab = new Set();
    const addDesc = (desc) => {
      // Strings only. This vocabulary feeds the HARD match block in
      // _blockMatch, so coercing a stray object to "[object Object]" would seed
      // it with tokens that belong to no payee at all.
      if (typeof desc !== "string" || !desc) return;
      this._nameTokens(desc).forEach((t) => vocab.add(t));
      this._nameTokens(this._normalizeMerchant(desc)).forEach((t) => vocab.add(t));
    };
    const transactions = this.store.getTransactions();
    Object.keys(transactions).forEach((date) => {
      const list = transactions[date];
      if (Array.isArray(list)) {
        list.forEach((t) => addDesc(t.description));
      }
    });
    (this.store.getRecurringTransactions() || []).forEach((r) => {
      if (!r) return;
      addDesc(r.description);
      addDesc(r.debtName);
    });
    (this.store.getDebts() || []).forEach((d) => d && addDesc(d.name));
    return vocab;
  }

  // True when any token prefix-matches a vocabulary word at nameMinTokenLen+.
  //
  // `strict` additionally requires the shorter word to be MOST of the longer
  // one (attestMinPrefixRatio), i.e. the same word cut short, not merely its
  // stem. Prefix tolerance exists for truncation ("TALKIAT" for "TALKIATRY");
  // for ranking that looseness is harmless, but the app-side attestation feeds
  // the HARD block in _blockMatch, where it decides that an entry's label is a
  // payee the bank prints. An unrelated "TIKTOK SHOP" line attested the
  // category label "Car Shopping" that way (SHOP is a prefix of SHOPPING), so
  // a same-day, same-amount $3,500 withdrawal was refused its only entry: the
  // line was reported "Missing from app", the entry stamped "Not in bank",
  // and Add put a second $3,500 on the calendar (TEST 156).
  _attestedIn(tokens, vocab, strict = false) {
    if (!strict) {
      return (
        this._distinctiveSharedScore(tokens, vocab, () => true) >=
        this.nameMinTokenLen
      );
    }
    for (const token of tokens) {
      for (const word of vocab) {
        const shorter = token.length <= word.length ? token : word;
        const longer = token.length <= word.length ? word : token;
        if (
          shorter.length >= this.nameMinTokenLen &&
          shorter.length >= this.attestMinPrefixRatio * longer.length &&
          longer.startsWith(shorter)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  // True when each token set has a distinctive word (>= nameMinTokenLen) that
  // the other set lacks entirely — i.e. both sides name a product/sub-brand and
  // the names disagree (Amazon MKTPLACE vs Amazon PRIME). Prefix-tolerant so a
  // truncated bank token still counts as shared. One-sided extras (a bank line's
  // location/ref noise against a plain app name) are not a conflict, so genuine
  // auth-hold drift on the same merchant still pairs.
  _hasConflictingProductToken(aTokens, bTokens) {
    const hasUnshared = (from, other) =>
      [...from].some((t) => {
        if (t.length < this.nameMinTokenLen) return false;
        for (const o of other) {
          const shorter = o.length <= t.length ? o : t;
          const longer = o.length <= t.length ? t : o;
          if (longer.startsWith(shorter)) return false; // shared (prefix-tolerant)
        }
        return true;
      });
    return hasUnshared(aTokens, bTokens) && hasUnshared(bTokens, aTokens);
  }

  _dayGap(isoA, isoB) {
    const a = Utils.parseDateString(isoA);
    const b = Utils.parseDateString(isoB);
    return Math.round(Math.abs(a - b) / 86400000);
  }

  // Signed day difference from `fromIso` to `toIso` (positive = later).
  _dayDelta(fromIso, toIso) {
    return Math.round(
      (Utils.parseDateString(toIso) - Utils.parseDateString(fromIso)) / 86400000
    );
  }

  _shiftIso(iso, days) {
    const d = Utils.parseDateString(iso);
    d.setDate(d.getDate() + days);
    return Utils.formatDateString(d);
  }

  // Latest Ending Balance anchor in [appDate, postedDate), or null when none.
  // An anchor is a `type: "balance"` row — the same rows _buildAppItems skips
  // and CalculationService.getReconciliationAnchor scans for.
  //
  // The interval is half-open by design. An anchor ON the posted date already
  // reflects the charge (the figure is the bank's balance at the close of that
  // day, after everything posted that day), so both sides absorb it and there
  // is nothing to report. Only an anchor at or after the entry's own date but
  // strictly before the posting day splits the two.
  _anchorBetween(appDate, postedDate) {
    if (!appDate || !postedDate || appDate >= postedDate) return null;
    const transactions = this.store.getTransactions();
    let found = null;
    for (const date in transactions) {
      if (date < appDate || date >= postedDate) continue;
      const list = transactions[date];
      if (!Array.isArray(list)) continue;
      if (!list.some((t) => t && t.type === "balance")) continue;
      if (found === null || date > found) found = date;
    }
    return found;
  }

  // ---- Report rendering --------------------------------------------------

  _renderReport() {
    const container = document.getElementById("bankReconcileReport");
    if (!container || !this.result) return;
    const r = this.result;
    // appOnlyExpected counts too. It holds every in-window entry the
    // statement has no line for (the list is window-filtered above), and
    // after the stamp that includes a settled entry reconcile just marked Not
    // in bank. Leaving it out made a duplicate or never-happened entry read
    // "Everything reconciles" while the app sat that far below the bank
    // (TEST 147). The section keeps its own heading; only the count and the
    // banner follow it.
    const needsAttention =
      r.missingFromApp.length +
      r.reviewPairs.length +
      r.appOnlyUnmatched.length +
      r.appOnlyExpected.length +
      r.dateDrifted.length;

    let html = `
      <div class="bank-reconcile-summary">
        <strong>${Utils.formatDisplayDate(r.window.start)} – ${Utils.formatDisplayDate(r.window.end)}</strong>
        · ${r.bankCount} bank line${r.bankCount === 1 ? "" : "s"}
        · ${r.matchedCount} matched
        · ${needsAttention} need${needsAttention === 1 ? "s" : ""} attention
      </div>
    `;

    if (needsAttention === 0 && r.missingPending.length === 0) {
      html += `<div class="bank-reconcile-allclear">Everything reconciles for this statement. 🎉</div>`;
    }

    html += this._sectionMissing(r.missingFromApp);
    html += this._sectionReview(r.reviewPairs);
    html += this._sectionClearedUnsettled(r.clearedUnsettled);
    html += this._sectionDateDrifted(r.dateDrifted);
    html += this._sectionRecurringSuggest(r.recurringSuggestions);
    html += this._sectionPending(r.missingPending);
    html += this._sectionPendingMatched(r.pendingMatched);
    html += this._sectionAppOnlyUnmatched(r.appOnlyUnmatched);
    html += this._sectionAppNoBankRecord(r.appOnlyExpected);
    html += this._sectionAppPendingAtBank(r.appPendingAtBank);

    container.innerHTML = html;
    this._bindReportActions(container);
  }

  _money(signed) {
    const sign = signed < 0 ? "-" : "+";
    return `${sign}$${Utils.formatAmount(Math.abs(signed))}`;
  }

  _sectionMissing(rows) {
    if (rows.length === 0) return "";
    const items = rows
      .map((b, i) => {
        const name = this._normalizeMerchant(b.description);
        return `
        <div class="bank-reconcile-row" data-open-date="${this._attr(b.date)}">
          <span class="br-date">${this._shortDate(b.date)}</span>
          <span class="br-amount ${b.signed < 0 ? "expense" : "income"}">${this._money(b.signed)}</span>
          <span class="br-desc" title="${this._attr(b.description)}">${this._esc(name)}</span>
          <button type="button" class="br-action" data-act="add-missing" data-i="${i}">Add</button>
        </div>`;
      })
      .join("");
    return this._section(
      "missing",
      `Missing from app (${rows.length})`,
      "Posted at the bank, not in your calendar. Add logs them as cleared.",
      items
    );
  }

  _sectionReview(pairs) {
    if (pairs.length === 0) return "";
    const items = pairs
      .map((p, i) => {
        const name = this._normalizeMerchant(p.bank.description);
        // Flag pairs the name pass proposed (often a wider gap, e.g. a tip), so
        // the larger Δ reads as intentional rather than a mismatch.
        const nameTag = p.viaName ? `<span class="br-note">name match</span> ` : "";
        // A pending hold's amount isn't final (the app entry may be the correct
        // settled figure), so don't offer to overwrite it with the hold amount.
        // A snowball payoff row is derived data the projection rewrites on the
        // next render, so an amount fix there never sticks — say so instead of
        // offering a button that silently reverts.
        const action = p.bank.pending
          ? `<span class="br-note">${p.viaName ? "name match · " : ""}bank pending</span>`
          : p.app.snowballGenerated
            ? `<span class="br-note">${p.viaName ? "name match · " : ""}set by the debt plan</span>`
            : `${nameTag}<button type="button" class="br-action" data-act="fix-amount" data-i="${i}">Use bank amount</button>`;
        return `
        <div class="bank-reconcile-row review" data-open-date="${this._attr(p.app.date)}">
          <span class="br-date">${this._shortDate(p.bank.date)}</span>
          <span class="br-amount">
            bank ${this._money(p.bank.signed)} · app ${this._money(p.app.signed)}
            <em>(Δ$${Utils.formatAmount(p.diff)})</em>
          </span>
          <span class="br-desc" title="${this._attr(p.bank.description)}">${this._esc(name)} ↔ ${this._esc(p.app.description || "(no description)")}</span>
          ${action}
        </div>`;
      })
      .join("");
    return this._section(
      "review",
      `Needs review — amount differs (${pairs.length})`,
      "Likely the same purchase with a tip or hold difference. Check before fixing.",
      items
    );
  }

  _sectionClearedUnsettled(pairs) {
    if (pairs.length === 0) return "";
    const items = pairs
      .map((p, i) => {
        const settleDate = p.bank.postedDate || p.bank.date;
        // Entries (one-time and recurring) settle on the bank's posted date.
        // Only when that already equals the entry's own date is there no move.
        const moves = settleDate !== p.app.date;
        const moveNote = moves
          ? ` <em class="br-move">→ settles ${this._shortDate(settleDate)}</em>`
          : "";
        return `
        <div class="bank-reconcile-row" data-open-date="${this._attr(p.app.date)}">
          <span class="br-date">${this._shortDate(p.app.date)}</span>
          <span class="br-amount expense">${this._money(p.app.signed)}</span>
          <span class="br-desc">${this._esc(p.app.description || "(no description)")}${moveNote}</span>
          <button type="button" class="br-action" data-act="settle" data-i="${i}">Mark settled</button>
        </div>`;
      })
      .join("");
    return this._section(
      "cleared",
      `Cleared at bank — still unsettled (${pairs.length})`,
      "Matched a posted bank line but flagged unsettled. Settling moves the entry to the bank's settle date.",
      items
    );
  }

  // Matched posted lines whose app entry is dated off the bank's date. They
  // reconcile, but daily balances between the two dates are skewed until the
  // entry moves — the classic case is a scheduled bill the bank drafts a day
  // early. "Move" re-dates this occurrence; "Move series" (offered only where
  // it's safe — see _seriesShiftable) also shifts the recurring schedule so
  // future occurrences draft on the right day.
  _sectionDateDrifted(pairs) {
    if (pairs.length === 0) return "";
    const items = pairs
      .map((p, i) => {
        const name = this._normalizeMerchant(p.bank.description);
        const recurTag = p.app.recurringId ? " (Recurring)" : "";
        const seriesBtn = p.seriesShiftable
          ? `<button type="button" class="br-action" data-act="shift-series" data-i="${i}">Move series</button>`
          : "";
        const target = p.targetDate || p.bank.date;
        // An anchor-crossing row agrees with the bank's transaction date, so
        // "→ scheduled 8/14" next to "Move to 8/15" would read as a mistake.
        // Name the posting day and the anchor it lands behind instead.
        const note = p.crossedAnchor
          ? `<em class="br-move">posted ${this._shortDate(p.bank.postedDate || p.bank.date)}, after the ${this._shortDate(p.crossedAnchor)} Ending Balance</em>`
          : `<em class="br-move">→ scheduled ${this._shortDate(p.app.date)}</em>`;
        return `
        <div class="bank-reconcile-row" data-open-date="${this._attr(p.app.date)}">
          <span class="br-date">${this._shortDate(p.bank.date)}</span>
          <span class="br-amount ${p.bank.signed < 0 ? "expense" : "income"}">${this._money(p.bank.signed)}</span>
          <span class="br-desc" title="${this._attr(p.bank.description)}">${this._esc(name)} ↔ ${this._esc(p.app.description || "(no description)")}${recurTag} ${note}</span>
          <span class="br-actions">
            <button type="button" class="br-action" data-act="fix-date" data-i="${i}">Move to ${this._shortDate(target)}</button>
            ${seriesBtn}
          </span>
        </div>`;
      })
      .join("");
    return this._section(
      "drifted",
      `Matched — dated differently (${pairs.length})`,
      "Cleared at the bank on a different day than scheduled. Moving re-dates the entry to the day the money actually moved.",
      items
    );
  }

  _sectionPending(rows) {
    if (rows.length === 0) return "";
    const items = rows
      .map((b, i) => {
        const name = this._normalizeMerchant(b.description);
        return `
        <div class="bank-reconcile-row pending" data-open-date="${this._attr(b.date)}">
          <span class="br-date">${this._shortDate(b.date)}</span>
          <span class="br-amount ${b.signed < 0 ? "expense" : "income"}">${this._money(b.signed)}</span>
          <span class="br-desc" title="${this._attr(b.description)}">${this._esc(name)}</span>
          <button type="button" class="br-action" data-act="add-pending" data-i="${i}">Add (unsettled)</button>
        </div>`;
      })
      .join("");
    return this._section(
      "pending",
      `Pending at bank (${rows.length})`,
      "Holds that haven't fully posted. They may still change — adding is optional.",
      items
    );
  }

  // Pending holds that already line up with a logged entry. They reconcile, but
  // we keep them visible alongside the matched entry and its date so a drifted
  // schedule (a recurring bill dated apart from the hold) is easy to spot.
  _sectionPendingMatched(pairs) {
    if (pairs.length === 0) return "";
    const items = pairs
      .map((p) => {
        const name = this._normalizeMerchant(p.bank.description);
        const moves = p.app.date !== p.bank.date;
        const dateNote = moves
          ? ` <em class="br-move">→ scheduled ${this._shortDate(p.app.date)}</em>`
          : "";
        const recurTag = p.app.recurringId ? " (Recurring)" : "";
        return `
        <div class="bank-reconcile-row pending muted" data-open-date="${this._attr(p.app.date)}">
          <span class="br-date">${this._shortDate(p.bank.date)}</span>
          <span class="br-amount ${p.bank.signed < 0 ? "expense" : "income"}">${this._money(p.bank.signed)}</span>
          <span class="br-desc" title="${this._attr(p.bank.description)}">${this._esc(name)} ↔ ${this._esc(p.app.description || "(no description)")}${recurTag}${dateNote}</span>
        </div>`;
      })
      .join("");
    return this._section(
      "pendingmatched",
      `Pending — already in your calendar (${pairs.length})`,
      "A hold that matches an entry you've already logged. If the dates differ, the schedule may need adjusting.",
      items
    );
  }

  _sectionAppOnlyUnmatched(items) {
    if (items.length === 0) return "";
    const rows = items
      .map((a) => {
        return `
        <div class="bank-reconcile-row" data-open-date="${this._attr(a.date)}">
          <span class="br-date">${this._shortDate(a.date)}</span>
          <span class="br-amount ${a.signed < 0 ? "expense" : "income"}">${this._money(a.signed)}</span>
          <span class="br-desc">${this._esc(a.description || "(no description)")}${a.recurringId ? " (Recurring)" : ""}</span>
        </div>`;
      })
      .join("");
    return this._section(
      "apponly",
      `Settled in app, no bank record yet (${items.length})`,
      "No matching bank line — planned/future spending, a duplicate, or a typo. Worth a look.",
      rows
    );
  }

  // Unsettled, with no bank line at all — logged here but the bank shows
  // nothing yet, not even a pending hold. Usually just timing (an ACH that
  // hasn't initiated), but worth a glance for a wrong date or duplicate.
  _sectionAppNoBankRecord(items) {
    if (items.length === 0) return "";
    const rows = items
      .map((a) => {
        return `
        <div class="bank-reconcile-row" data-open-date="${this._attr(a.date)}">
          <span class="br-date">${this._shortDate(a.date)}</span>
          <span class="br-amount expense">${this._money(a.signed)}</span>
          <span class="br-desc">${this._esc(a.description || "(no description)")}</span>
        </div>`;
      })
      .join("");
    return this._section(
      "nobank",
      `Unsettled in app, no bank record yet (${items.length})`,
      "Logged here, but the bank shows nothing — not even pending. Worth a look.",
      rows
    );
  }

  // Unsettled, but the bank has placed a pending hold for it — in-flight and
  // clearing soon. Reassuring, no action needed.
  _sectionAppPendingAtBank(items) {
    if (items.length === 0) return "";
    const rows = items
      .map((a) => {
        return `
        <div class="bank-reconcile-row muted" data-open-date="${this._attr(a.date)}">
          <span class="br-date">${this._shortDate(a.date)}</span>
          <span class="br-amount expense">${this._money(a.signed)}</span>
          <span class="br-desc">${this._esc(a.description || "(no description)")}</span>
        </div>`;
      })
      .join("");
    return this._section(
      "pendingbank",
      `Unsettled in app and bank (${items.length})`,
      "Bank placed a hold; clearing soon — expected, no action needed.",
      rows
    );
  }

  _sectionRecurringSuggest(list) {
    if (!list || list.length === 0) return "";
    const freqLabel = {
      weekly: "weekly",
      "bi-weekly": "every 2 weeks",
      monthly: "monthly",
    };
    const items = list
      .map((s, i) => {
        const action = s.created
          ? '<span class="br-note">Added ✓</span>'
          : `<button type="button" class="br-action" data-act="create-recurring" data-i="${i}">Make recurring</button>`;
        return `
        <div class="bank-reconcile-row">
          <span class="br-date">${this._shortDate(s.nextDate)}</span>
          <span class="br-amount ${s.type === "expense" ? "expense" : "income"}">${this._money(s.type === "expense" ? -s.amount : s.amount)}</span>
          <span class="br-desc">${this._esc(s.name)} — ${s.occurrences}× ${freqLabel[s.recurrence] || s.recurrence} on this statement</span>
          ${action}
        </div>`;
      })
      .join("");
    return this._section(
      "suggest",
      `Looks recurring (${list.length})`,
      "Repeats at a regular interval but isn't a recurring series in the app. Creating one starts at the next expected date so nothing is double-counted.",
      items
    );
  }

  _section(kind, title, hint, innerHtml) {
    return `
      <div class="bank-reconcile-section br-${kind}">
        <h4>${this._esc(title)}</h4>
        <p class="bank-reconcile-section-hint">${this._esc(hint)}</p>
        ${innerHtml}
      </div>`;
  }

  _bindReportActions(container) {
    container.querySelectorAll(".br-action").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.getAttribute("data-act");
        const i = parseInt(btn.getAttribute("data-i"), 10);
        if (act === "add-missing") this._addBankRow(this.result.missingFromApp[i], true);
        else if (act === "add-pending") this._addBankRow(this.result.missingPending[i], false);
        else if (act === "settle") this._settle(this.result.clearedUnsettled[i]);
        else if (act === "fix-amount") this._fixAmount(this.result.reviewPairs[i]);
        else if (act === "fix-date") this._fixDate(this.result.dateDrifted[i]);
        else if (act === "shift-series") this._shiftSeries(this.result.dateDrifted[i]);
        else if (act === "create-recurring") this._createRecurringFromSuggestion(this.result.recurringSuggestions[i]);
      });
    });

    // Clicking a row (anywhere but its action button) opens that day's modal —
    // the bank line's date for bank-only rows, the app entry's date otherwise.
    container.querySelectorAll(".bank-reconcile-row[data-open-date]").forEach((row) => {
      row.addEventListener("click", (e) => {
        if (e.target.closest("button")) return; // let action buttons do their thing
        const date = row.getAttribute("data-open-date");
        if (date) this.onOpenDay(date);
      });
    });
  }

  // ---- Actions -----------------------------------------------------------

  _addBankRow(bankRow, settled) {
    if (!bankRow) return;
    const amount = Math.abs(bankRow.signed);
    const transaction = {
      amount: Math.round(amount * 100) / 100,
      type: bankRow.signed < 0 ? "expense" : "income",
      description: this._normalizeMerchant(bankRow.description),
    };
    if (transaction.type === "expense") {
      transaction.settled = settled !== false;
      if (settled === false) {
        transaction.bankStatus = "pending";
      }
    }
    const date = settled !== false ? bankRow.postedDate || bankRow.date : bankRow.date;
    this.store.addTransaction(date, transaction);
    Utils.showNotification(`Added ${transaction.description} on ${this._shortDate(date)}`);
    this._afterMutation();
  }

  // Settle a cleared-but-unsettled entry, dated to the day it actually settled
  // (the bank's Posted Date) so it counts on that day. When the settle date is
  // the entry's own date, just mark it settled in place. Otherwise move it:
  // one-time entries move directly; recurring instances can't be moved as
  // expansions, so we skip the original occurrence and re-add it as a settled
  // one-time entry on the settle date (same pattern as the carried-forward
  // Settle button).
  _settle(pair) {
    if (!pair || !pair.app) return;
    const appItem = pair.app;
    const index = this._currentIndex(appItem);
    if (index === -1) {
      Utils.showNotification("Could not locate that entry to settle.", "error");
      return;
    }
    const settleDate = (pair.bank && pair.bank.postedDate) || appItem.date;

    if (settleDate === appItem.date) {
      this.store.setTransactionBankStatus(appItem.date, index, "cleared");
      Utils.showNotification("Marked settled.");
      this._afterMutation();
      return;
    }

    this._relocateEntry(appItem, index, settleDate, true);
    Utils.showNotification(`Settled and moved to ${this._shortDate(settleDate)}.`);
    this._afterMutation();
  }

  // Re-date a matched-but-drifted entry to the bank's transaction date (how
  // app entries are dated; for an ACH draft, the day the money left) — or to
  // the posted date for an anchor-crossing pair, where the transaction date is
  // the side of the Ending Balance the entry already sits on. The builder
  // picks which via `targetDate`; the fallback keeps older callers working.
  _fixDate(pair) {
    if (!pair || !pair.app || !pair.bank) return;
    const appItem = pair.app;
    const index = this._currentIndex(appItem);
    if (index === -1) {
      Utils.showNotification("Could not locate that entry to move.", "error");
      return;
    }
    const target = pair.targetDate || pair.bank.date;
    if (target === appItem.date) return;
    this._relocateEntry(appItem, index, target, false);
    Utils.showNotification(`Moved to ${this._shortDate(target)}.`);
    this._afterMutation();
  }

  // Shift a drifted recurring series so it draws on the day the bank actually
  // drafts: startDate moves by the drift delta (endDate too, preserving the
  // occurrence count). Offered only for first-occurrence drifts on
  // startDate-anchored patterns (see _seriesShiftable), so no already-posted
  // occurrence is rewritten; re-expansion then regenerates this month's
  // instance on the new day, no skip/move bookkeeping needed.
  _shiftSeries(pair) {
    if (!pair || !pair.app || !pair.bank || !pair.app.recurringId) return;
    const rec = (this.store.getRecurringTransactions() || []).find(
      (r) => r && r.id === pair.app.recurringId
    );
    if (!rec) {
      Utils.showNotification("Could not locate that recurring series.", "error");
      return;
    }
    const delta = this._dayDelta(pair.app.date, pair.bank.date);
    if (delta === 0) return;
    const updates = { startDate: this._shiftIso(rec.startDate, delta) };
    if (rec.endDate) {
      updates.endDate = this._shiftIso(rec.endDate, delta);
    }
    this.store.updateRecurringTransaction(rec.id, updates);
    // Materialized MODIFIED instances at old dates survive re-expansion
    // (hand-edits are preserved by design), so leaving any behind would
    // duplicate the instances the shifted series regenerates on the new days.
    // Snapshot and relocate every modified instance and skip for this series
    // by `delta`, dropping stale `originalDate` so occurrence keys match the
    // regenerated slots. Pure expansions need nothing; _afterMutation clears
    // and regenerates them.
    const transactions = this.store.getTransactions();
    const toRelocate = [];
    Object.keys(transactions).forEach((oldDate) => {
      const list = transactions[oldDate];
      if (!Array.isArray(list)) return;
      list.forEach((inst) => {
        if (inst && inst.recurringId === rec.id && inst.modifiedInstance === true) {
          toRelocate.push({ oldDate, inst });
        }
      });
    });
    const nowIso = new Date().toISOString();
    toRelocate.forEach(({ oldDate, inst }) => {
      const list = transactions[oldDate];
      const idx = list ? list.indexOf(inst) : -1;
      if (idx !== -1) {
        list.splice(idx, 1);
        if (list.length === 0) {
          delete transactions[oldDate];
        }
      }
      // _seriesShiftable excludes business-day-adjusted series, so any
      // originalDate here is stale bookkeeping — drop it, or the occurrence
      // key would still point at the old date and the duplicate would return.
      delete inst.originalDate;
      inst._lastModified = nowIso;
      const newDate = this._shiftIso(oldDate, delta);
      if (!transactions[newDate]) {
        transactions[newDate] = [];
      }
      transactions[newDate].push(inst);
    });

    const skippedMap =
      typeof this.store.getSkippedTransactions === "function"
        ? this.store.getSkippedTransactions()
        : this.store.skippedTransactions;
    if (skippedMap && typeof skippedMap === "object") {
      const skippedDates = Object.keys(skippedMap).filter(
        (d) => Array.isArray(skippedMap[d]) && skippedMap[d].includes(rec.id)
      );
      skippedDates.forEach((oldDate) => {
        this.store.setTransactionSkipped(oldDate, rec.id, false);
      });
      skippedDates.forEach((oldDate) => {
        this.store.setTransactionSkipped(this._shiftIso(oldDate, delta), rec.id, true);
      });
    }
    Utils.showNotification(
      `Series moved — now recurring from ${this._shortDate(updates.startDate)}.`
    );
    this._afterMutation();
  }

  // A drifted recurring instance can have its whole series shifted only when
  // that is a safe, well-defined day change: the occurrence pattern must be
  // anchored on startDate alone (not semi-monthly days, day-specific rules,
  // last-day-of-month, or a business-day adjustment that would re-apply after
  // the shift), and this instance must be the series' first occurrence —
  // shifting the anchor under a series with earlier occurrences would rewrite
  // history. Later-occurrence drifts still get the single-instance Move.
  //
  // A debt minimum-payment series is excluded outright: its schedule is owned
  // by the debt record, not by the recurring definition. The snowball
  // projection builds its own template straight from the debt
  // (buildDebtRecurringTransaction), so a shifted definition immediately
  // disagrees with the plan about when minimums fall — and the next debt edit
  // calls ensureMinimumPaymentRecurring, which rewrites startDate back from
  // debt.dueStartDate and silently undoes the shift. Change the due date in the
  // Debt Snowball panel instead; the per-instance Move is still offered here.
  _seriesShiftable(appItem, recurringById) {
    if (!appItem.recurringId) return false;
    const rec = recurringById.get(appItem.recurringId);
    if (!rec || !rec.recurrence || !rec.startDate) return false;
    if (rec.debtId) return false;
    if (rec.recurrence === "once" || rec.recurrence === "semi-monthly") return false;
    if (rec.daySpecific || rec.lastDayOfMonth) return false;
    if (rec.businessDayAdjustment && rec.businessDayAdjustment !== "none") return false;
    return rec.startDate >= appItem.date;
  }

  // Move an entry to `targetDate` (the day the bank says the money moved),
  // preserving its fields; forceSettled additionally marks it settled (the
  // _settle path). One-time entries move directly; recurring instances can't
  // be moved as expansions, so we skip the original occurrence and re-add it
  // as a one-time entry on the target date (same pattern as the
  // carried-forward Settle button). Debt links (debtId/debtRole/debtName) are
  // preserved so debt paid-so-far tracking still counts the moved payment; the
  // copy carries no recurringId, so cleanupOrphanedDebtMinimums leaves it be.
  _relocateEntry(appItem, index, targetDate, forceSettled) {
    // Snapshot the entry before removing it, preserving allocation fields, and
    // re-add it on the target date as a fresh object (new id; the delete is
    // tombstoned for merge).
    const tx = this.store.getTransactions()[appItem.date][index];
    const moved = {
      amount: tx.amount,
      type: tx.type,
      description: tx.description,
    };
    if (tx.type === "expense") {
      moved.settled = forceSettled ? true : tx.settled !== false;
    }
    // Settling here means the bank posted it on the target date. A plain
    // re-date keeps whatever the bank status was: the fix-date action only
    // corrects WHEN the money moved, and dropping the stamp would turn a
    // cleared recurring bill into "Not in bank" (see carryBankStatus).
    if (forceSettled) moved.bankStatus = "cleared";
    else this.store.carryBankStatus(tx, moved);
    if (tx.debtId) moved.debtId = tx.debtId;
    if (tx.debtRole) moved.debtRole = tx.debtRole;
    if (tx.debtName) moved.debtName = tx.debtName;
    if (tx.allocated === true) {
      moved.allocated = true;
      if (tx.autoCloseout === true) {
        moved.autoCloseout = true;
        // Keep the close-out deadline, floored at the target date so the
        // relocated bucket isn't instantly forfeited by the expiry sweep.
        const carried = tx.closeoutDate || appItem.date;
        moved.closeoutDate = carried < targetDate ? targetDate : carried;
      }
    }
    // Carry the whole allocation split, including each row's series/period
    // provenance, so a relocated draw keeps feeding the allocation's demand
    // history even after its bucket is forfeited.
    this.store.carryAllocationDraws(tx, moved);

    if (appItem.recurringId) {
      const recId = appItem.recurringId;
      this.store.deleteTransaction(appItem.date, index);
      // Skip the original occurrence so re-expansion won't recreate it, and
      // record the move so the calendar/recurrence track the relocation.
      if (!this.recurringManager.isTransactionSkipped(appItem.date, recId)) {
        this.recurringManager.toggleSkipTransaction(appItem.date, recId);
      }
      this.store.moveTransaction(recId, appItem.date, targetDate);
      moved.movedFrom = appItem.date;
      moved.originalRecurringId = recId;
      this.store.addTransaction(targetDate, moved);
    } else {
      // An entry that is ALREADY a moved copy of a recurring occurrence (a
      // carried-forward Settle, an earlier Move) stays one: the copy keeps
      // naming its occurrence and the move record follows it to the new date
      // (see TransactionStore.carryMoveProvenance).
      this.store.carryMoveProvenance(tx, moved, targetDate);
      this.store.deleteTransaction(appItem.date, index);
      this.store.addTransaction(targetDate, moved);
    }
  }

  _fixAmount(pair) {
    if (!pair) return;
    const appItem = pair.app;
    const index = this._currentIndex(appItem);
    if (index === -1) {
      Utils.showNotification("Could not locate that entry to update.", "error");
      return;
    }
    const list = this.store.getTransactions()[appItem.date];
    const target = list[index];
    const newAmount = Math.abs(pair.bank.signed);
    if (target.recurringId) {
      // A recurring expansion must be edited through editTransaction so it's
      // flagged a modifiedInstance (and given a stable id). A bare
      // store.updateTransaction leaves it recurringId-only, which
      // _filterPersistedTransactions drops on save — the amount fix would
      // silently revert on the next reload/sync.
      this.recurringManager.editTransaction(
        appItem.date,
        index,
        { amount: newAmount },
        "this"
      );
    } else {
      this.store.updateTransaction(appItem.date, index, {
        ...target,
        amount: newAmount,
      });
    }
    Utils.showNotification(`Updated amount to $${Utils.formatAmount(newAmount)}.`);
    this._afterMutation();
  }

  // Re-locate an app entry in the live store (indices shift as data changes).
  _currentIndex(appItem) {
    const list = this.store.getTransactions()[appItem.date];
    if (!Array.isArray(list)) return -1;
    if (appItem.id) {
      // A deleted identified row must not fall back to a different purchase
      // with the same amount and description while this report is still open.
      return list.findIndex((t) => t.id === appItem.id);
    }
    return list.findIndex(
      (t) =>
        t.type === appItem.type &&
        Math.abs((Number(t.amount) || 0) - appItem.amount) < 0.005 &&
        (typeof t.description === "string" ? t.description : "") === appItem.description &&
        (t.recurringId || null) === appItem.recurringId
    );
  }

  // Re-run the comparison against the (now changed) app data and refresh both
  // this report and the calendar. _allBankRows is the full statement stashed by
  // _run, so the re-run compares against the same bank lines.
  _afterMutation() {
    this.onChange();
    this.recurringManager.invalidateCache();
    if (this._allBankRows) this._run(this._allBankRows);
  }

  // ---- Merchant normalization (display / prefill only) -------------------

  _normalizeMerchant(desc) {
    if (!desc) return "";
    // Coerce like its sibling _nameTokens already does. Bank descriptions come
    // from the CSV parser and are always strings, but app-side ones are read
    // straight off stored transactions, and nothing coerces `description` on
    // the way in from an import or a cloud merge — a non-string here would
    // make a good statement fail as "Could not read that CSV file".
    desc = typeof desc === "string" ? desc : String(desc);
    const map = [
      [/CHICK-?FIL-?A/i, "Chick-fil-A"],
      [/WM SUPERCENTER|WAL-?MART|WAL WAL-MART|MURPHY\d*ATWALMRT/i, "Walmart"],
      [/CIRCLE K/i, "Circle K"],
      [/MCDONALD'?S|MCDONALDS/i, "McDonald's"],
      [/WENDY'?S/i, "Wendy's"],
      [/PUBLIX/i, "Publix"],
      [/AMAZON|AMZN/i, "Amazon"],
      [/DUNKIN/i, "Dunkin"],
      [/NETFLIX/i, "Netflix"],
      [/APPLE\.COM\/BILL/i, "Apple"],
      [/ANTHROPIC|CLAUDE/i, "Claude"],
      [/AVANT/i, "Avant"],
      [/VISIBLE/i, "Visible"],
      [/AFFIRM/i, "Affirm"],
      [/DOORDASH|DD \*DOORDASH/i, "DoorDash"],
      [/DOLLARTREE|DOLLAR TREE/i, "Dollar Tree"],
      [/FIVE BELOW/i, "Five Below"],
      [/RACETRAC/i, "RaceTrac"],
      [/CULVERS/i, "Culvers"],
      [/IHOP/i, "IHOP"],
      [/ARBYS|ARBY'?S/i, "Arby's"],
      [/POLLO TROPICAL/i, "Pollo Tropical"],
      [/CHEESECAKE/i, "Cheesecake Factory"],
      [/WAWA/i, "Wawa"],
      [/7-ELEVEN|7-11/i, "7-Eleven"],
      [/PMUSA/i, "PMUSA"],
      [/FILM SOCIETY/i, "Film Society"],
      [/SUNCOAST CREDIT UNION/i, "Suncoast ATM"],
      [/EMPATH HEALTH|TIDEWELL/i, "Empath Health"],
    ];
    for (const [re, name] of map) {
      if (re.test(desc)) return name;
    }
    // Generic cleanup: strip transaction-type prefixes, ref/card/store numbers.
    let s = desc;
    s = s.replace(/^(Recurring\s+)?(Withdrawal|Deposit)\s+/i, "");
    s = s.replace(/^(POS|Debit Card|ACH|at ATM)\s+/i, "");
    s = s.replace(/#\S+/g, "");
    s = s.replace(/Card\s+\d+\s*$/i, "");
    s = s.replace(/\s{2,}/g, " ").trim();
    return s || desc;
  }

  // ---- Small helpers -----------------------------------------------------

  _shortDate(iso) {
    const [y, m, d] = iso.split("-");
    return `${parseInt(m, 10)}/${parseInt(d, 10)}`;
  }

  _esc(str) {
    return Utils.escapeHtml(str);
  }

  // Every value interpolated into raw markup goes through here or _esc —
  // including date keys. They normally come from _toIsoDate's strict regex or
  // the app's own map keys, but an imported backup can carry any string as a
  // key, and an unescaped one would break out of the attribute.
  _attr(str) {
    return Utils.escapeHtml(str);
  }
}
