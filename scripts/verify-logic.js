const fs = require('fs');
const path = require('path');

// Mock Browser Environment
const localStorageData = {};
global.localStorage = {
  getItem: (key) => localStorageData[key] || null,
  setItem: (key, val) => { localStorageData[key] = val; },
  removeItem: (key) => { delete localStorageData[key]; },
  clear: () => { for (const k in localStorageData) delete localStorageData[k]; }
};

global.window = {
  localStorage: global.localStorage,
  // No-op listener stubs, mirroring the global.document stub below. The UI
  // classes register window-level listeners in their constructors
  // (DebtSnowballUI's popstate handler), so a test that instantiates one needs
  // these to exist — without them the constructor throws before the test can
  // reach the logic it is actually about.
  addEventListener: () => {},
  removeEventListener: () => {},
};
// Form fields the tests want a UI method to read. Empty by default, so
// getElementById keeps returning null for every test that predates it; TEST 49
// fills it in to drive a real form-submit path headlessly.
global.__domFields = {};
global.document = {
  addEventListener: () => {},
  // Kept in step with the other harness's stub (see the note below):
  // PinProtection.stopInactivityMonitoring detaches its activity listeners.
  removeEventListener: () => {},
  getElementById: (id) =>
    Object.prototype.hasOwnProperty.call(global.__domFields, id)
      ? { value: global.__domFields[id], focus() {}, style: {}, setAttribute() {} }
      : null,
  // Empty NodeList, the same "nothing is on the page" answer getElementById
  // gives. TEST 49 drives saveDebt, which reads the end-condition radios.
  querySelectorAll: () => []
};
// Shared by the Utils stub below so parseDateString and
// isLastCalendarDayOfMonth cannot drift apart from each other, or from
// js/utils.js (TEST 81 compares them).
function __parseDateStringStub(str) {
  if (!str || typeof str !== 'string') return null;
  const [y, m, d] = str.split('T')[0].split('-').map(Number);
  // Number.isFinite, not !isNaN — isNaN(Infinity) === false let "1e999-01-01"
  // through as an Invalid Date in js/utils.js.
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  const parsed = new Date(y, m - 1, d, 12, 0, 0);
  if (isNaN(parsed.getTime())) return null;
  return parsed;
}

global.Utils = {
  generateUniqueId: () => Math.random().toString(36).substr(2, 9),
  formatDateString: (date) => {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  },
  // Mirrors js/utils.js exactly: null for empty/malformed input, and the date
  // part of an ISO date-time ("2026-06-28T00:00") is kept. A looser stub here
  // lets code that would throw or misparse in the browser pass the tests.
  parseDateString: (str) => __parseDateStringStub(str),
  isLastCalendarDayOfMonth: (str) => {
    // Same parse, same arithmetic as js/utils.js. Reimplementing it
    // independently made the stub and the real helper disagree on malformed
    // input — exactly where a harness silently stops testing the app.
    const date = __parseDateStringStub(str);
    if (!date) return false;
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return date.getDate() === lastDay;
  },
  // No-op UI helpers so headless tests can drive UI-adjacent methods
  // (e.g. BankReconcileUI._shiftSeries) that fire notifications.
  showNotification: () => {},
  formatDisplayDate: (str) => str,
  formatAmount: (amount) => {
    const raw = typeof amount === "number" && isFinite(amount) ? amount : 0;
    // Mirrors js/utils.js: a computed -0 or sub-half-cent negative float must
    // not render as "-0.00".
    const n = Math.abs(raw) < 0.005 ? 0 : raw;
    return n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  },
  // --- Kept identical in scripts/verify-logic.js and
  // scripts/verify-walk-parity.js. A stub that is thinner than the other lets
  // code pass in one harness and throw in the other, and a member missing from
  // both means any test that reaches it dies on a bare TypeError instead of
  // exercising the path. Dialogs resolve to their CANCEL value so a test that
  // unexpectedly reaches one takes the "user declined" branch rather than
  // silently confirming something destructive.
  // The shared #appModal hand-off protocol: PinProtection.showUnlockDialog
  // drives that element directly and publishes its teardown here so a newer
  // dialog can preempt it (see js/utils.js showModalDialog / js/pin-protection.js).
  _activeModalClose: null,
  showModalDialog: async () => undefined,
  showModalAlert: async () => undefined,
  showModalConfirm: async () => false,
  showModalPrompt: async () => null,
  cancelActiveModalDialog: () => {},
  showUndoToast: () => {},
  showLoading: () => {},
  hideLoading: () => {},
  announceToScreenReader: () => {},
  cleanUpHtmlArtifacts: () => {},
  // The recurrence-form builders need a live DOM container; a test that needs
  // them must supply one and override these.
  buildSemiMonthlyOptions: () => {},
  buildCustomIntervalOptions: () => {},
  buildBusinessDayOptions: () => {},
  buildEndConditionOptions: () => {},
  MONTH_LABELS: [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ],
  WEEKDAY_LABELS: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  DAY_SPECIFIC_OPTIONS: [],
  escapeHtml: (str) => String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
};
// Minimal ModalManager stub — bank-reconcile references it only in show/hide,
// which these tests never call, but the stub keeps accidental calls harmless.
global.ModalManager = {
  openModal: () => {},
  closeModal: () => {},
  topModal: () => null
};

const vm = require('vm');

// Load source files
const jsDir = path.join(__dirname, '../js');
const files = [
  'transaction-store.js',
  // TransactionStore prototype companions (class file must load first)
  'transaction-store-persistence.js',
  'transaction-store-domains.js',
  'transaction-store-allocations.js',
  'recurring-manager.js',
  'calculation-service.js',
  'cloud-sync.js',
  'debt-snowball.js',
  // DebtSnowballUI prototype companions (class file must load first)
  'debt-snowball-engine.js',
  'debt-snowball-payments.js',
  'debt-snowball-render.js',
  'bank-reconcile.js'
];

files.forEach(file => {
  const content = fs.readFileSync(path.join(jsDir, file), 'utf8');
  vm.runInThisContext(content);
});

console.log("TEST 1: Basic Transaction Logic");
const store = new TransactionStore();
store.resetData();

const today = new Date();
const dateStr = Utils.formatDateString(today);

store.addTransaction(dateStr, {
  amount: 100,
  type: 'income',
  description: 'Salary'
});

store.addTransaction(dateStr, {
  amount: 50,
  type: 'expense',
  description: 'Groceries'
});

const txns = store.getTransactions()[dateStr];
if (txns.length !== 2) throw new Error("Transactions not added");
console.log("✅ Transactions added");

console.log("TEST 2: Calculation Service");
const recurringManager = new RecurringTransactionManager(store);
const calcService = new CalculationService(store, recurringManager);

calcService.updateMonthlyBalances(today);
const totals = calcService.calculateDailyTotals(dateStr);

if (totals.income !== 100) throw new Error(`Expected income 100, got ${totals.income}`);
if (totals.expense !== 50) throw new Error(`Expected expense 50, got ${totals.expense}`);
console.log("✅ Daily totals correct");

// TEST 3: Recurring Logic (Expansion)
console.log("TEST 3: Recurring Logic");
const nextMonth = new Date(today);
nextMonth.setMonth(nextMonth.getMonth() + 1);
const nextMonthStr = Utils.formatDateString(nextMonth);
const nextMonthKey = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}`;

recurringManager.addRecurringTransaction({
  amount: 200,
  type: 'expense',
  description: 'Rent',
  recurrence: 'monthly',
  startDate: dateStr
});

// Force expansion for next month
recurringManager.applyRecurringTransactions(nextMonth.getFullYear(), nextMonth.getMonth());

// Check cache
const cached = recurringManager.getCached(nextMonth.getFullYear(), nextMonth.getMonth());
if (!cached || cached.length === 0) throw new Error("Recurring transactions not expanded/cached");

// Verify content
const rentTxn = cached.find(item => item.transaction.description === 'Rent');
if (!rentTxn) throw new Error("Rent transaction not found in next month");
console.log("✅ Recurring transactions expanded");

// TEST 4: Editing future recurring transactions preserves recurrence metadata
console.log("TEST 4: Future Edit Preserves Recurrence Metadata");
const metadataStore = new TransactionStore();
metadataStore.resetData();
const metadataRecurringManager = new RecurringTransactionManager(metadataStore);

const recurringId = metadataStore.addRecurringTransaction({
  id: "semi-last-day-recurring",
  amount: 75,
  type: "expense",
  description: "Debt Minimum",
  recurrence: "semi-monthly",
  startDate: "2026-01-31",
  semiMonthlyDays: [1, 31],
  semiMonthlyLastDay: true,
  debtId: "debt-1",
  debtRole: "minimum",
  debtName: "Visa",
});

metadataStore.addTransaction("2026-01-31", {
  amount: 75,
  type: "expense",
  description: "Debt Minimum",
  recurringId,
  settled: true
});

const edited = metadataRecurringManager.editTransaction(
  "2026-01-31",
  0,
  { amount: 80, type: "expense", description: "Updated Debt Minimum" },
  "future"
);

if (!edited) throw new Error("Future recurring edit failed");

const updatedRecurring = metadataStore
  .getRecurringTransactions()
  .find((rt) => rt.id !== recurringId);

if (!updatedRecurring) throw new Error("New future recurring transaction was not created");
if (updatedRecurring.semiMonthlyLastDay !== true) {
  throw new Error("semiMonthlyLastDay was not preserved on future edit");
}
if (updatedRecurring.debtId !== "debt-1") {
  throw new Error("debtId was not preserved on future edit");
}
if (updatedRecurring.debtRole !== "minimum") {
  throw new Error("debtRole was not preserved on future edit");
}
if (updatedRecurring.debtName !== "Visa") {
  throw new Error("debtName was not preserved on future edit");
}
console.log("✅ Future recurring edit keeps debt and semi-monthly metadata");

// TEST 5: Cloud sync detects generic local changes via lastUpdated
console.log("TEST 5: Cloud Sync Local Change Detection");
const syncStore = new TransactionStore();
syncStore.resetData();
syncStore.addTransaction("2026-04-02", {
  amount: 10,
  type: "expense",
  description: "Coffee"
});
syncStore.flushPendingSave();

const cloudSync = new CloudSync(syncStore, () => {});
cloudSync._lastSyncTime = new Date(Date.now() - 60000);

if (!cloudSync._hasLocalChangesSinceSync(syncStore.exportData())) {
  throw new Error("Cloud sync failed to detect recent local changes");
}

cloudSync._lastSyncTime = new Date(Date.now() + 60000);
if (cloudSync._hasLocalChangesSinceSync(syncStore.exportData())) {
  throw new Error("Cloud sync reported local changes after sync time");
}
console.log("✅ Cloud sync detects local changes using lastUpdated");

// TEST 6: Debt summaries include auto-infusions before cutoff
console.log("TEST 6: Debt Summaries Include Auto Infusions");
const debtStore = new TransactionStore();
debtStore.resetData();
const debtRecurringManager = new RecurringTransactionManager(debtStore);
const debtUI = Object.create(DebtSnowballUI.prototype);
debtUI.store = debtStore;
debtUI.recurringManager = debtRecurringManager;
debtUI.daySpecificOptions = [];

const debtOneId = debtStore.addDebt({
  name: "Card A",
  balance: 100,
  minPayment: 10,
  dueDay: 1,
  recurrence: "monthly",
  dueStartDate: "2026-03-01"
});
debtStore.addDebt({
  name: "Card B",
  balance: 200,
  minPayment: 20,
  dueDay: 1,
  recurrence: "monthly",
  dueStartDate: "2026-03-01"
});
debtStore.addCashInfusion({
  name: "Windfall",
  amount: 60,
  date: "2026-03-10",
  targetDebtId: null
});

const debtSummaries = debtUI.getDebtSummaries(new Date(2026, 3, 1));
const debtOneSummary = debtSummaries.find((summary) => summary.debt.id === debtOneId);
if (!debtOneSummary) throw new Error("Debt summary not found");
if (debtOneSummary.remaining !== 40) {
  throw new Error(`Expected auto infusion to reduce balance to 40, got ${debtOneSummary.remaining}`);
}
console.log("✅ Auto infusions are included in debt summaries");

// TEST 7: Current month projection respects payments already made this month
console.log("TEST 7: Current Month Projection Uses Completed Payments");
const currentMonthStore = new TransactionStore();
currentMonthStore.resetData();
const currentMonthRecurringManager = new RecurringTransactionManager(currentMonthStore);
const currentMonthDebtUI = Object.create(DebtSnowballUI.prototype);
currentMonthDebtUI.store = currentMonthStore;
currentMonthDebtUI.recurringManager = currentMonthRecurringManager;
currentMonthDebtUI.daySpecificOptions = [];

const now = new Date();
const currentYear = now.getFullYear();
const currentMonth = now.getMonth();
const currentMonthKey = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
const firstOfCurrentMonth = `${currentMonthKey}-01`;
const currentDebtId = currentMonthStore.addDebt({
  name: "Current Month Card",
  balance: 100,
  minPayment: 50,
  dueDay: 1,
  recurrence: "monthly",
  dueStartDate: firstOfCurrentMonth
});
currentMonthStore.addTransaction(firstOfCurrentMonth, {
  amount: 50,
  type: "expense",
  description: "Debt Payment: Current Month Card",
  debtId: currentDebtId,
  debtRole: "minimum"
});

const currentProjection = currentMonthDebtUI.calculateSnowballProjection(
  currentYear,
  currentMonth,
  true
);
if (currentProjection.viewBalances[currentDebtId] !== 50) {
  throw new Error(
    `Expected current month projection balance 50 after completed payment, got ${currentProjection.viewBalances[currentDebtId]}`
  );
}
if ((currentProjection.monthTargets[currentMonthKey]?.monthlyTotalsByDebtId?.[currentDebtId] || 0) !== 0) {
  throw new Error("Current month projection still counts minimum payments that already occurred");
}
console.log("✅ Current month projection excludes completed payments");

// TEST 8: Paid/remaining do not depend on which past months were rendered.
// A debt whose schedule began before any viewed month must still report all
// past payments (getHistoricalDebtSnapshot expands history before reading it).
console.log("TEST 8: Debt History Is Expanded Before Snapshotting");
const historyStore = new TransactionStore();
historyStore.resetData();
const historyRecurringManager = new RecurringTransactionManager(historyStore);
const historyUI = Object.create(DebtSnowballUI.prototype);
historyUI.store = historyStore;
historyUI.recurringManager = historyRecurringManager;
historyUI.daySpecificOptions = [];

const historyDebtId = historyStore.addDebt({
  name: "Backdated Card",
  balance: 1000,
  minPayment: 100,
  dueDay: 5,
  recurrence: "monthly",
  dueStartDate: "2026-01-05",
});
historyUI.ensureMinimumPaymentRecurring(
  historyStore.getDebts().find((d) => d.id === historyDebtId)
);
// No months are pre-expanded. Cutoff = 2026-06-01 => Jan..May payments (5 x 100)
// should be counted, leaving 1000 - 500 = 500 regardless of render history.
const historySummary = historyUI
  .getDebtSummaries(new Date(2026, 5, 1))
  .find((s) => s.debt.id === historyDebtId);
if (!historySummary) throw new Error("History debt summary not found");
if (historySummary.paid !== 500 || historySummary.remaining !== 500) {
  throw new Error(
    `Expected paid 500 / remaining 500 from expanded history, got paid ${historySummary.paid} / remaining ${historySummary.remaining}`
  );
}
console.log("✅ Past debt payments are counted without pre-rendering months");

// TEST 9: The snowball is materialized across a forward window, not just the
// viewed month, so forward balances and the 30-day Minimum (which read
// materialized transactions) reflect planned snowball spend for months the user
// has not opened. Under the floor model a debt is paid off in full on the day
// the projected checking surplus above the floor (here $0) can cover it. With a
// healthy recurring income the surplus accrues over a couple of months and the
// payoff lands in a forward month the user never opened. Date is frozen for
// determinism.
console.log("TEST 9: Snowball Materializes Across The Forward Horizon");
const H_RealDate = Date;
const H_FIXED_TODAY = new H_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
class H_FrozenDate extends H_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(H_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return H_FIXED_TODAY.getTime(); }
}
global.Date = H_FrozenDate;
try {
  const horizonStore = new TransactionStore();
  horizonStore.resetData();
  const horizonRecurringManager = new RecurringTransactionManager(horizonStore);
  const horizonCalc = new CalculationService(
    horizonStore,
    horizonRecurringManager
  );
  const horizonUI = Object.create(DebtSnowballUI.prototype);
  horizonUI.store = horizonStore;
  horizonUI.recurringManager = horizonRecurringManager;
  horizonUI.calculationService = horizonCalc;
  horizonUI.daySpecificOptions = [];

  const horizonY = 2026;
  const horizonM = 5; // June (0-indexed)
  // Recurring monthly income drives a steady surplus above the $0 floor.
  horizonStore.addRecurringTransaction({
    startDate: "2026-06-01",
    amount: 2000,
    type: "income",
    description: "Salary",
    recurrence: "monthly",
  });
  // A debt large enough that the surplus only covers it a couple of months out.
  const horizonDebtId = horizonStore.addDebt({
    name: "Card X",
    balance: 5000,
    minPayment: 50,
    dueDay: 15,
    recurrence: "monthly",
    interestRate: 0,
    dueStartDate: "2026-06-15",
  });
  horizonUI.ensureMinimumPaymentRecurring(
    horizonStore.getDebts().find((d) => d.id === horizonDebtId)
  );
  horizonStore.setDebtSnowballSettings({
    dailyFloor: 0,
    extraPaymentStartMonth: "",
    autoGenerate: true,
  });

  horizonRecurringManager.applyRecurringTransactions(horizonY, horizonM);
  horizonUI.ensureSnowballPaymentsForHorizon(horizonY, horizonM);

  // A forward month the user never opened must carry the materialized payoff.
  const currentPrefix = `${horizonY}-${String(horizonM + 1).padStart(2, "0")}`;
  const horizonTxns = horizonStore.getTransactions();
  let forwardSnowballCount = 0;
  Object.keys(horizonTxns).forEach((dk) => {
    if (dk.slice(0, 7) <= currentPrefix) return; // only months after June
    horizonTxns[dk].forEach((t) => {
      if (t.snowballGenerated === true) forwardSnowballCount += 1;
    });
  });
  if (forwardSnowballCount === 0) {
    throw new Error(
      "Expected snowball payoff materialized in a forward month without opening it"
    );
  }
  console.log("✅ Snowball is materialized for unopened forward months");
} finally {
  global.Date = H_RealDate;
}

// TEST 10: Cash-infusion allocation starts its projection at the infusion's
// own month, not earlier. The previous component-wise min(year)/min(month)
// could start the projection months early when the earliest infusion was in a
// prior year with a later month than "today", over-compounding simulated
// interest so an infusion that should pay off a small debt and overflow to the
// next was instead fully consumed by the first debt.
console.log("TEST 10: Infusion Allocation Projection Starts At Infusion Month");
const RealDate = Date;
const FIXED_TODAY = new RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
class FrozenDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) { super(FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return FIXED_TODAY.getTime(); }
}
global.Date = FrozenDate;
try {
  const infStore = new TransactionStore();
  infStore.resetData();
  const infRm = new RecurringTransactionManager(infStore);
  const infUI = Object.create(DebtSnowballUI.prototype);
  infUI.store = infStore;
  infUI.recurringManager = infRm;
  infUI.daySpecificOptions = [];

  const smallId = infStore.addDebt({ name: "Small", balance: 98, minPayment: 0, dueDay: 1, recurrence: "monthly", dueStartDate: "2025-01-01", interestRate: 24 });
  const bigId = infStore.addDebt({ name: "Big", balance: 500, minPayment: 0, dueDay: 1, recurrence: "monthly", dueStartDate: "2025-01-01", interestRate: 24 });
  // Earliest infusion is in a prior year (2025) with month (Sept) after today's month (June).
  infStore.addCashInfusion({ name: "Windfall", amount: 100, date: "2025-09-01", targetDebtId: null });
  infStore.flushPendingSave();

  const allocations = infUI.calculateInfusionAllocations();
  const infId = infStore.getCashInfusions()[0].id;
  const toSmall = (allocations[infId] && allocations[infId][smallId]) || 0;
  const toBig = (allocations[infId] && allocations[infId][bigId]) || 0;
  if (!(toBig > 0) || toSmall >= 100) {
    throw new Error(
      `Projection started too early: infusion put ${toSmall} on Small / ${toBig} on Big (expected Small < 100 with a small overflow to Big)`
    );
  }
  console.log("✅ Infusion projection starts at the infusion's month, not earlier");
} finally {
  global.Date = RealDate;
}

// TEST 11: Floor model specifics — (a) a debt is paid off on the day the surplus
// above the floor can cover it, NOT on the debt's due date; (b) a floor set above
// the reachable surplus blocks the lump-sum payoff entirely (minimums only).
console.log("TEST 11: Floor-Driven Payoff Timing And Floor Blocking");
const T11_RealDate = Date;
const T11_FIXED_TODAY = new T11_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
class T11_FrozenDate extends T11_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(T11_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return T11_FIXED_TODAY.getTime(); }
}
global.Date = T11_FrozenDate;
try {
  const makeUI = () => {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);
    const ui = Object.create(DebtSnowballUI.prototype);
    ui.store = s;
    ui.recurringManager = rm;
    ui.calculationService = calc;
    ui.daySpecificOptions = [];
    return { s, rm, ui };
  };

  // (a) Surplus already covers the debt; payoff must land on the availability
  // day (2026-06-16, the first projected day) and never on the 28th due date.
  {
    const { s, rm, ui } = makeUI();
    s.addRecurringTransaction({
      startDate: "2026-06-01",
      amount: 2000,
      type: "income",
      description: "Salary",
      recurrence: "monthly",
    });
    const debtId = s.addDebt({
      name: "Card A",
      balance: 1500,
      minPayment: 0,
      dueDay: 28,
      recurrence: "monthly",
      interestRate: 0,
      dueStartDate: "2026-06-28",
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true });
    rm.applyRecurringTransactions(2026, 5);
    ui.ensureSnowballPaymentsForHorizon(2026, 5);

    const txns = s.getTransactions();
    const hasSnowballOn = (date) =>
      (txns[date] || []).some((t) => t.snowballGenerated === true);
    if (!hasSnowballOn("2026-06-16")) {
      throw new Error("Expected payoff on availability day 2026-06-16");
    }
    if (hasSnowballOn("2026-06-28")) {
      throw new Error("Payoff must not land on the due date 2026-06-28");
    }
  }
  console.log("✅ Payoff lands on the availability day, not the due date");

  // (b) Tiny net surplus and a floor above the reachable balance — no lump-sum
  // payoff should ever materialize within the horizon.
  {
    const { s, rm, ui } = makeUI();
    s.addRecurringTransaction({
      startDate: "2026-06-01",
      amount: 100,
      type: "income",
      description: "Side income",
      recurrence: "monthly",
    });
    const debtId = s.addDebt({
      name: "Card B",
      balance: 1500,
      minPayment: 50,
      dueDay: 15,
      recurrence: "monthly",
      interestRate: 0,
      dueStartDate: "2026-06-15",
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    s.setDebtSnowballSettings({ dailyFloor: 1000, extraPaymentStartMonth: "", autoGenerate: true });
    rm.applyRecurringTransactions(2026, 5);
    ui.ensureSnowballPaymentsForHorizon(2026, 5);

    const txns = s.getTransactions();
    let snowballCount = 0;
    Object.keys(txns).forEach((dk) => {
      txns[dk].forEach((t) => {
        if (t.snowballGenerated === true) snowballCount += 1;
      });
    });
    if (snowballCount !== 0) {
      throw new Error(
        `Floor above reachable surplus must block payoff, found ${snowballCount} snowball payments`
      );
    }
  }
  console.log("✅ A floor above the reachable surplus blocks lump-sum payoff");

  // (c) A payoff that lands BEFORE the same-month minimum due date must suppress
  // that minimum (no stale minimum lingering on the calendar in the payoff month).
  {
    const { s, rm, ui } = makeUI();
    s.addRecurringTransaction({
      startDate: "2026-06-01",
      amount: 2000,
      type: "income",
      description: "Salary",
      recurrence: "monthly",
    });
    const debtId = s.addDebt({
      name: "Card C",
      balance: 1500,
      minPayment: 50,
      dueDay: 20,
      recurrence: "monthly",
      interestRate: 0,
      dueStartDate: "2026-06-20",
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true });
    rm.applyRecurringTransactions(2026, 5);
    ui.ensureSnowballPaymentsForHorizon(2026, 5);

    const txns = s.getTransactions();
    const paidEarly = (txns["2026-06-16"] || []).some(
      (t) => t.snowballGenerated === true
    );
    if (!paidEarly) {
      throw new Error("Expected early payoff on 2026-06-16");
    }
    const lingeringMin = (txns["2026-06-20"] || []).some(
      (t) => t.debtRole === "minimum" && t.debtId === debtId && Number(t.amount) > 0
    );
    if (lingeringMin) {
      throw new Error(
        "Minimum due after the same-month payoff must be suppressed, not left active"
      );
    }
  }
  console.log("✅ Minimum after a same-month payoff is suppressed");
} finally {
  global.Date = T11_RealDate;
}

// TEST 12: Cash-infusion breakdown follows the plan's lump-sum payoffs. A future
// infusion must not be credited to a debt the snowball plan has already paid off
// in an earlier month; it should flow to the next surviving debt. Without the
// plan overlay the monthly allocation sim keeps the paid-off debt alive and
// mis-attributes the infusion.
console.log("TEST 12: Infusion Breakdown Honors Plan Lump-Sum Payoffs");
const T12_RealDate = Date;
const T12_FIXED_TODAY = new T12_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
class T12_FrozenDate extends T12_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(T12_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return T12_FIXED_TODAY.getTime(); }
}
global.Date = T12_FrozenDate;
try {
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const calc = new CalculationService(s, rm);
  const ui = Object.create(DebtSnowballUI.prototype);
  ui.store = s;
  ui.recurringManager = rm;
  ui.calculationService = calc;
  ui.daySpecificOptions = [];

  s.addRecurringTransaction({
    startDate: "2026-06-01",
    amount: 1000,
    type: "income",
    description: "Salary",
    recurrence: "monthly",
  });
  const smallId = s.addDebt({ name: "Small", balance: 200, minPayment: 0, dueDay: 28, recurrence: "monthly", interestRate: 0, dueStartDate: "2026-06-28" });
  const bigId = s.addDebt({ name: "Big", balance: 6000, minPayment: 0, dueDay: 28, recurrence: "monthly", interestRate: 0, dueStartDate: "2026-06-28" });
  ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === smallId));
  ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === bigId));
  // Future infusion lands AFTER the plan pays Small off (June) but while Big is
  // still alive (paid much later).
  s.addCashInfusion({ name: "Windfall", amount: 100, date: "2026-09-01", targetDebtId: null });
  s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true });
  s.flushPendingSave();
  rm.applyRecurringTransactions(2026, 5);

  const projection = ui.calculateSnowballProjection(2026, 5, true);
  const infIndex = ui.getMonthIndex(2026, 8); // Sept
  const smallPaid = projection.payoffByDebtId[smallId];
  const bigPaid = projection.payoffByDebtId[bigId];
  if (!smallPaid || ui.getMonthIndex(smallPaid.year, smallPaid.month) >= infIndex) {
    throw new Error("Test setup: plan must pay Small off before the infusion month");
  }
  if (bigPaid && ui.getMonthIndex(bigPaid.year, bigPaid.month) <= infIndex) {
    throw new Error("Test setup: Big must still be alive at the infusion month");
  }

  const infId = s.getCashInfusions()[0].id;
  const withPlan = ui.calculateInfusionAllocations(projection);
  const toSmall = (withPlan[infId] && withPlan[infId][smallId]) || 0;
  const toBig = (withPlan[infId] && withPlan[infId][bigId]) || 0;
  if (toSmall !== 0 || toBig !== 100) {
    throw new Error(
      `Infusion must flow to the surviving debt: got Small ${toSmall}, Big ${toBig} (expected Small 0, Big 100)`
    );
  }

  // Without a projection passed in, the breakdown must still be the plan's
  // own. This half used to assert the opposite — that the bare monthly sim
  // "mis-credits Small with 100" — which pinned the third, disagreeing
  // simulation as expected behaviour. The breakdown is now read from the
  // projection walk and the snapshot, so both calls credit Big.
  const withoutPlan = ui.calculateInfusionAllocations();
  if (JSON.stringify(withoutPlan[infId]) !== JSON.stringify(withPlan[infId])) {
    throw new Error(
      `The breakdown depends on which caller asked: ${JSON.stringify(withoutPlan[infId])} vs ${JSON.stringify(withPlan[infId])}`
    );
  }
  if (JSON.stringify(withPlan[infId]) !== JSON.stringify(projection.infusionAllocations[infId])) {
    throw new Error("The breakdown is not what the projection walk applied");
  }
  s.cancelPendingSave();
  console.log("✅ Infusion breakdown skips plan-paid-off debts, flows to survivors");
} finally {
  global.Date = T12_RealDate;
}

// TEST 13: Allocation auto-close-out (pinning + expiry sweep) and recurring
// drawable buckets.
console.log(
  "TEST 13: Allocation auto-close-out + recurring buckets"
);
const A_RealDate = Date;
const A_FIXED_TODAY = new A_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
class A_FrozenDate extends A_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(A_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return A_FIXED_TODAY.getTime(); }
}
global.Date = A_FrozenDate;
try {
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);

  // A normal allocation rolls forward; an auto-close-out allocation is pinned.
  s.addTransaction("2026-06-10", {
    amount: 100, type: "expense", description: "Rolling", allocated: true, settled: true,
  });
  s.addTransaction("2026-06-15", {
    amount: 300, type: "expense", description: "Pinned",
    allocated: true, autoCloseout: true, settled: true,
  });
  s.rollForwardAllocations();
  // Rolling allocations now carry forward onto TODAY (2026-06-15), not a day
  // ahead, so they track the current day instead of sitting in the future.
  const movedRolling = (s.getTransactions()["2026-06-15"] || []).some(
    (t) => t.description === "Rolling"
  );
  const leftOldDate = !(s.getTransactions()["2026-06-10"] || []).some(
    (t) => t.description === "Rolling"
  );
  const pinnedStayed = (s.getTransactions()["2026-06-15"] || []).some(
    (t) => t.description === "Pinned"
  );
  if (!movedRolling || !leftOldDate) throw new Error("Normal allocation should roll forward to today");
  if (!pinnedStayed) throw new Error("Auto-close-out allocation must stay pinned to its date");
  console.log("✅ Auto-close-out allocations are pinned; normal ones roll forward");

  // The expiry sweep removes auto-close-out allocations once their date passes.
  s.addTransaction("2026-06-14", {
    amount: 50, type: "expense", description: "Expired",
    allocated: true, autoCloseout: true, settled: true,
  });
  s.closeOutExpiredAllocations();
  const expiredGone = !(s.getTransactions()["2026-06-14"] || []).some(
    (t) => t.description === "Expired"
  );
  const todayKept = (s.getTransactions()["2026-06-15"] || []).some(
    (t) => t.description === "Pinned"
  );
  if (!expiredGone) throw new Error("Past auto-close-out allocation should be swept");
  if (!todayKept) throw new Error("Today's auto-close-out allocation must survive the sweep");
  console.log("✅ Expiry sweep removes only past auto-close-out allocations");

  // An explicit closeoutDate overrides the bucket's own date for the sweep:
  // the bucket lives through the close-out date (drawable that day) and is
  // forfeited the day after. Legacy buckets without closeoutDate keep the
  // "closes when its own date passes" rule (covered by "Expired" above).
  s.addTransaction("2026-06-12", {
    amount: 40, type: "expense", description: "ClosedEarly",
    allocated: true, autoCloseout: true, settled: true, closeoutDate: "2026-06-14",
  });
  s.addTransaction("2026-06-10", {
    amount: 60, type: "expense", description: "ClosesToday",
    allocated: true, autoCloseout: true, settled: true, closeoutDate: "2026-06-15",
  });
  s.addTransaction("2026-06-10", {
    amount: 80, type: "expense", description: "ClosesLater",
    allocated: true, autoCloseout: true, settled: true, closeoutDate: "2026-06-20",
  });
  s.closeOutExpiredAllocations();
  const findByDesc = (date, desc) =>
    (s.getTransactions()[date] || []).some((t) => t.description === desc);
  if (findByDesc("2026-06-12", "ClosedEarly")) {
    throw new Error("Bucket past its closeoutDate should be swept");
  }
  if (!findByDesc("2026-06-10", "ClosesToday")) {
    throw new Error("Bucket closing today must survive the sweep (drawable through its close-out date)");
  }
  if (!findByDesc("2026-06-10", "ClosesLater")) {
    throw new Error("Bucket with a future closeoutDate must outlive its own past date");
  }
  // The future-closing bucket stays pinned to its own date (never rolls
  // forward) even though it outlives it.
  s.rollForwardAllocations();
  if (!findByDesc("2026-06-10", "ClosesLater")) {
    throw new Error("Auto-close-out bucket must stay pinned despite a future closeoutDate");
  }
  // Drawable window: offered for reference dates inside [date, closeoutDate],
  // not before its date and not after its close-out date.
  const offeredOn = (ref) =>
    s.getAllocations(ref).some((a) => a.description === "ClosesLater");
  if (offeredOn("2026-06-09")) {
    throw new Error("Bucket must not be drawable before its own date");
  }
  if (!offeredOn("2026-06-15") || !offeredOn("2026-06-20")) {
    throw new Error("Bucket must be drawable through its close-out date");
  }
  if (offeredOn("2026-06-21")) {
    throw new Error("Bucket must not be offered to expenses dated after its close-out date");
  }
  console.log("✅ closeoutDate extends a bucket's life and bounds its drawable window");

  // A recurring allocation drops a fresh drawable bucket each period; drawing
  // against it persists across re-expansion. A bucket can't be drawn before its
  // own date, so the instance is dated today (2026-06-15) to be drawable.
  const ralloc = new TransactionStore();
  ralloc.resetData();
  const rrm = new RecurringTransactionManager(ralloc);
  const rid = ralloc.addRecurringTransaction({
    startDate: "2026-06-15", amount: 400, type: "expense", description: "Groceries",
    recurrence: "monthly", allocated: true, autoCloseout: true, settled: true,
  });
  rrm.applyRecurringTransactions(2026, 5); // June
  const buckets = ralloc.getAllocations();
  const bucket = buckets.find((b) => b.description === "Groceries");
  if (!bucket || bucket.recurring !== true) {
    throw new Error("Recurring allocation should surface as a drawable bucket");
  }
  if (bucket.id !== `ralloc:${rid}:2026-06-15`) {
    throw new Error(`Unexpected synthetic bucket id: ${bucket.id}`);
  }
  // Draw $150 against it; the instance materializes and shrinks to $250.
  ralloc.addTransaction("2026-06-16", {
    amount: 150, type: "expense", description: "Store run",
    drawsFromAllocationId: bucket.id, settled: true,
  });
  const drawTxn = (ralloc.getTransactions()["2026-06-16"] || []).find(
    (t) => t.description === "Store run"
  );
  const inst = (ralloc.getTransactions()["2026-06-15"] || []).find(
    (t) => t.recurringId === rid
  );
  if (!inst || inst.modifiedInstance !== true || !inst.id) {
    throw new Error("Drawing must materialize the recurring instance (id + modifiedInstance)");
  }
  if (ralloc._roundCents(inst.amount) !== 250) {
    throw new Error(`Bucket should debit to 250, got ${inst.amount}`);
  }
  if (drawTxn.drawsFromAllocationId !== inst.id) {
    throw new Error("Draw link should be rewritten from the synthetic key to the real id");
  }
  // Re-expansion must not clobber the drawn-down (modified) instance.
  rrm.applyRecurringTransactions(2026, 5);
  const instAfter = (ralloc.getTransactions()["2026-06-15"] || []).find(
    (t) => t.recurringId === rid
  );
  if (!instAfter || ralloc._roundCents(instAfter.amount) !== 250) {
    throw new Error("Re-expansion must preserve the drawn-down recurring bucket");
  }
  console.log("✅ Recurring allocation buckets are drawable and persist across re-expansion");

  // Past auto-close-out instances are never materialized by expansion.
  const past = new TransactionStore();
  past.resetData();
  const prm = new RecurringTransactionManager(past);
  past.addRecurringTransaction({
    startDate: "2026-05-01", amount: 400, type: "expense", description: "Old budget",
    recurrence: "monthly", allocated: true, autoCloseout: true, settled: true,
  });
  prm.applyRecurringTransactions(2026, 4); // May (all before today)
  const hasPast = (past.getTransactions()["2026-05-01"] || []).some(
    (t) => t.description === "Old budget"
  );
  if (hasPast) throw new Error("Expansion must skip past auto-close-out instances");
  console.log("✅ Expansion skips already-expired recurring allocation instances");
} finally {
  global.Date = A_RealDate;
}

// TEST 14: Rolling (non-auto-close) recurring allocations. Each period's bucket
// stays live across its period and is forfeited when the next instance lands;
// the unspent remainder releases back to the balance, draws stay as expenses.
console.log("TEST 14: Rolling recurring allocations");
const B_RealDate = Date;
let B_FIXED = new B_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
class B_FrozenDate extends B_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(B_FIXED.getTime()); } else { super(...args); }
  }
  static now() { return B_FIXED.getTime(); }
}
global.Date = B_FrozenDate;
try {
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);

  // Monthly rolling allocation ($200) starting 2026-06-01, NO auto close-out.
  const rid = s.addRecurringTransaction({
    startDate: "2026-06-01", amount: 200, type: "expense", description: "Spending",
    recurrence: "monthly", allocated: true, settled: true,
  });
  rm.applyRecurringTransactions(2026, 5); // June

  const junInst0 = (s.getTransactions()["2026-06-01"] || []).find((t) => t.recurringId === rid);
  if (!junInst0 || junInst0.allocated !== true || junInst0.autoCloseout !== undefined) {
    throw new Error("Live June bucket must materialize at its past period date without autoCloseout");
  }
  const active = s.getAllocations("2026-06-15").find((b) => b.description === "Spending");
  if (!active || active.date !== "2026-06-01") {
    throw new Error("Active bucket for 06-15 should be the June 1 period (latest <= ref)");
  }
  console.log("✅ Rolling bucket stays live across its period and is the active draw target");

  // Draw $150 -> bucket shrinks to $50; draw is its own expense.
  s.addTransaction("2026-06-15", {
    amount: 150, type: "expense", description: "Shopping",
    drawsFromAllocationId: active.id, settled: true,
  });
  const junDrawn = (s.getTransactions()["2026-06-01"] || []).find((t) => t.recurringId === rid);
  if (s._roundCents(junDrawn.amount) !== 50) {
    throw new Error(`June bucket should debit to 50, got ${junDrawn.amount}`);
  }
  console.log("✅ Drawing against a rolling bucket shrinks it like any allocation");

  // July still in the future on 06-15: June stays live, not yet superseded.
  rm.applyRecurringTransactions(2026, 6); // July
  if (s.closeOutExpiredAllocations()) rm.invalidateCache();
  if (!(s.getTransactions()["2026-06-01"] || []).some((t) => t.recurringId === rid)) {
    throw new Error("June bucket must stay live while July is still in the future");
  }

  // Advance to 2026-07-10: July 1 becomes live and forfeits June 1.
  B_FIXED = new B_RealDate(2026, 6, 10, 12, 0, 0);
  if (s.closeOutExpiredAllocations()) rm.invalidateCache();
  if ((s.getTransactions()["2026-06-01"] || []).some((t) => t.recurringId === rid)) {
    throw new Error("June bucket should be forfeited once July 1 is live");
  }
  const julInst = (s.getTransactions()["2026-07-01"] || []).find((t) => t.recurringId === rid);
  if (!julInst || s._roundCents(julInst.amount) !== 200) {
    throw new Error("July bucket should be the fresh $200 live envelope");
  }
  const drawKept = (s.getTransactions()["2026-06-15"] || []).find((t) => t.description === "Shopping");
  if (!drawKept || drawKept.amount !== 150) {
    throw new Error("The $150 draw must remain as a real expense after forfeit");
  }
  console.log("✅ Next instance forfeits the prior bucket (remainder released, draw kept)");

  // Re-expanding the old month must NOT resurrect the forfeited bucket.
  rm.applyRecurringTransactions(2026, 5);
  if ((s.getTransactions()["2026-06-01"] || []).some((t) => t.recurringId === rid)) {
    throw new Error("Forfeited June bucket must not reappear on re-expansion");
  }
  console.log("✅ Superseded period is not re-materialized on re-expansion");
} finally {
  global.Date = B_RealDate;
}

// TEST 15: Month-end current-month view balances. On the last day of the month
// the projection starts next month (projectionStartDate = tomorrow), so the
// daily walk never visits the view month and its end-of-view-month capture
// never fires. Before the fix, viewBalances fell through to post-walk balances
// (after next month's payments — or, with surplus, to all-zero once the walk
// runs every debt to payoff), so the snowball view understated debt / falsely
// reported everything paid off. The view month's end balances must equal the
// current balances (nothing in the view month remains to project). Frozen to a
// month-end day for determinism.
console.log("TEST 15: Month-End Current-Month View Balances");
const ME_RealDate = Date;
const ME_FIXED_TODAY = new ME_RealDate(2026, 5, 30, 12, 0, 0); // 2026-06-30 (last day of June)
class ME_FrozenDate extends ME_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(ME_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return ME_FIXED_TODAY.getTime(); }
}
global.Date = ME_FrozenDate;
try {
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const calc = new CalculationService(s, rm);
  const ui = Object.create(DebtSnowballUI.prototype);
  ui.store = s;
  ui.recurringManager = rm;
  ui.calculationService = calc;
  ui.daySpecificOptions = [];

  // Income so checking is healthy; a high floor blocks any lump-sum payoff so we
  // isolate the view-balance capture (not the snowball sweep).
  s.addRecurringTransaction({
    startDate: "2026-06-01", amount: 2000, type: "income",
    description: "Salary", recurrence: "monthly",
  });
  const debtId = s.addDebt({
    name: "Card", balance: 100, minPayment: 50, dueDay: 1,
    recurrence: "monthly", interestRate: 0, dueStartDate: "2026-06-01",
  });
  ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
  // Materialize June so the day-1 minimum ($50, already due) is counted "paid".
  rm.applyRecurringTransactions(2026, 5);
  s.setDebtSnowballSettings({ dailyFloor: 100000, extraPaymentStartMonth: "", autoGenerate: false });

  const proj = ui.calculateSnowballProjection(2026, 5, true);
  const vb = proj.viewBalances[debtId];
  if (Math.abs(vb - 50) > 0.001) {
    throw new Error(
      `Month-end view balance must reflect this month's state (100 - 50 paid = 50), got ${vb}`
    );
  }
  console.log("✅ Month-end view shows current balances, not next-month/zeroed balances");
} finally {
  global.Date = ME_RealDate;
}

// TEST 16: Allocation reserves survive an Ending Balance. An Ending Balance is
// the gross bank total (reserved funds are still physically in the account), so
// every still-live allocation dated on/before an anchor is subtracted from the
// entered figure — keeping it reserved instead of being absorbed. The "gross"
// (balance + reserved) must equal the entered figure, and post-anchor reserves
// reduce later days normally.
console.log("TEST 16: Allocation Reserves Survive An Ending Balance");
const ER_RealDate = Date;
const ER_FIXED_TODAY = new ER_RealDate(2026, 5, 30, 12, 0, 0); // 2026-06-30
class ER_FrozenDate extends ER_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(ER_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return ER_FIXED_TODAY.getTime(); }
}
global.Date = ER_FrozenDate;
try {
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const calc = new CalculationService(s, rm);

  // $1000 reserved June 1, Ending Balance $5000 entered June 15, $300 reserved
  // June 20 (after the anchor).
  s.addTransaction("2026-06-01", {
    amount: 1000, type: "expense", description: "Reserve", allocated: true, settled: true,
  });
  s.addTransaction("2026-06-15", {
    amount: 5000, type: "balance", description: "Ending Balance",
  });
  s.addTransaction("2026-06-20", {
    amount: 300, type: "expense", description: "Later reserve", allocated: true, settled: true,
  });

  // Reserved-on/before sums only count buckets dated up to the date.
  if (calc.getReservedTotalOnOrBefore("2026-06-15") !== 1000) {
    throw new Error(`Reserved on/before anchor should be 1000, got ${calc.getReservedTotalOnOrBefore("2026-06-15")}`);
  }
  if (calc.getReservedTotalOnOrBefore("2026-06-20") !== 1300) {
    throw new Error(`Reserved on/before 06-20 should be 1300, got ${calc.getReservedTotalOnOrBefore("2026-06-20")}`);
  }

  // After the anchor (before the later reserve): balance = entered - pre-anchor
  // reserve = 5000 - 1000 = 4000. The June 1 reserve is NOT absorbed.
  const b16 = calc.getRunningBalanceForDate("2026-06-16");
  if (Math.abs(b16 - 4000) > 0.001) {
    throw new Error(`Balance after anchor should be 4000 (reserve survives), got ${b16}`);
  }
  // Gross (balance + reserved on/before) must equal the entered figure.
  if (Math.abs(b16 + calc.getReservedTotalOnOrBefore("2026-06-16") - 5000) > 0.001) {
    throw new Error("balance + reserved must equal the entered gross (5000)");
  }

  // The post-anchor reserve reduces later days normally: 5000 - 1000 - 300.
  const b21 = calc.getRunningBalanceForDate("2026-06-21");
  if (Math.abs(b21 - 3700) > 0.001) {
    throw new Error(`Balance after the later reserve should be 3700, got ${b21}`);
  }

  // Invariant: month-end running balance equals the monthly summary's ending.
  const monthEnd = calc.getRunningBalanceForDate("2026-06-30");
  const summaryEnd = calc.calculateMonthlySummary(2026, 5).endingBalance;
  if (Math.abs(monthEnd - summaryEnd) > 0.001) {
    throw new Error(`getRunningBalanceForDate(month-end)=${monthEnd} must equal summary ending=${summaryEnd}`);
  }
  console.log("✅ Reserves stay reserved across an Ending Balance; gross = entered; invariants hold");
} finally {
  global.Date = ER_RealDate;
}

// TEST 17: "Last day of every month" is an explicit flag, not inferred from the
// start date. Previously a monthly recurrence whose start date happened to be
// the last day of a short month (e.g. the 30th, or Feb 28) silently jumped to
// the 31st in longer months. Now: the flag drives last-day behavior; without it
// the day is clamped; and legacy recurrences that relied on the old inference
// are migrated to carry the flag on load so their dates never change.
console.log("TEST 17: Monthly Last-Day-Of-Month Is An Explicit Flag");
{
  const expandDates = (rt) => {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    s.addRecurringTransaction(rt);
    // Expand June–December 2026 (June start), covering 30- and 31-day months.
    for (let mo = 5; mo <= 11; mo++) rm.applyRecurringTransactions(2026, mo);
    const t = s.getTransactions();
    return Object.keys(t)
      .filter((d) => t[d].some((x) => x.recurringId === rt.id))
      .sort()
      .join(",");
  };

  // With the flag: every month's last calendar day.
  const withFlag = expandDates({
    id: "ld-flag", amount: 10, type: "expense", description: "x",
    recurrence: "monthly", startDate: "2026-06-30", lastDayOfMonth: true,
  });
  const expectFlag =
    "2026-06-30,2026-07-31,2026-08-31,2026-09-30,2026-10-31,2026-11-30,2026-12-31";
  if (withFlag !== expectFlag) {
    throw new Error(`lastDayOfMonth flag should land on each month's last day.\n got: ${withFlag}\n exp: ${expectFlag}`);
  }

  // Without the flag: the 30th is preserved (no silent jump to the 31st).
  const noFlag = expandDates({
    id: "ld-none", amount: 10, type: "expense", description: "x",
    recurrence: "monthly", startDate: "2026-06-30",
  });
  const expectNoFlag =
    "2026-06-30,2026-07-30,2026-08-30,2026-09-30,2026-10-30,2026-11-30,2026-12-30";
  if (noFlag !== expectNoFlag) {
    throw new Error(`Without the flag a day-30 start must stay on the 30th.\n got: ${noFlag}\n exp: ${expectNoFlag}`);
  }
  console.log("✅ Flag drives last-day behavior; without it the day is clamped, not inflated");

  // Migration: a legacy stored monthly recurrence whose start date is its
  // month's last day gains lastDayOfMonth=true on load, preserving its dates.
  localStorage.setItem(
    "recurringTransactions",
    JSON.stringify([{ id: "ld-legacy", amount: 10, type: "expense", description: "x", recurrence: "monthly", startDate: "2026-06-30" }])
  );
  const migrated = new TransactionStore();
  const legacyRt = migrated.getRecurringTransactions().find((r) => r.id === "ld-legacy");
  if (!legacyRt || legacyRt.lastDayOfMonth !== true) {
    throw new Error("Legacy last-day recurrence should be migrated to carry lastDayOfMonth=true");
  }
  // A normal mid-month recurrence must NOT be stamped.
  localStorage.setItem(
    "recurringTransactions",
    JSON.stringify([{ id: "ld-mid", amount: 10, type: "expense", description: "x", recurrence: "monthly", startDate: "2026-06-15" }])
  );
  const migratedMid = new TransactionStore();
  const midRt = migratedMid.getRecurringTransactions().find((r) => r.id === "ld-mid");
  if (!midRt || midRt.lastDayOfMonth !== undefined) {
    throw new Error("A mid-month recurrence must not be stamped with lastDayOfMonth");
  }
  localStorage.removeItem("recurringTransactions");
  console.log("✅ Legacy last-day recurrences are migrated; mid-month ones are left untouched");
}

// TEST 18: Custom "every N months" recurrences don't overflow month-end starts.
// A start date on a month's last day (e.g. Jan 31) advanced by whole months must
// clamp to each target month's last day, never spill into the next month. The
// old setMonth-based math turned Sep 31 into Oct 1 — skipping September and
// duplicating an occurrence into October.
console.log("TEST 18: Custom Monthly Interval Clamps Month-End Starts");
{
  const expandDates = (rt, months) => {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    s.addRecurringTransaction(rt);
    months.forEach(([y, mo]) => rm.applyRecurringTransactions(y, mo));
    const t = s.getTransactions();
    return Object.keys(t)
      .filter((d) => t[d].some((x) => x.recurringId === rt.id))
      .sort();
  };

  // "Every 2 months from Jan 31, 2026": Jan 31, Mar 31, May 31, Jul 31,
  // Sep 30 (clamped, NOT Oct 1), Nov 30 (clamped, NOT Dec 1).
  const rt = {
    id: "cm-2mo", amount: 10, type: "expense", description: "x",
    recurrence: "custom", startDate: "2026-01-31",
    customInterval: { unit: "months", value: 2 },
  };
  const months = [];
  for (let mo = 0; mo <= 11; mo++) months.push([2026, mo]);
  const dates = expandDates(rt, months);
  const expected = [
    "2026-01-31", "2026-03-31", "2026-05-31",
    "2026-07-31", "2026-09-30", "2026-11-30",
  ];
  if (dates.join(",") !== expected.join(",")) {
    throw new Error(`Custom every-2-months from Jan 31 should clamp, not overflow.\n got: ${dates.join(",")}\n exp: ${expected.join(",")}`);
  }
  // Guard against the old duplication bug: no month may hold two occurrences.
  const monthPrefixes = dates.map((d) => d.slice(0, 7));
  if (new Set(monthPrefixes).size !== monthPrefixes.length) {
    throw new Error(`Custom monthly interval produced two occurrences in one month: ${dates.join(",")}`);
  }
  console.log("✅ Month-end custom intervals clamp to each month's last day; no skips or duplicates");
}

// TEST 19: Future-scope recurring splits anchor on the SCHEDULED occurrence
// date, not the business-day-adjusted landing date. Splitting at the landing
// date silently rewrote the recurrence pattern (a monthly bill due the 1st,
// edited on its Fri Oct 30 landing, became "monthly on the 30th").
console.log("TEST 19: Future Split Anchors On The Scheduled Date");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);

  // Monthly bill due the 1st, adjusted to the previous business day.
  const rtId = s.addRecurringTransaction({
    startDate: "2026-08-01",
    amount: 100,
    type: "expense",
    description: "Rent",
    recurrence: "monthly",
    businessDayAdjustment: "previous",
  });

  // Nov 1 2026 is a Sunday -> lands Fri 2026-10-30 with originalDate 2026-11-01.
  rm.applyRecurringTransactions(2026, 9); // Oct
  rm.applyRecurringTransactions(2026, 10); // Nov
  const oct30 = (s.getTransactions()["2026-10-30"] || []).findIndex(
    (t) => t.recurringId === rtId && t.originalDate === "2026-11-01"
  );
  if (oct30 === -1) throw new Error("Setup: adjusted Nov-1 instance not found on 2026-10-30");

  rm.editTransaction(
    "2026-10-30",
    oct30,
    { amount: 250, type: "expense", description: "Rent (new)" },
    "future"
  );

  const oldRt = s.getRecurringTransactions().find((r) => r.id === rtId);
  const newRt = s.getRecurringTransactions().find((r) => r.id !== rtId);
  if (!newRt || newRt.startDate !== "2026-11-01") {
    throw new Error(`New series must anchor on the scheduled date 2026-11-01, got ${newRt && newRt.startDate}`);
  }
  if (oldRt.endDate !== "2026-10-29") {
    throw new Error(`Old series must end the day before the landing date, got ${oldRt.endDate}`);
  }

  // Re-expansion: exactly one instance for the Nov-1 occurrence, on the
  // landing day, with the edit; December stays on the 1st (not the 30th).
  rm.invalidateCache();
  rm.applyRecurringTransactions(2026, 9);
  rm.applyRecurringTransactions(2026, 10);
  rm.applyRecurringTransactions(2026, 11);
  const tx = s.getTransactions();
  const nov1 = [];
  Object.keys(tx).forEach((d) => tx[d].forEach((t) => {
    if (t.recurringId && (t.originalDate || d) === "2026-11-01") nov1.push({ d, t });
  }));
  if (nov1.length !== 1) {
    throw new Error(`Expected exactly one Nov-1 occurrence, got ${nov1.length} (${nov1.map((r) => r.d).join(",")})`);
  }
  if (nov1[0].d !== "2026-10-30" || nov1[0].t.amount !== 250 || nov1[0].t.recurringId !== newRt.id) {
    throw new Error("Re-expanded Nov-1 occurrence must land on 2026-10-30 with the edited amount, from the new series");
  }
  if (!(tx["2026-12-01"] || []).some((t) => t.recurringId === newRt.id)) {
    throw new Error("December occurrence must stay on the 1st");
  }
  if ((tx["2026-12-30"] || []).some((t) => t.recurringId === newRt.id)) {
    throw new Error("Phantom December occurrence on the 30th (pre-fix landing-date anchor)");
  }
  if (!(tx["2026-10-01"] || []).some((t) => t.recurringId === rtId)) {
    throw new Error("Prior Oct-1 occurrence must still expand from the old series");
  }
  console.log("✅ Future split keeps the schedule pattern for adjusted instances");
}

// TEST 20: Bulk-delete paths tombstone persisted instances. CloudSync._mergeById
// resurrects any id-bearing remote item unless its id is in _deletedItems, so
// deleteRecurringTransaction and delete-all-future must record the persisted
// modified instances they remove; a partial legacy _deletedItems object must
// also load without breaking tombstone pushes.
console.log("TEST 20: Deletion Tombstones For Bulk-Removed Instances");
{
  const tombstoneIds = (s) => s._deletedItems.transactions.map((x) => x.id);

  // (a) Deleting a series tombstones its persisted modified instances.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const rtId = s.addRecurringTransaction({
      startDate: "2026-06-01", amount: 50, type: "expense",
      description: "Gym", recurrence: "monthly",
    });
    rm.applyRecurringTransactions(2026, 5);
    const idx = s.getTransactions()["2026-06-01"].findIndex((t) => t.recurringId === rtId);
    s.setTransactionSettled("2026-06-01", idx, false); // promote to modified instance
    const instId = s.getTransactions()["2026-06-01"][idx].id;
    if (!instId) throw new Error("Setup: promoted instance must carry an id");

    s.deleteRecurringTransaction(rtId);
    if (!tombstoneIds(s).includes(instId)) {
      throw new Error("deleteRecurringTransaction must tombstone the removed modified instance");
    }
    if (!s._deletedItems.recurringTransactions.some((x) => x.id === rtId)) {
      throw new Error("Recurring id must still be tombstoned");
    }
  }

  // (b) Delete-all-future tombstones removed persisted instances.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const rtId = s.addRecurringTransaction({
      startDate: "2026-06-01", amount: 25, type: "expense",
      description: "Sub", recurrence: "monthly",
    });
    rm.applyRecurringTransactions(2026, 5);
    rm.applyRecurringTransactions(2026, 6);
    const julIdx = s.getTransactions()["2026-07-01"].findIndex((t) => t.recurringId === rtId);
    s.setTransactionSettled("2026-07-01", julIdx, false);
    const julId = s.getTransactions()["2026-07-01"][julIdx].id;

    const junIdx = s.getTransactions()["2026-06-01"].findIndex((t) => t.recurringId === rtId);
    rm.deleteTransaction("2026-06-01", junIdx, true);
    if (!tombstoneIds(s).includes(julId)) {
      throw new Error("deleteFuture must tombstone the persisted July instance");
    }
    if (s.getTransactions()["2026-07-01"]) {
      throw new Error("July instance must be removed");
    }
  }

  // (c) A partial legacy deletedItems object is normalized on load.
  {
    localStorage.clear();
    localStorage.setItem(
      "deletedItems",
      JSON.stringify({ transactions: [{ id: "x", deletedAt: Date.now() }] })
    );
    const s = new TransactionStore();
    s.trackDeletedTransaction("abc");
    s._deletedItems.debts.push({ id: "d", deletedAt: Date.now() });
    s._deletedItems.recurringTransactions.push({ id: "r", deletedAt: Date.now() });
    s._deletedItems.cashInfusions.push({ id: "c", deletedAt: Date.now() });
    if (!s._deletedItems.transactions.some((x) => x.id === "x")) {
      throw new Error("Existing tombstones must be preserved through normalization");
    }
    localStorage.clear();
  }
  console.log("✅ Bulk deletions tombstone persisted instances; partial deletedItems normalizes");
}

// TEST 21: Bank reconcile "Move series" relocates a materialized MODIFIED
// instance to the bank date. Modified instances survive re-expansion, so
// leaving one at the old date duplicated the occurrence the shifted series
// regenerates on the new day (silent double-count).
console.log("TEST 21: Shift-Series Relocates Modified Instances");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const ui = new BankReconcileUI(s, rm, () => {}, () => {});

  // Monthly bill, first occurrence 2026-07-03; bank drafts it 2026-07-02.
  const rtId = s.addRecurringTransaction({
    startDate: "2026-07-03", amount: 262.21, type: "expense",
    description: "OneMain", recurrence: "monthly",
  });
  rm.applyRecurringTransactions(2026, 6);
  const idx = s.getTransactions()["2026-07-03"].findIndex((t) => t.recurringId === rtId);
  rm.editTransaction(
    "2026-07-03", idx,
    { amount: 262.21, type: "expense", description: "OneMain (edited)" },
    "this"
  );
  const inst = s.getTransactions()["2026-07-03"].find((t) => t.recurringId === rtId);
  if (inst.modifiedInstance !== true || !inst.id) {
    throw new Error("Setup: instance must be a promoted modified instance");
  }

  ui._shiftSeries({
    bank: { date: "2026-07-02", postedDate: "2026-07-02", signed: -262.21, description: "ACH ONEMAIN" },
    app: {
      date: "2026-07-03", index: idx, id: inst.id, recurringId: rtId,
      amount: 262.21, signed: -262.21, type: "expense",
      description: "OneMain (edited)", settled: inst.settled,
    },
  });

  const rec = s.getRecurringTransactions().find((r) => r.id === rtId);
  if (rec.startDate !== "2026-07-02") {
    throw new Error(`Series startDate must shift to the bank date, got ${rec.startDate}`);
  }
  rm.invalidateCache();
  rm.applyRecurringTransactions(2026, 6);
  const julyRows = [];
  const tx = s.getTransactions();
  Object.keys(tx).forEach((d) => {
    if (d.startsWith("2026-07")) tx[d].forEach((t) => { if (t.recurringId === rtId) julyRows.push({ d, t }); });
  });
  if (julyRows.length !== 1) {
    throw new Error(`Expected exactly one July occurrence after shift, got ${julyRows.length} (${julyRows.map((r) => r.d).join(",")})`);
  }
  if (julyRows[0].d !== "2026-07-02" || julyRows[0].t.description !== "OneMain (edited)" || julyRows[0].t.modifiedInstance !== true) {
    throw new Error("Relocated instance must sit on the bank date with the user's edit preserved");
  }
  rm.applyRecurringTransactions(2026, 7);
  if (!(s.getTransactions()["2026-08-02"] || []).some((t) => t.recurringId === rtId)) {
    throw new Error("August occurrence must regenerate on the shifted day");
  }
  console.log("✅ Move series keeps one occurrence, on the bank date, edit intact");
}

// TEST 22: Skip toggles merge last-write-wins. A pure union of skip lists can
// never propagate an UNskip (the other device's stale skip resurrects it), so
// setTransactionSkipped records timestamped events and the merge applies the
// newest toggle per occurrence. Legacy datasets keep union behavior.
console.log("TEST 22: Skip Merge Applies Last-Write-Wins Events");
{
  const baseData = () => ({
    transactions: {}, recurringTransactions: [], debts: [], cashInfusions: [],
    monthlyNotes: {}, movedTransactions: {},
    debtSnowballSettings: { dailyFloor: 0, autoGenerate: false },
    lastUpdated: new Date().toISOString(),
  });
  const deleted = (skips) => ({
    transactions: [], recurringTransactions: [], debts: [], cashInfusions: [],
    ...(skips ? { skips } : {}),
  });
  const s = new TransactionStore();
  s.resetData();
  const sync = new CloudSync(s, () => {});
  const RID = "rid123";
  const DATE = "2026-07-05";

  // (a) Local unskip (newer event) beats the remote's stale skip.
  {
    const local = { ...baseData(), skippedTransactions: {}, _deletedItems: deleted([{ date: DATE, recurringId: RID, skipped: false, at: 2000 }]) };
    const remote = { ...baseData(), skippedTransactions: { [DATE]: [RID] }, _deletedItems: deleted([{ date: DATE, recurringId: RID, skipped: true, at: 1000 }]) };
    const merged = sync._mergeData(local, remote);
    if (merged.skippedTransactions[DATE]) {
      throw new Error("Unskip (newer event) must win over the stale remote skip");
    }
    const evt = merged._deletedItems.skips.find((e) => e.recurringId === RID);
    if (!evt || evt.skipped !== false || evt.at !== 2000) {
      throw new Error("Merged skip events must keep the newest toggle");
    }
  }

  // (b) A genuinely newer re-skip wins back.
  {
    const local = { ...baseData(), skippedTransactions: {}, _deletedItems: deleted([{ date: DATE, recurringId: RID, skipped: false, at: 1000 }]) };
    const remote = { ...baseData(), skippedTransactions: { [DATE]: [RID] }, _deletedItems: deleted([{ date: DATE, recurringId: RID, skipped: true, at: 3000 }]) };
    const merged = sync._mergeData(local, remote);
    if (!merged.skippedTransactions[DATE] || !merged.skippedTransactions[DATE].includes(RID)) {
      throw new Error("Newer re-skip must win over the older unskip");
    }
  }

  // (c) Legacy datasets (no events) keep pure-union behavior.
  {
    const local = { ...baseData(), skippedTransactions: { [DATE]: [RID] }, _deletedItems: deleted(null) };
    const remote = { ...baseData(), skippedTransactions: { "2026-07-09": ["other"] }, _deletedItems: deleted(null) };
    const merged = sync._mergeData(local, remote);
    if (!merged.skippedTransactions[DATE] || !merged.skippedTransactions["2026-07-09"]) {
      throw new Error("Legacy union behavior must be preserved when no events exist");
    }
  }

  // (d) The store records one latest event per occurrence.
  {
    s.setTransactionSkipped(DATE, RID, true);
    s.setTransactionSkipped(DATE, RID, false);
    const events = s._deletedItems.skips.filter((e) => e.recurringId === RID);
    if (events.length !== 1 || events[0].skipped !== false) {
      throw new Error("setTransactionSkipped must keep exactly the latest toggle per occurrence");
    }
    if (s.skippedTransactions[DATE]) {
      throw new Error("Store must be unskipped after the toggle");
    }
    // Kill the debounced save so its deferred CloudSync callback doesn't hit
    // the DOM-less mock after the suite finishes.
    s.cancelPendingSave();
  }
  console.log("✅ Unskips propagate; newer re-skips win back; legacy union preserved");
}

// TEST 23: Floor-based allocation right-sizing (suggest-only). Draws against a
// recurring allocation are stamped with the series id + period date, and that
// provenance is the ONLY durable demand record — forfeited bucket instances
// are deleted outright by closeOutExpiredAllocations. The suggestion is
// max(floor, round$5(min(median(demand) * 1.1, current * 1.5))), computed from
// FULL expense amounts (overflow past the bucket must count), needs 3+
// complete periods with activity, and never writes anything.
console.log("TEST 23: Allocation floor suggestions from stamped demand history");
const F_RealDate = Date;
let F_FIXED = new F_RealDate(2026, 2, 10, 12, 0, 0); // 2026-03-10
class F_FrozenDate extends F_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(F_FIXED.getTime()); } else { super(...args); }
  }
  static now() { return F_FIXED.getTime(); }
}
global.Date = F_FrozenDate;
try {
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const rid = s.addRecurringTransaction({
    startDate: "2026-03-01", amount: 200, type: "expense", description: "Groceries",
    recurrence: "monthly", allocated: true, settled: true,
  });

  // Live one month at a time: expand, sweep close-outs (forfeits the previous
  // period's drawn bucket), then draw against the live bucket.
  const liveMonth = (monthIdx, spendDate, amounts) => {
    F_FIXED = new F_RealDate(2026, monthIdx, 10, 12, 0, 0);
    rm.invalidateCache();
    rm.applyRecurringTransactions(2026, monthIdx);
    if (s.closeOutExpiredAllocations()) rm.invalidateCache();
    if (!amounts.length) return;
    const bucket = s.getAllocations().find((b) => b.description === "Groceries");
    if (!bucket) throw new Error(`No live Groceries bucket in month ${monthIdx + 1}`);
    amounts.forEach((amt, i) => {
      s.addTransaction(spendDate, {
        amount: amt, type: "expense", description: `Spend ${monthIdx}-${i}`,
        drawsFromAllocationId: bucket.id, settled: true,
      });
    });
  };

  liveMonth(2, "2026-03-12", [210]);      // Mar: 210 (overflows the 200 bucket)
  liveMonth(3, "2026-04-12", [150, 110]); // Apr: 260 across two draws
  liveMonth(4, "2026-05-12", [240]);      // May: 240
  liveMonth(5, "2026-06-12", []);         // Jun: zero activity
  liveMonth(6, "2026-07-14", []);         // Jul: in-progress period

  // Stamps carry the series id + the bucket's period date, and survive the
  // sweep that deleted their buckets.
  const marSpend = (s.getTransactions()["2026-03-12"] || []).find(
    (t) => t.description === "Spend 2-0"
  );
  if (!marSpend || marSpend.drawsFromRecurringId !== rid || marSpend.drawsFromPeriodDate !== "2026-03-01") {
    throw new Error("Draws must be stamped with drawsFromRecurringId + drawsFromPeriodDate");
  }
  if ((s.getTransactions()["2026-03-01"] || []).some((t) => t.recurringId === rid)) {
    throw new Error("Test setup expects the March bucket to be forfeited");
  }

  // Off by default; enabling captures the current amount as the floor.
  if (s.getAllocationFloorSuggestion(rid) !== null) {
    throw new Error("Suggestions must be off until the user opts in");
  }
  s.setAllocationAutoAdjust(rid, true);
  const def = s.recurringTransactions.find((r) => r.id === rid);
  if (def.autoAdjustFloor !== true || s._roundCents(def.floorAmount) !== 200) {
    throw new Error("Enabling must capture the current amount as the floor");
  }

  // Complete periods with activity: Mar 210, Apr 260, May 240 — June (zero
  // activity) and July (in-progress) excluded. median 240 * 1.1 = 264, cap
  // min(264, 200*1.5=300), round $5 -> 265, floored at 200 -> 265. Note Mar's
  // demand reads 210 even though the bucket only covered 200 (full amounts,
  // not drawAmount).
  const sug = s.getAllocationFloorSuggestion(rid);
  if (!sug || s._roundCents(sug.suggested) !== 265) {
    throw new Error(`Expected suggestion 265, got ${sug && sug.suggested}`);
  }
  if (sug.periods.length !== 3) {
    throw new Error("Zero-activity and in-progress periods must be excluded");
  }

  // Relax-back: with the working amount raised past demand, the suggestion
  // comes back down toward (never below) the floor.
  s.updateRecurringTransaction(rid, { amount: 500 });
  const relaxed = s.getAllocationFloorSuggestion(rid);
  if (!relaxed || s._roundCents(relaxed.suggested) !== 265 || s._roundCents(relaxed.floor) !== 200) {
    throw new Error("Suggestion must relax back toward the floor when demand subsides");
  }

  // Step cap: at current=100 the jump is clamped to 1.5x (150), and the
  // effective floor follows a deliberately lowered amount (min(200,100)=100).
  s.updateRecurringTransaction(rid, { amount: 100 });
  const capped = s.getAllocationFloorSuggestion(rid);
  if (!capped || s._roundCents(capped.suggested) !== 150 || s._roundCents(capped.floor) !== 100) {
    throw new Error(`Step cap should clamp the suggestion to 150, got ${capped && capped.suggested}`);
  }
  s.updateRecurringTransaction(rid, { amount: 200 });

  // Warm-up: dropping March leaves only 2 periods with activity -> null.
  const marArr = s.getTransactions()["2026-03-12"] || [];
  s.deleteTransaction("2026-03-12", marArr.findIndex((t) => t.description === "Spend 2-0"));
  if (s.getAllocationFloorSuggestion(rid) !== null) {
    throw new Error("Warm-up requires 3 complete periods with activity");
  }

  // Disabling clears both settings.
  s.setAllocationAutoAdjust(rid, false);
  const defAfter = s.recurringTransactions.find((r) => r.id === rid);
  if (defAfter.autoAdjustFloor !== undefined || defAfter.floorAmount !== undefined) {
    throw new Error("Disabling must clear autoAdjustFloor and floorAmount");
  }
  s.cancelPendingSave();
  console.log("✅ Floor suggestions: stamped history, median+buffer, floor, step cap, warm-up, opt-out");
} finally {
  global.Date = F_RealDate;
}

// TEST 24: cleanupOrphanedDebtMinimums dedupes the same occurrence ACROSS
// dates. A schedule change (business-day adjustment edit) relocates an
// occurrence's landing date: the stranded modifiedInstance copy at the old
// date and the re-expanded fresh copy at the new date share one occurrence
// (originalDate) but sit on different days, so the old per-date dedupe never
// saw them together and the payment double-counted forever. The non-modified
// copy must win and the stranded copy must be tombstoned for sync.
console.log("TEST 24: Cross-Date Duplicate Debt Minimums Elect One Keeper");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const ui = Object.create(DebtSnowballUI.prototype);
  ui.store = s;
  ui.recurringManager = rm;
  ui.daySpecificOptions = [];

  const rid = s.addRecurringTransaction({
    startDate: "2026-01-10", amount: 50, type: "expense",
    description: "Debt Payment: X", recurrence: "monthly",
    debtId: "debtX", debtRole: "minimum",
  });
  // Stranded adjusted copy at the old landing date.
  s.addTransaction("2026-04-09", {
    id: "dup-old", amount: 25, type: "expense", description: "Debt Payment: X",
    recurringId: rid, debtId: "debtX", debtRole: "minimum",
    originalDate: "2026-04-10", modifiedInstance: true,
  });
  // Fresh re-expanded copy of the SAME occurrence at the schedule's current
  // date (pure expansion: no id).
  s.getTransactions()["2026-04-10"] = [{
    amount: 50, type: "expense", description: "Debt Payment: X",
    recurringId: rid, debtId: "debtX", debtRole: "minimum",
  }];

  if (!ui.cleanupOrphanedDebtMinimums()) {
    throw new Error("Cleanup must report a change");
  }
  const t24txns = s.getTransactions();
  if (t24txns["2026-04-09"]) {
    throw new Error("Stranded modified copy at the old date must be removed");
  }
  if (
    !(t24txns["2026-04-10"] || []).some(
      (t) => t.recurringId === rid && Number(t.amount) === 50
    )
  ) {
    throw new Error("The fresh copy at the current date must be kept");
  }
  if (!s._deletedItems.transactions.some((x) => x.id === "dup-old")) {
    throw new Error("The removed stranded copy must be tombstoned");
  }
  s.cancelPendingSave();
  console.log("✅ One keeper per occurrence across dates; stranded copy tombstoned");
}

// TEST 25: adjustMinimumPaymentTransactions reconciles only the projection's
// window (today+1 forward). (a) A minimum already paid earlier in the current
// month is a historical fact baked into every balance — it must never be
// zeroed against the walk's future-only target. (b) Within the window, the
// target is allocated chronologically (the walk pays in date order until the
// payoff and suppresses everything after), not from the end.
console.log("TEST 25: Minimum Reconcile Respects The Projection-Start Boundary");
const T25_RealDate = Date;
const T25_FIXED_TODAY = new T25_RealDate(2026, 5, 10, 12, 0, 0); // 2026-06-10
class T25_FrozenDate extends T25_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(T25_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return T25_FIXED_TODAY.getTime(); }
}
global.Date = T25_FrozenDate;
try {
  // (a) Semi-monthly debt straddling today: day-5 minimum already paid (past),
  // payoff lands 2026-06-12, so only the future day-20 minimum is suppressed.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);
    const ui = Object.create(DebtSnowballUI.prototype);
    ui.store = s;
    ui.recurringManager = rm;
    ui.calculationService = calc;
    ui.daySpecificOptions = [];

    s.addRecurringTransaction({
      startDate: "2026-06-12", amount: 3000, type: "income",
      description: "Salary", recurrence: "monthly",
    });
    const debtId = s.addDebt({
      name: "Semi", balance: 1500, minPayment: 50,
      recurrence: "semi-monthly", semiMonthlyDays: [5, 20],
      dueStartDate: "2026-01-05", interestRate: 0,
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true });
    rm.applyRecurringTransactions(2026, 5);
    ui.ensureSnowballPaymentsForHorizon(2026, 5);

    const txns = s.getTransactions();
    const past = (txns["2026-06-05"] || []).find(
      (t) => t.debtRole === "minimum" && t.debtId === debtId
    );
    if (!past || Number(past.amount) !== 50 || past.hidden === true) {
      throw new Error(
        `Past pre-projection-start minimum must stay intact, got amount=${past && past.amount} hidden=${past && past.hidden}`
      );
    }
    const future = (txns["2026-06-20"] || []).find(
      (t) => t.debtRole === "minimum" && t.debtId === debtId
    );
    if (!future || Number(future.amount) !== 0 || future.hidden !== true) {
      throw new Error("Future minimum after the payoff must be suppressed");
    }
    if (!(txns["2026-06-12"] || []).some((t) => t.snowballGenerated === true)) {
      throw new Error("Expected the payoff on 2026-06-12");
    }
    s.cancelPendingSave();
  }
  console.log("✅ Pre-projection-start minimums are never re-amounted");

  // (b) Chronological allocation within the window: target 50 across two
  // future 50s keeps the EARLIEST and zeroes the later one.
  {
    const s2 = new TransactionStore();
    s2.resetData();
    const ui2 = Object.create(DebtSnowballUI.prototype);
    ui2.store = s2;
    ui2.daySpecificOptions = [];
    ["2026-06-15", "2026-06-25"].forEach((date) => {
      s2.addTransaction(date, {
        amount: 50, type: "expense", description: "Debt Payment: Y",
        recurringId: "ridY", debtId: "debtY", debtRole: "minimum",
      });
    });
    if (!ui2.adjustMinimumPaymentTransactions(2026, 5, { debtY: 50 })) {
      throw new Error("Adjust must report a change");
    }
    const t15 = s2.getTransactions()["2026-06-15"][0];
    const t25 = s2.getTransactions()["2026-06-25"][0];
    if (Number(t15.amount) !== 50 || t15.hidden === true) {
      throw new Error("Earliest future occurrence must keep the paid amount");
    }
    if (Number(t25.amount) !== 0 || t25.hidden !== true) {
      throw new Error("Occurrence after the payoff must be zeroed, not the earlier one");
    }
    s2.cancelPendingSave();
  }
  console.log("✅ Target allocates chronologically (earliest kept, later zeroed)");
} finally {
  global.Date = T25_RealDate;
}

// TEST 26: A snowball row created by "Generate for Current Month" with
// auto-generate OFF (snowballForced) must survive the very next render's
// horizon sweep — previously the includeExtra=false sweep silently deleted
// what the button had just created. Ordinary non-forced leftovers must still
// be swept and tombstoned.
console.log("TEST 26: Forced Snowball Rows Survive The Auto-Generate-Off Sweep");
const T26_RealDate = Date;
const T26_FIXED_TODAY = new T26_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
class T26_FrozenDate extends T26_RealDate {
  constructor(...args) {
    if (args.length === 0) { super(T26_FIXED_TODAY.getTime()); } else { super(...args); }
  }
  static now() { return T26_FIXED_TODAY.getTime(); }
}
global.Date = T26_FrozenDate;
try {
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const calc = new CalculationService(s, rm);
  const ui = Object.create(DebtSnowballUI.prototype);
  ui.store = s;
  ui.recurringManager = rm;
  ui.calculationService = calc;
  ui.daySpecificOptions = [];
  ui.onUpdate = () => {};

  s.addRecurringTransaction({
    startDate: "2026-06-01", amount: 2000, type: "income",
    description: "Salary", recurrence: "monthly",
  });
  const debtId = s.addDebt({
    name: "Card F", balance: 1500, minPayment: 0, dueDay: 28,
    recurrence: "monthly", dueStartDate: "2026-06-28", interestRate: 0,
  });
  ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
  s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
  rm.applyRecurringTransactions(2026, 5);

  ui.generateSnowballForCurrentMonth(true);
  const forced = (s.getTransactions()["2026-06-16"] || []).find(
    (t) => t.snowballGenerated === true
  );
  if (!forced || forced.snowballForced !== true) {
    throw new Error("Forced generate must create a snowballForced row on the availability day");
  }

  // A stale non-forced leftover (e.g. from an auto-generate-on era on another
  // device) appears before the next render's sweep. It is still to come, so
  // it is the sweep's to remove. One whose day has already passed is not: it
  // happened (TEST 159), and turning auto-generate off must not un-pay it.
  s.addTransaction("2026-06-20", {
    id: "stale-snow", amount: 10, type: "expense",
    description: "Snowball Payoff: Card F", debtId, debtRole: "snowball",
    debtName: "Card F", snowballMonth: "2026-06", snowballGenerated: true,
  });
  s.addTransaction("2026-06-03", {
    id: "past-snow", amount: 10, type: "expense",
    description: "Snowball Payoff: Card F", debtId, debtRole: "snowball",
    debtName: "Card F", snowballMonth: "2026-06", snowballGenerated: true,
  });

  // The next calendar render sweeps the horizon with auto-generate still off.
  ui.ensureSnowballPaymentsForHorizon(2026, 5);
  if (
    !(s.getTransactions()["2026-06-16"] || []).some(
      (t) => t.snowballGenerated === true && t.snowballForced === true
    )
  ) {
    throw new Error("Auto-off sweep must keep the force-generated row");
  }
  if ((s.getTransactions()["2026-06-20"] || []).some((t) => t.id === "stale-snow")) {
    throw new Error("Stale non-forced snowball row must still be swept");
  }
  if (!(s.getTransactions()["2026-06-03"] || []).some((t) => t.id === "past-snow")) {
    throw new Error("A payoff whose day has passed is history and must survive the sweep");
  }
  if (!s._deletedItems.transactions.some((x) => x.id === "stale-snow")) {
    throw new Error("Swept stale row must be tombstoned");
  }
  s.cancelPendingSave();
  console.log("✅ Forced rows survive the off-sweep; stale rows swept + tombstoned");
} finally {
  global.Date = T26_RealDate;
}

// TEST 27: The expansion clear pass tombstones id-bearing rows it drops. A
// persisted recurring instance whose modifiedInstance flag was cleared elsewhere
// (e.g. the snowball un-hide branch) keeps its synced id but is no longer a
// hand-edit, so re-expansion drops it. Without a tombstone, CloudSync._mergeById
// resurrects the remote copy — a sync ping-pong. Pure (id-less) expansions must
// NOT be tombstoned.
console.log("TEST 27: Expansion Clear Pass Tombstones Cleared-Flag Instances");
{
  const tombstoneIds = (s) => s._deletedItems.transactions.map((x) => x.id);

  // (a) An id-bearing, non-modified recurring row is tombstoned + dropped by a
  // full re-expansion, and stays gone through a cloud merge with the remote copy.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const rtId = s.addRecurringTransaction({
      startDate: "2026-06-01", amount: 40, type: "expense",
      description: "Min", recurrence: "monthly", debtId: "d1", debtRole: "minimum",
    });
    rm.applyRecurringTransactions(2026, 5);
    const idx = s.getTransactions()["2026-06-01"].findIndex((t) => t.recurringId === rtId);
    // Promote to a hand-edit (assigns id), then clear the flag but keep the id —
    // exactly what the snowball un-hide branch leaves behind.
    s.setTransactionSettled("2026-06-01", idx, false);
    const anomalyId = s.getTransactions()["2026-06-01"][idx].id;
    if (!anomalyId) throw new Error("Setup: promoted instance must carry an id");
    s.getTransactions()["2026-06-01"][idx].modifiedInstance = false;

    rm.invalidateCache();
    rm.applyRecurringTransactions(2026, 5); // full re-expansion clear pass

    if (!tombstoneIds(s).includes(anomalyId)) {
      throw new Error("Cleared-flag id-bearing instance must be tombstoned when dropped");
    }
    // A fresh id-less pure expansion replaces it.
    const regenerated = s.getTransactions()["2026-06-01"].filter((t) => t.recurringId === rtId);
    if (regenerated.length !== 1 || regenerated[0].id) {
      throw new Error("Dropped instance must be replaced by exactly one id-less expansion");
    }
    // The remote still holds the anomaly; the tombstone must suppress resurrection.
    const sync = new CloudSync(s, () => {});
    const local = s.exportData();
    const remote = s.exportData();
    remote.transactions["2026-06-01"] = [
      { amount: 0, type: "expense", description: "Min", recurringId: rtId,
        id: anomalyId, hidden: true, _lastModified: new Date().toISOString() },
    ];
    const merged = sync._mergeData(local, remote);
    const survived = (merged.transactions["2026-06-01"] || []).some((t) => t.id === anomalyId);
    if (survived) {
      throw new Error("Tombstoned anomaly must not survive a cloud merge");
    }
    // Kill the debounced save from setTransactionSettled so its deferred
    // CloudSync callback doesn't hit the DOM-less mock after the suite ends.
    s.cancelPendingSave();
  }

  // (b) Pure (id-less) expansions are dropped WITHOUT polluting the tombstone list.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    s.addRecurringTransaction({
      startDate: "2026-06-01", amount: 12, type: "expense",
      description: "Plain", recurrence: "monthly",
    });
    rm.applyRecurringTransactions(2026, 5);
    const before = tombstoneIds(s).length;
    rm.invalidateCache();
    rm.applyRecurringTransactions(2026, 5);
    if (tombstoneIds(s).length !== before) {
      throw new Error("Dropping id-less expansions must not create tombstones");
    }
  }
  console.log("✅ Cleared-flag instances tombstoned; id-less expansions untouched");
}

// TEST 28: resetData clears the load-integrity block so the wipe actually
// persists. A decrypt/parse failure sets _loadFailed to protect the intact
// on-disk ciphertext — but resetData is the user's recovery action ("wipe
// everything"), replacing in-memory state with a known-good empty state. If it
// leaves _loadFailed set, saveData refuses to persist and the corrupt data that
// prompted the reset silently returns on reload.
console.log("TEST 28: resetData Clears The Load-Integrity Block");
{
  const s = new TransactionStore();
  s.resetData();
  // Seed persisted state so we can prove the reset overwrites it.
  s.addTransaction("2026-06-01", { amount: 99, type: "expense", description: "Old" });
  s.flushPendingSave();
  if (!localStorageData["transactions"] || localStorageData["transactions"] === "{}") {
    throw new Error("Setup: seeded transaction should be persisted");
  }

  // Simulate a failed load (what loadData does on a decrypt/parse failure).
  s._loadFailed = true;
  // A save must be a no-op while the block is set (guards the on-disk copy).
  s.transactions = {};
  if (s.saveData(true) === false) {
    // saveData returns false when blocked; the stored copy stays untouched.
  }
  if (localStorageData["transactions"] === "{}") {
    throw new Error("Blocked save must not overwrite the intact on-disk copy");
  }

  // resetData must clear the block and persist the empty state.
  s.resetData();
  if (s._loadFailed !== false) {
    throw new Error("resetData must clear _loadFailed");
  }
  s.flushPendingSave();
  if (localStorageData["transactions"] !== "{}") {
    throw new Error("resetData must persist the empty state (corrupt data must not return)");
  }
  console.log("✅ resetData clears _loadFailed and persists the wipe");
}

// TEST 29: Bank-CSV pending classification. A pending hold is Balance $0.00 with
// the amount in the Deposit column. A real posted debit that happens to empty
// the account (Balance $0.00 WITH a Withdrawal amount) must NOT be misread as a
// pending hold — that would suppress its Settle / date-drift actions and widen
// its match window. Sign is unchanged either way.
console.log("TEST 29: Bank CSV Pending Classification Requires Deposit Column");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const ui = new BankReconcileUI(s, rm, () => {}, () => {});

  const csv =
    "Posted Date,Transaction Date,Description,Deposit,Withdrawal,Balance\n" +
    // Real posted debit that zeroes the account — Balance 0.00, amount in Withdrawal.
    "7/2/2026,7/2/2026,ACH LANDLORD RENT,,(825.00),0.00\n" +
    // Genuine pending hold — Balance 0.00, amount in Deposit column.
    "7/3/2026,7/3/2026,VISIBLE PENDING,46.61,,0.00\n" +
    // Ordinary posted debit with a running balance.
    "7/4/2026,7/4/2026,PUBLIX,,(20.00),1500.00\n";

  const parsed = ui._parseSuncoastCsv(csv);
  if (parsed.error) throw new Error("Parse error: " + parsed.error);
  const byDesc = {};
  parsed.rows.forEach((r) => { byDesc[r.description] = r; });

  const rent = byDesc["ACH LANDLORD RENT"];
  if (!rent || rent.pending !== false) {
    throw new Error("Zero-balance WITHDRAWAL must be posted, not pending");
  }
  if (Math.abs(rent.signed - -825.0) > 0.005) {
    throw new Error(`Zero-balance withdrawal sign must stay negative, got ${rent.signed}`);
  }
  const hold = byDesc["VISIBLE PENDING"];
  if (!hold || hold.pending !== true) {
    throw new Error("Zero-balance DEPOSIT-column hold must remain pending");
  }
  if (Math.abs(hold.signed - -46.61) > 0.005) {
    throw new Error(`Pending hold must be treated as an outflow, got ${hold.signed}`);
  }
  const publix = byDesc["PUBLIX"];
  if (!publix || publix.pending !== false) {
    throw new Error("Ordinary posted debit must not be pending");
  }
  console.log("✅ Pending requires Balance $0 AND Deposit column; zero-balance debits stay posted");
}

// TEST 31: The calendar's 30-day highlight walk relies on updateMonthlyBalances
// having pre-materialized the forward horizon before it runs. Guards that
// contract: updateMonthlyBalances(viewedDate) ALWAYS expands viewedMonth..+6
// (even on an empty transactions map, because viewedDate seeds earliestDate), so
// the today-anchored 30-day window is materialized and the walk agrees with
// CalculationService.calculateMinimum without needing to expand it itself.
console.log("TEST 31: updateMonthlyBalances pre-expands the forward horizon (calendar walk contract)");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const calc = new CalculationService(s, rm);

  const today = new Date();
  // A recurring expense whose first occurrence lands 10 days out — inside the
  // 30-day window. Nothing else exists, so the materialized map is empty until
  // updateMonthlyBalances expands it.
  const occ = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 10);
  s.addRecurringTransaction({
    amount: 500,
    type: 'expense',
    description: 'Future Bill',
    recurrence: 'monthly',
    startDate: Utils.formatDateString(occ),
  });

  if (Object.keys(s.getTransactions()).length !== 0) {
    throw new Error("TEST 31 setup invalid: map should be empty before expansion");
  }

  // generateCalendar always calls this with the viewed date before its walk.
  calc.updateMonthlyBalances(today);

  // The occurrence's month must now be materialized purely by that call.
  const occStr = Utils.formatDateString(occ);
  if (!s.getTransactions()[occStr]) {
    throw new Error("updateMonthlyBalances must pre-expand the 30-day window's recurring occurrence");
  }

  // Faithful replica of calendar-ui's 30-day walk WITHOUT any expansion of its
  // own — it must still match the Minimum thanks to the pre-expansion above.
  const walk = () => {
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const mb = s.getMonthlyBalances();
    let bal = (mb[todayKey] && mb[todayKey].startingBalance) || 0;
    for (let d = 1; d <= today.getDate(); d++) {
      const ds = Utils.formatDateString(new Date(today.getFullYear(), today.getMonth(), d));
      const dt = calc.calculateDailyTotals(ds);
      bal = dt.balance !== null
        ? calc.roundToCents(dt.balance - calc.getReservedTotalOnOrBefore(ds))
        : calc.roundToCents(bal + dt.income - dt.expense);
    }
    let lowest = bal;
    for (let d = 1; d <= 30; d++) {
      const cd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + d);
      const ds = Utils.formatDateString(cd);
      const dt = calc.calculateDailyTotals(ds);
      bal = dt.balance !== null
        ? calc.roundToCents(dt.balance - calc.getReservedTotalOnOrBefore(ds))
        : calc.roundToCents(bal + dt.income - dt.expense);
      if (bal < lowest) lowest = bal;
    }
    return lowest;
  };

  const minimum = calc.calculateMinimum();
  const walkMin = walk();
  if (walkMin !== minimum) {
    throw new Error(`Calendar 30-day walk must match calculateMinimum given the pre-expanded horizon (walk=${walkMin}, minimum=${minimum})`);
  }
  console.log("✅ updateMonthlyBalances pre-expands the horizon; walk matches Minimum without self-expanding");
}

// TEST 33: getDayBalanceBreakdown shares the running-balance walk with
// getRunningBalanceForDate (both are balance-walk paths — see [[balance-walk-paths]]),
// so their `.balance` figures must agree byte-for-byte on every date. Also guards
// the reserve add-back invariant: on a day carrying allocation reserves,
// balanceExcludingAllocations === balance + getReservedTotalOnOrBefore(date)
// (the "excluding allocations" figure releases exactly the live reserves), and
// allocatedRemaining is exactly that reserve; with unsettledHeld, the modal's
// rows add back up to the before-holdbacks figure.
console.log("TEST 33: getDayBalanceBreakdown Shares The Walk And Releases Reserves Correctly");
{
  const DB_RealDate = Date;
  const DB_FIXED_TODAY = new DB_RealDate(2026, 5, 30, 12, 0, 0); // 2026-06-30
  class DB_FrozenDate extends DB_RealDate {
    constructor(...args) {
      if (args.length === 0) { super(DB_FIXED_TODAY.getTime()); } else { super(...args); }
    }
    static now() { return DB_FIXED_TODAY.getTime(); }
  }
  global.Date = DB_FrozenDate;
  try {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);

    // $1000 reserved June 1, a normal $200 expense June 5, $3000 income June 10.
    s.addTransaction("2026-06-01", {
      amount: 1000, type: "expense", description: "Reserve", allocated: true, settled: true,
    });
    s.addTransaction("2026-06-05", {
      amount: 200, type: "expense", description: "Groceries", settled: true,
    });
    s.addTransaction("2026-06-10", {
      amount: 3000, type: "income", description: "Paycheck",
    });

    // The two balance-walk paths must produce identical running balances.
    for (const ds of ["2026-06-01", "2026-06-05", "2026-06-10", "2026-06-20"]) {
      const walk = calc.getRunningBalanceForDate(ds);
      const bd = calc.getDayBalanceBreakdown(ds).balance;
      if (Math.abs(walk - bd) > 0.001) {
        throw new Error(`getDayBalanceBreakdown(${ds}).balance=${bd} must equal getRunningBalanceForDate=${walk}`);
      }
    }

    // On June 10 the running balance is -1000 -200 +3000 = 1800, with $1000 still
    // reserved. "Excluding allocations" releases exactly that reserve.
    const bd10 = calc.getDayBalanceBreakdown("2026-06-10");
    if (Math.abs(bd10.balance - 1800) > 0.001) {
      throw new Error(`June 10 balance should be 1800, got ${bd10.balance}`);
    }
    const reserved10 = calc.getReservedTotalOnOrBefore("2026-06-10");
    if (Math.abs(bd10.balanceExcludingAllocations - (bd10.balance + reserved10)) > 0.001) {
      throw new Error(
        `balanceExcludingAllocations=${bd10.balanceExcludingAllocations} must equal balance+reserved=${bd10.balance + reserved10}`
      );
    }
    if (Math.abs(bd10.balanceExcludingAllocations - 2800) > 0.001) {
      throw new Error(`balanceExcludingAllocations should be 2800 (1800+1000 reserve), got ${bd10.balanceExcludingAllocations}`);
    }
    // "Allocated remaining" is the reserve itself — the same figure the
    // excluding-allocations row adds back, so the modal's rows reconcile.
    if (Math.abs(bd10.allocatedRemaining - reserved10) > 0.001 || Math.abs(bd10.allocatedRemaining - 1000) > 0.001) {
      throw new Error(`allocatedRemaining should be the 1000 reserve, got ${bd10.allocatedRemaining}`);
    }
    if (bd10.unsettledHeld !== null) {
      throw new Error(`unsettledHeld should be null with nothing unsettled, got ${bd10.unsettledHeld}`);
    }

    // An unsettled $40 on June 12: the Unsettled row holds it back, and the
    // modal's rows reconcile — before holdbacks = balance + unsettled + allocated.
    s.addTransaction("2026-06-12", {
      amount: 40, type: "expense", description: "Pending", settled: false,
    });
    calc.invalidateCache();
    const bd20 = calc.getDayBalanceBreakdown("2026-06-20");
    if (Math.abs(bd20.unsettledHeld - 40) > 0.001) {
      throw new Error(`unsettledHeld should be 40, got ${bd20.unsettledHeld}`);
    }
    const recomposed = bd20.balance + bd20.unsettledHeld + bd20.allocatedRemaining;
    if (Math.abs(bd20.balanceWithoutUnsettled - recomposed) > 0.001) {
      throw new Error(
        `balanceWithoutUnsettled=${bd20.balanceWithoutUnsettled} must equal balance+unsettled+allocated=${recomposed}`
      );
    }
    console.log("✅ getDayBalanceBreakdown matches getRunningBalanceForDate and releases reserves exactly");
  } finally {
    global.Date = DB_RealDate;
  }
}

// TEST 32: An explicit replaceRemote push (import restore) SKIPS the fetch-and-
// merge step and PATCHes local data as the authoritative copy. Session 6 removed
// the _lastKnownETag gate so every ordinary push now merges (TEST 30); that
// silently broke the import-restore path, which had relied on nulling the ETag to
// force a blind overwrite. saveToCloud(quiet, replaceRemote=true) restores the
// replace intent via a one-shot _replaceRemoteOnce latch. A merge here would
// resurrect remote items the import intentionally dropped, leaving a partial
// restore.
console.log("TEST 32: replaceRemote Push Skips Merge (Import Restore Overwrites Cloud)");
function runReplaceRemoteTest() {
  const s = new TransactionStore();
  s.resetData();
  // Imported (local) data — the restore the user just loaded.
  s.debts = [{ id: "L", name: "Imported Card", balance: 100, _lastModified: new Date().toISOString() }];

  const sync = new CloudSync(s, () => {});
  // A device that HAS synced before (stored ETag), to prove replace ignores merge
  // regardless of ETag state — not merely the null-ETag case.
  sync._lastKnownETag = '"etag-old"';
  sync.getCloudCredentialsAsync = async () => ({ token: "tok", gistId: "gid" });

  // Remote holds a debt NOT in the import (added on another device after the
  // backup, or an item deleted before exporting). A merge resurrects it; a
  // replace must drop it.
  const remoteData = {
    transactions: {}, monthlyBalances: {}, recurringTransactions: [],
    skippedTransactions: {}, movedTransactions: {},
    debts: [{ id: "R", name: "Stale Remote Card", balance: 200, _lastModified: new Date().toISOString() }],
    cashInfusions: [], monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, autoGenerate: false },
    _deletedItems: {}, lastUpdated: new Date().toISOString(),
  };

  const prevFetch = global.fetch;
  const prevDoc = global.document;
  const prevHide = Utils.hideLoading, prevShow = Utils.showLoading;
  Utils.hideLoading = () => {};
  Utils.showLoading = () => {};
  global.document = {
    addEventListener: () => {},
    querySelector: () => null,
    getElementById: () => null,
  };

  let patchBody = null;
  // Count GETs that land BEFORE the PATCH — a replace push must issue none (the
  // only legitimate GET is _refreshStoredETag, which runs AFTER the PATCH).
  let preGetCount = 0;
  const etagHeaders = { get: () => '"etag-x"' };
  global.fetch = async (url, opts) => {
    if (opts && opts.method === "PATCH") {
      patchBody = JSON.parse(opts.body);
      return { ok: true, status: 200, headers: etagHeaders };
    }
    if (!patchBody) preGetCount++;
    return {
      ok: true,
      status: 200,
      headers: etagHeaders,
      json: async () => ({
        files: { "cashflow_data.json": { content: JSON.stringify(remoteData), truncated: false } },
      }),
    };
  };

  const restore = () => {
    global.fetch = prevFetch;
    global.document = prevDoc;
    Utils.hideLoading = prevHide;
    Utils.showLoading = prevShow;
    s.cancelPendingSave();
  };

  return sync.saveToCloud(false, true).then(() => {
    restore();
    if (!patchBody) throw new Error("replaceRemote saveToCloud did not issue a PATCH");
    const savedData = JSON.parse(patchBody.files["cashflow_data.json"].content);
    const ids = (savedData.debts || []).map((d) => d.id).sort();
    if (ids.join(",") !== "L") {
      throw new Error(
        "replaceRemote push must REPLACE (local L only, no remote R), got: " + ids.join(",")
      );
    }
    if (preGetCount !== 0) {
      throw new Error(
        "replaceRemote push must skip the pre-PATCH merge GET, saw " + preGetCount + " GET(s) before PATCH"
      );
    }
    if (sync._replaceRemoteOnce !== false) {
      throw new Error("replaceRemote latch must be consumed after the push");
    }
    console.log("✅ replaceRemote push skips merge and overwrites cloud with local import");
  });
}

// TEST 58: saveToCloud's pre-merge shadow backup is a data-safety guard — if it
// can't be written, the merge must not proceed and the PATCH must not fire.
// The guard threw "Aborting to prevent data loss", but the surrounding
// `catch (parseError)` (meant only for an unreadable remote FILE) swallowed it
// and execution fell through to the PATCH, overwriting the remote copy with
// unmerged local data. The backup is a full copy of the dataset, so the trigger
// is an over-quota localStorage — precisely the situation the guard exists for.
console.log("TEST 58: A Merge That Can't Complete Aborts The Push, Not The Guard");
function runBackupAbortTest() {
  const remoteData = {
    transactions: {}, monthlyBalances: {}, recurringTransactions: [],
    skippedTransactions: {}, movedTransactions: {},
    debts: [{ id: "R", name: "Remote Card", balance: 200, _lastModified: new Date().toISOString() }],
    cashInfusions: [], monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, autoGenerate: false },
    _deletedItems: {}, lastUpdated: new Date().toISOString(),
  };

  const prevFetch = global.fetch;
  const prevDoc = global.document;
  const prevHide = Utils.hideLoading, prevShow = Utils.showLoading;
  const prevSetItem = global.localStorage.setItem;
  Utils.hideLoading = () => {};
  Utils.showLoading = () => {};
  global.document = {
    addEventListener: () => {},
    querySelector: () => null,
    getElementById: () => null,
  };

  let patchBody = null;
  const etagHeaders = { get: () => '"etag-x"' };
  global.fetch = async (url, opts) => {
    if (opts && opts.method === "PATCH") {
      patchBody = JSON.parse(opts.body);
      return { ok: true, status: 200, headers: etagHeaders };
    }
    return {
      ok: true,
      status: 200,
      headers: etagHeaders,
      json: async () => ({
        files: { "cashflow_data.json": { content: JSON.stringify(remoteData), truncated: false } },
      }),
    };
  };

  const restore = () => {
    global.fetch = prevFetch;
    global.document = prevDoc;
    Utils.hideLoading = prevHide;
    Utils.showLoading = prevShow;
    global.localStorage.setItem = prevSetItem;
  };

  const makeSync = () => {
    const s = new TransactionStore();
    s.resetData();
    s.debts = [{ id: "L", name: "Local Card", balance: 100, _lastModified: new Date().toISOString() }];
    const sync = new CloudSync(s, () => {});
    sync.getCloudCredentialsAsync = async () => ({ token: "tok", gistId: "gid" });
    return { s, sync };
  };

  // --- backup write fails (quota) -> no PATCH at all ------------------------
  const failing = makeSync();
  global.localStorage.setItem = (key, val) => {
    if (key === "_backup_before_merge") {
      throw new Error("QuotaExceededError");
    }
    return prevSetItem(key, val);
  };

  return failing.sync
    .saveToCloud(true)
    .then(() => {
      global.localStorage.setItem = prevSetItem;
      failing.s.cancelPendingSave();
      if (patchBody !== null) {
        const pushed = JSON.parse(patchBody.files["cashflow_data.json"].content);
        throw new Error(
          "push proceeded after the backup guard fired; it would have overwritten remote with " +
            JSON.stringify((pushed.debts || []).map((d) => d.id))
        );
      }

      // --- remote file exists but can't be READ -> also no PATCH -------------
      // A truncated gist is fetched via raw_url; if that fetch fails we have not
      // seen the remote data, so overwriting it would discard a peer's edits.
      // (An unparseable payload is different — there is genuinely nothing to
      // merge — and still falls through to the local push.)
      const unreadable = makeSync();
      const withMerge = global.fetch;
      global.fetch = async (url, opts) => {
        if (opts && opts.method === "PATCH") {
          patchBody = JSON.parse(opts.body);
          return { ok: true, status: 200, headers: etagHeaders };
        }
        if (String(url).includes("raw")) {
          return { ok: false, status: 500, text: async () => "" };
        }
        return {
          ok: true,
          status: 200,
          headers: etagHeaders,
          json: async () => ({
            files: {
              "cashflow_data.json": {
                content: "",
                truncated: true,
                raw_url: "https://gist.githubusercontent.com/raw/x",
              },
            },
          }),
        };
      };
      return unreadable.sync.saveToCloud(true).then(() => {
        global.fetch = withMerge;
        unreadable.s.cancelPendingSave();
        if (patchBody !== null) {
          throw new Error("push proceeded although the remote file could not be read");
        }

        // --- control: with a working backup the same setup DOES push a merge ---
        const ok = makeSync();
        return ok.sync.saveToCloud(true).then(() => {
          ok.s.cancelPendingSave();
          if (!patchBody) {
            throw new Error("control run issued no PATCH — the abort is not specific to the failure cases");
          }
          const pushed = JSON.parse(patchBody.files["cashflow_data.json"].content);
          const ids = (pushed.debts || []).map((d) => d.id).sort().join(",");
          if (ids !== "L,R") {
            throw new Error("control run should push the merged set (L,R), got: " + ids);
          }
        });
      });
    })
    .then(
      () => {
        restore();
        console.log("✅ Backup/read failure aborts the push; the cloud copy is left intact");
      },
      (err) => {
        restore();
        throw err;
      }
    );
}

// TEST 30: saveToCloud merges with an existing remote gist even when this
// device has never synced it (no stored ETag). Gating the fetch-and-merge on
// _lastKnownETag meant a fresh device pointed at a populated gist blind-
// overwrote it on its first push, destroying the other device's data. The push
// path is the documented merge-and-protect path; a null ETag just means the GET
// carries no If-None-Match and returns 200 with the remote data to merge.
//
// Terminal test: both TEST 32 and TEST 30 drive saveToCloud through the shared
// global.fetch mock, so they must run SEQUENTIALLY (never concurrent chains that
// clobber each other's mocks). TEST 32 runs first and chains into this one, which
// prints the final banner. Any new async network test must join this chain.
function runTest30Final() {
  console.log("TEST 30: First Push With No ETag Merges, Not Overwrites");
  const s = new TransactionStore();
  s.resetData();
  // Local-only debt that has never reached the cloud.
  s.debts = [{ id: "L", name: "Local Card", balance: 100, _lastModified: new Date().toISOString() }];

  const sync = new CloudSync(s, () => {});
  // Never synced this gist on this device.
  sync._lastKnownETag = null;
  // Skip real credential/crypto plumbing.
  sync.getCloudCredentialsAsync = async () => ({ token: "tok", gistId: "gid" });

  // Remote gist already holds a DIFFERENT debt from another device.
  const remoteData = {
    transactions: {}, monthlyBalances: {}, recurringTransactions: [],
    skippedTransactions: {}, movedTransactions: {},
    debts: [{ id: "R", name: "Remote Card", balance: 200, _lastModified: new Date().toISOString() }],
    cashInfusions: [], monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, autoGenerate: false },
    _deletedItems: {}, lastUpdated: new Date().toISOString(),
  };

  // Minimal DOM + fetch mocks for the network path.
  const prevFetch = global.fetch;
  const prevDoc = global.document;
  const prevHide = Utils.hideLoading, prevShow = Utils.showLoading;
  Utils.hideLoading = () => {};
  Utils.showLoading = () => {};
  global.document = {
    addEventListener: () => {},
    querySelector: () => null,
    getElementById: () => null,
  };

  let patchBody = null;
  const etagHeaders = { get: () => '"etag-x"' };
  global.fetch = async (url, opts) => {
    if (opts && opts.method === "PATCH") {
      patchBody = JSON.parse(opts.body);
      return { ok: true, status: 200, headers: etagHeaders };
    }
    // GET (ETag check + _refreshStoredETag): return the populated remote gist.
    return {
      ok: true,
      status: 200,
      headers: etagHeaders,
      json: async () => ({
        files: { "cashflow_data.json": { content: JSON.stringify(remoteData), truncated: false } },
      }),
    };
  };

  const restore = () => {
    global.fetch = prevFetch;
    global.document = prevDoc;
    Utils.hideLoading = prevHide;
    Utils.showLoading = prevShow;
    s.cancelPendingSave();
  };

  // saveToCloud is async; this is the last test, so print the final banner from
  // inside the resolution so ordering stays correct in a CommonJS script (no
  // top-level await available).
  sync.saveToCloud(true).then(() => {
    restore();
    if (!patchBody) throw new Error("saveToCloud did not issue a PATCH");
    // patchBody is the PATCH request body {description, files:{...}}; the merged
    // app data lives inside files["cashflow_data.json"].content.
    const savedData = JSON.parse(patchBody.files["cashflow_data.json"].content);
    const ids = (savedData.debts || []).map((d) => d.id).sort();
    if (ids.join(",") !== "L,R") {
      throw new Error(
        "First push with no ETag must MERGE (keep both L and R), got: " + ids.join(",")
      );
    }
    console.log("✅ First push with no stored ETag merges remote data instead of overwriting");
    console.log("ALL TESTS PASSED");
  }).catch((err) => {
    restore();
    console.error(err);
    process.exit(1);
  });
}

// TEST 34: Free-funds designation. Exactly one recurring allocation series can
// hold the `freeFunds` flag (designating another clears the first), and the
// display helper resolves the series' live bucket — the latest instance dated
// on/before today — ignoring future instances. A designated series with no
// live bucket yet yields null (calendar shows nothing, balances stay hidden).
console.log("TEST 34: Free-Funds Designation Is Exclusive And Resolves The Live Bucket");
{
  const s = new TransactionStore();
  s.resetData();

  const t33 = new Date();
  const day = (offset) =>
    Utils.formatDateString(
      new Date(t33.getFullYear(), t33.getMonth(), t33.getDate() + offset)
    );

  const groceriesId = s.addRecurringTransaction({
    startDate: day(-1), amount: 400, type: "expense", description: "Groceries",
    recurrence: "monthly", allocated: true, settled: true,
  });
  const funId = s.addRecurringTransaction({
    startDate: day(7), amount: 150, type: "expense", description: "Fun money",
    recurrence: "monthly", allocated: true, settled: true,
  });

  // Live groceries bucket (yesterday, partially drawn down to 250), plus a
  // future instance that must NOT be the one displayed.
  s.addTransaction(day(-1), {
    amount: 250, type: "expense", description: "Groceries",
    recurringId: groceriesId, allocated: true, settled: true,
  });
  s.addTransaction(day(30), {
    amount: 400, type: "expense", description: "Groceries",
    recurringId: groceriesId, allocated: true, settled: true,
  });
  // Fun money's first instance is still upcoming — no live bucket.
  s.addTransaction(day(7), {
    amount: 150, type: "expense", description: "Fun money",
    recurringId: funId, allocated: true, settled: true,
  });

  s.setFreeFundsAllocation(groceriesId);
  if (s.getFreeFundsRecurringId() !== groceriesId) {
    throw new Error("Designating groceries should set it as the free-funds series");
  }
  const bucket = s.getFreeFundsAllocation();
  if (!bucket || bucket.remaining !== 250 || bucket.date !== day(-1)) {
    throw new Error(
      "Free-funds bucket should be the live (latest on/before today) instance at 250, got: " +
        JSON.stringify(bucket)
    );
  }

  // Redesignating moves the flag — the store enforces the one-holder rule.
  s.setFreeFundsAllocation(funId);
  if (s.getFreeFundsRecurringId() !== funId) {
    throw new Error("Redesignating should hand the flag to the fun-money series");
  }
  const flagged = s.recurringTransactions.filter((rt) => rt.freeFunds === true);
  if (flagged.length !== 1 || flagged[0].id !== funId) {
    throw new Error("Exactly one series may hold the freeFunds flag");
  }
  if (s.getFreeFundsAllocation() !== null) {
    throw new Error(
      "A designated series with no live bucket yet should resolve to null"
    );
  }

  // Clearing removes the designation entirely.
  s.setFreeFundsAllocation(null);
  if (s.getFreeFundsRecurringId() !== null) {
    throw new Error("Passing null should clear the free-funds designation");
  }
  s.cancelPendingSave();
  console.log("✅ Free-funds designation is exclusive and resolves the live bucket");
}

// TEST 35: A debt cleared by a real minimum payment earlier in the CURRENT
// month keeps that payment. The alreadyPaid maintenance path used to end the
// recurrence at the previous month's end and prune all current-month minimums,
// deleting the very payment that cleared the debt — erasing real spending from
// the balance walk and oscillating (paid 100/remaining 0 ↔ paid 0/remaining
// 100, endDate flip-flopping) on every render.
console.log("TEST 35: Already-Paid Debt Keeps Its Current-Month Clearing Payment");
{
  const T35_RealDate = Date;
  const T35_FIXED_TODAY = new T35_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
  class T35_FrozenDate extends T35_RealDate {
    constructor(...args) {
      if (args.length === 0) { super(T35_FIXED_TODAY.getTime()); } else { super(...args); }
    }
    static now() { return T35_FIXED_TODAY.getTime(); }
  }
  global.Date = T35_FrozenDate;
  try {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);
    const ui = Object.create(DebtSnowballUI.prototype);
    ui.store = s;
    ui.recurringManager = rm;
    ui.calculationService = calc;
    ui.daySpecificOptions = [];

    s.addRecurringTransaction({
      startDate: "2026-06-01", amount: 2000, type: "income",
      description: "Salary", recurrence: "monthly",
    });
    // $100 debt whose $100 minimum (due the 3rd) already cleared it in full.
    const debtId = s.addDebt({
      name: "Small Card", balance: 100, minPayment: 100, dueDay: 3,
      recurrence: "monthly", interestRate: 0, dueStartDate: "2026-06-03",
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true });
    rm.applyRecurringTransactions(2026, 5); // materialize June like the calendar

    const june3Row = () =>
      (s.getTransactions()["2026-06-03"] || []).find(
        (t) => t.debtId === debtId && t.debtRole === "minimum"
      ) || null;
    const endDateOf = () => {
      const d = s.getDebts().find((x) => x.id === debtId);
      return s.getRecurringTransactions().find((r) => r.id === d.minRecurringId).endDate;
    };

    // Two renders: the first must not delete the payment; the second must not
    // oscillate the recurrence end date or the snapshot.
    for (let pass = 1; pass <= 2; pass++) {
      ui.ensureSnowballPaymentsForHorizon(2026, 5);
      const row = june3Row();
      if (!row || Number(row.amount) !== 100) {
        throw new Error(
          `Render ${pass}: the June 3 clearing payment was deleted/changed (${JSON.stringify(row)})`
        );
      }
      if (endDateOf() !== "2026-06-03") {
        throw new Error(
          `Render ${pass}: expected endDate 2026-06-03 (the clearing payment), got ${endDateOf()}`
        );
      }
      const snap = ui.getHistoricalDebtSnapshot(new Date(2026, 5, 16));
      if (snap.paidByDebtId[debtId] !== 100 || snap.remainingByDebtId[debtId] !== 0) {
        throw new Error(
          `Render ${pass}: snapshot oscillated — paid ${snap.paidByDebtId[debtId]} / remaining ${snap.remainingByDebtId[debtId]}`
        );
      }
      calc.invalidateCache();
      const balance = calc.getRunningBalanceForDate("2026-06-15");
      if (balance !== 1900) {
        throw new Error(
          `Render ${pass}: running balance should stay 1900 (2000 income − 100 real payment), got ${balance}`
        );
      }
    }
    s.cancelPendingSave();
    console.log("✅ Already-paid debt keeps its current-month clearing payment (no oscillation)");
  } finally {
    global.Date = T35_RealDate;
  }
}

// TEST 36: The add form rejects advanced-recurrence values the expansion
// engine can't honor. A custom interval < 1 makes applyCustomRecurrence skip
// the series (the freshly-added entry is swept by _clearRecurringExpansions on
// the next render and never re-expanded — it silently vanishes while the
// definition lingers invisibly), and a NaN variable percentage expands every
// occurrence amount — and the running balances — to NaN. Both were persisted
// unvalidated by TransactionUI.addTransaction.
console.log("TEST 36: Add Form Rejects Unexpandable Custom Interval / NaN Variable Percentage");
{
  // Minimal DOM stub: getElementById returns one persistent element per id so
  // test-set values survive; everything else is inert.
  const T36_elements = new Map();
  const T36_makeElement = (id) => ({
    id,
    value: "",
    checked: false,
    disabled: false,
    innerHTML: "",
    placeholder: "",
    style: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    addEventListener: () => {},
    setAttribute: () => {},
    removeAttribute: () => {},
    appendChild: () => {},
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
  });
  const T36_getEl = (id) => {
    if (!T36_elements.has(id)) T36_elements.set(id, T36_makeElement(id));
    return T36_elements.get(id);
  };
  const prevDoc = global.document;
  global.document = {
    addEventListener: () => {},
    getElementById: T36_getEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => T36_makeElement(null),
    activeElement: null,
  };
  try {
    // TransactionUI is split into a class file plus prototype companions
    // (see index.html) — load them all, class first.
    [
      "transaction-ui.js",
      "transaction-ui-forms.js",
      "transaction-ui-daydetail.js",
      "transaction-ui-edit.js",
      "transaction-ui-add.js",
    ].forEach((f) => {
      vm.runInThisContext(fs.readFileSync(path.join(jsDir, f), "utf8"));
    });
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const tui = new TransactionUI(s, rm, () => {}, null, null);

    const setForm = (fields) => {
      Object.entries(fields).forEach(([id, props]) => {
        Object.assign(T36_getEl(id), props);
      });
    };
    const baseForm = {
      transactionDate: { value: "2026-07-10" },
      transactionAmount: { value: "50" },
      transactionType: { value: "expense" },
      transactionDescription: { value: "Sub" },
      transactionPending: { checked: false },
    };

    // Case 1: custom recurrence with interval 0 must be rejected, nothing saved.
    setForm({
      ...baseForm,
      transactionRecurrence: { value: "custom" },
      customIntervalValue: { value: "0" },
      customIntervalUnit: { value: "days" },
    });
    if (tui.addTransaction() !== false) {
      throw new Error("Custom interval 0 was accepted");
    }
    if (s.getRecurringTransactions().length !== 0) {
      throw new Error("Custom interval 0 persisted a recurring definition");
    }

    // Case 2: a valid custom series still saves, expands, and keeps a finite amount.
    setForm({
      ...baseForm,
      transactionRecurrence: { value: "custom" },
      customIntervalValue: { value: "2" },
      customIntervalUnit: { value: "weeks" },
    });
    if (tui.addTransaction() !== true) {
      throw new Error("Valid custom recurrence was rejected");
    }
    const defs = s.getRecurringTransactions();
    if (defs.length !== 1 || defs[0].customInterval.value !== 2) {
      throw new Error(
        `Valid custom recurrence saved wrong definition: ${JSON.stringify(defs)}`
      );
    }
    rm.applyRecurringTransactions(2026, 6); // July 2026
    const t36July = s.getTransactions();
    const t36Instances = Object.keys(t36July)
      .filter((d) => d.startsWith("2026-07"))
      .flatMap((d) => t36July[d])
      .filter((t) => t.recurringId === defs[0].id);
    if (t36Instances.length === 0) {
      throw new Error("Valid custom series produced no July instances");
    }
    if (t36Instances.some((t) => !Number.isFinite(t.amount))) {
      throw new Error("Valid custom series expanded a non-finite amount");
    }
    s.cancelPendingSave();
    console.log("✅ Add form rejects unexpandable recurrence inputs; valid series still expands");
  } finally {
    global.document = prevDoc;
  }
}

// TEST 37: A skipped recurring allocation occurrence holds no reserve (the
// balance walk excludes skipped instances), so getAllocations must not offer
// its bucket for draws — and the free-funds figure, which resolves through
// getAllocations, must not display it as spendable money. Unskipping restores
// the bucket.
console.log("TEST 37: Skipped Recurring Allocation Bucket Is Not Offered Or Displayed");
{
  const s = new TransactionStore();
  s.resetData();

  const t37 = new Date();
  const day = (offset) =>
    Utils.formatDateString(
      new Date(t37.getFullYear(), t37.getMonth(), t37.getDate() + offset)
    );

  const seriesId = s.addRecurringTransaction({
    startDate: day(-2), amount: 200, type: "expense", description: "Groceries",
    recurrence: "weekly", allocated: true, settled: true,
  });
  // The live instance for this period, materialized at its anchor date.
  s.addTransaction(day(-2), {
    amount: 200, type: "expense", description: "Groceries",
    recurringId: seriesId, allocated: true, settled: true,
  });

  const offeredBefore = s.getAllocations().find(
    (a) => a.recurring === true && a.recurringId === seriesId
  );
  if (!offeredBefore || offeredBefore.remaining !== 200) {
    throw new Error(
      "Live allocation bucket should be offered before the skip: " +
        JSON.stringify(offeredBefore)
    );
  }

  // User skips this period's allocation — the instance stays in the map but
  // is a non-event for balances, so no reserve exists behind the bucket.
  s.setTransactionSkipped(day(-2), seriesId, true);
  if (
    s.getAllocations().some(
      (a) => a.recurring === true && a.recurringId === seriesId
    )
  ) {
    throw new Error("Skipped allocation bucket must not be offered for draws");
  }
  s.setFreeFundsAllocation(seriesId);
  if (s.getFreeFundsAllocation() !== null) {
    throw new Error(
      "Free-funds display must not show a skipped (unreserved) bucket"
    );
  }

  // Unskipping restores the bucket to both surfaces.
  s.setTransactionSkipped(day(-2), seriesId, false);
  const restored = s.getFreeFundsAllocation();
  if (!restored || restored.remaining !== 200 || restored.date !== day(-2)) {
    throw new Error(
      "Unskipping should restore the live bucket, got: " + JSON.stringify(restored)
    );
  }
  s.setFreeFundsAllocation(null);
  s.cancelPendingSave();
  console.log("✅ Skipped allocation buckets are hidden from draws and free-funds until unskipped");
}

// TEST 40: Bank-reconcile suggests a recurring series for a payee that repeats
// at a steady interval with steady amounts and no covering series — and stays
// quiet for irregular spend or payees an existing series already covers.
// Accepting a suggestion creates a definition starting at the NEXT expected
// date so past statement lines aren't double-counted.
console.log("TEST 40: Statement Recurring-Pattern Detection And Series Creation");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const br = new BankReconcileUI(s, rm, () => {}, () => {});
  const mkRow = (date, signed, description) => ({
    date, postedDate: date, signed, description, pending: false,
    matched: false, _match: null,
  });
  const rows = [
    mkRow("2026-06-05", -15.99, "Recurring Withdrawal SPOTIFY USA"),
    mkRow("2026-06-12", -15.99, "Recurring Withdrawal SPOTIFY USA"),
    mkRow("2026-06-19", -15.99, "Recurring Withdrawal SPOTIFY USA"),
    // Irregular spend at one merchant: 1-day gap, wild amounts — no schedule.
    mkRow("2026-06-03", -42.10, "POS Withdrawal HOMETOWN DELI FL"),
    mkRow("2026-06-04", -8.77, "POS Withdrawal HOMETOWN DELI FL"),
  ];

  const suggestions = br._detectRecurringCandidates(rows);
  if (suggestions.length !== 1) {
    throw new Error(`Expected exactly 1 suggestion, got: ${JSON.stringify(suggestions)}`);
  }
  const sug = suggestions[0];
  if (sug.recurrence !== "weekly" || sug.amount !== 15.99 || sug.type !== "expense") {
    throw new Error(`Wrong suggestion shape: ${JSON.stringify(sug)}`);
  }
  const todayIso = Utils.formatDateString(new Date());
  if (sug.nextDate <= todayIso) {
    throw new Error(`Suggested start date must be in the future: ${sug.nextDate}`);
  }

  // Accepting creates the series at the next expected date.
  br._createRecurringFromSuggestion(sug);
  const defs = s.getRecurringTransactions();
  if (defs.length !== 1 || defs[0].startDate !== sug.nextDate || defs[0].recurrence !== "weekly") {
    throw new Error(`Created definition is wrong: ${JSON.stringify(defs)}`);
  }
  if (sug.created !== true) {
    throw new Error("Suggestion not marked created");
  }

  // With the series in place (payee now in the recurring vocabulary), the
  // same statement no longer suggests it.
  const again = br._detectRecurringCandidates(rows);
  if (again.length !== 0) {
    throw new Error(`Covered payee was re-suggested: ${JSON.stringify(again)}`);
  }
  s.cancelPendingSave();
  console.log("✅ Steady statement patterns are suggested once and start at the next expected date");
}

// TEST 41: Undo-delete semantics. The undo toast restores a deleted one-time
// transaction under a FRESH id (via addTransaction) because the old id is
// tombstoned for sync — a merge with a remote that still carries the old copy
// must keep it dead while the restored copy survives.
console.log("TEST 41: Undo Restore Uses A Fresh Id That Survives The Merge");
{
  const s = new TransactionStore();
  s.resetData();
  const d41 = "2026-07-10";
  const oldId = s.addTransaction(d41, {
    amount: 40, type: "expense", description: "Mistake", settled: true,
  });
  const remote = JSON.parse(JSON.stringify(s.exportData())); // synced copy pre-delete

  s.deleteTransaction(d41, 0);
  if (!s._deletedItems.transactions.some((x) => x.id === oldId)) {
    throw new Error("Delete did not tombstone the transaction id");
  }

  // The undo path re-adds a cleaned clone (no id/_lastModified), as
  // TransactionUI._restoreDeletedTransaction does.
  const newId = s.addTransaction(d41, {
    amount: 40, type: "expense", description: "Mistake", settled: true,
  });
  if (newId === oldId) {
    throw new Error("Restored transaction must get a fresh id");
  }

  const sync = new CloudSync(s, () => {});
  const merged = sync._mergeData(s.exportData(), remote);
  const mergedList = merged.transactions[d41] || [];
  if (mergedList.length !== 1 || mergedList[0].id !== newId) {
    throw new Error(
      `Merge should keep only the restored copy: ${JSON.stringify(mergedList)}`
    );
  }
  s.cancelPendingSave();
  console.log("✅ Undo-restored transactions survive the merge; the old id stays dead");
}

// TEST 42: Name-assisted date-window stretch in pass 1. Settled entries
// normally match only within toleranceDays (2), but an ACH draft due before a
// holiday weekend posts 3-4 days late (due Fri 7/3 — July 4th observed — posts
// Mon 7/6). When the bank line and the app entry share a distinctive payee
// word AND the amount is exact, the window stretches to unsettledToleranceDays
// so the pair reconciles and surfaces as date drift, instead of a false
// "Missing from app" + "Settled, no bank record" double report. A name-neutral
// entry at the same 3-day gap must NOT stretch.
console.log("TEST 42: Shared Payee Name Stretches Pass-1 Date Window");
{
  // The anchor line keeps the statement's reporting window open back to 6/29
  // (a one-line statement would clamp reporting to 7/6 and hide the 7/3 entry).
  const csv =
    "Posted Date,Transaction Date,Description,Deposit,Withdrawal,Balance\n" +
    "7/6/2026,7/6/2026,Withdrawal ACH CAPITAL ONE,,($73.00),$1295.81\n" +
    "6/29/2026,6/29/2026,Withdrawal Debit Card JASON'S DELI FORT MYERS FL,,($53.25),$2073.30\n";
  const addAnchor = (s) =>
    s.addTransaction("2026-06-29", {
      amount: 53.25, type: "expense",
      description: "Jasons Deli", settled: true,
    });

  // Same payee: exact amount, 3-day gap — must match and report date drift.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const ui = new BankReconcileUI(s, rm, () => {}, () => {});
    addAnchor(s);
    s.addTransaction("2026-07-03", {
      amount: 73, type: "expense",
      description: "Debt Payment: Capital One", settled: true,
    });

    const parsed = ui._parseSuncoastCsv(csv);
    if (parsed.error) throw new Error("Parse error: " + parsed.error);
    ui._run(parsed.rows);

    const r = ui.result;
    if (r.matchedCount !== 2 || r.missingFromApp.length !== 0) {
      throw new Error(
        `Same-payee holiday drift must match: matched=${r.matchedCount}, missing=${r.missingFromApp.length}`
      );
    }
    if (r.dateDrifted.length !== 1 || r.dateDrifted[0].app.date !== "2026-07-03") {
      throw new Error(`Pair must surface as date drift: ${JSON.stringify(r.dateDrifted)}`);
    }
    if (r.appOnlyUnmatched.length !== 0) {
      throw new Error("Matched entry must not also report as unmatched");
    }
    s.cancelPendingSave();
  }

  // Name-neutral entry: same amount and gap, but no shared payee word — the
  // settled 2-day window holds and both sides report as discrepancies.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const ui = new BankReconcileUI(s, rm, () => {}, () => {});
    addAnchor(s);
    s.addTransaction("2026-07-03", {
      amount: 73, type: "expense",
      description: "Monthly subscription", settled: true,
    });

    const parsed = ui._parseSuncoastCsv(csv);
    if (parsed.error) throw new Error("Parse error: " + parsed.error);
    ui._run(parsed.rows);

    const r = ui.result;
    if (r.matchedCount !== 1 || r.missingFromApp.length !== 1) {
      throw new Error(
        `Name-neutral 3-day gap must NOT match: matched=${r.matchedCount}, missing=${r.missingFromApp.length}`
      );
    }
    if (r.appOnlyUnmatched.length !== 1) {
      throw new Error("Unmatched settled entry must still be reported");
    }
    s.cancelPendingSave();
  }
  console.log("✅ Exact amount + shared payee bridges holiday ACH drift; neutral names keep the 2-day window");
}

// TEST 43: Free-funds shortfall cushion. The bucket's reserve is already
// carved out of every projected balance, so a healthy (≥0) 30-day trough must
// never shrink the advertised free funds — the old display cap
// min(remaining, trough) double-counted the reserve. A NEGATIVE trough means
// the plan can't fully cash-back the reserve: that shortfall is held back
// from the bucket (cushion) and the displayed low, lifted by the cushion,
// bottoms out at 0 while the bucket covers it.
console.log("TEST 43: Free-Funds Cushion Absorbs The 30-Day Shortfall, Never Double-Counts");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const calc = new CalculationService(s, rm);

  const cases = [
    // [remaining, trough, expCushion, expDisplay] — expected shown low = trough + cushion
    [100, 50, 0, 100],   // healthy trough: full bucket advertised (no double-count)
    [100, -5, 5, 95],    // user's scenario: spend 55 past a 50 low → hold back 5, show 95, low reads 0
    [100, 0, 0, 100],    // exactly-zero trough: nothing to absorb
    [100, -100, 100, 0], // shortfall consumes the whole bucket
    [100, -150, 100, 0], // shortfall exceeds bucket: display floors at 0, low reads -50
    [0, -25, 0, 0],      // empty bucket cushions nothing
    [500, 200, 0, 500],  // old cap would have shown 200 here — must show 500
    [10.005, -0.004, 0, 10.01], // cent rounding on both figures
  ];
  for (const [remaining, trough, expCushion, expDisplay] of cases) {
    const { cushion, display } = calc.getFreeFundsCushion(remaining, trough);
    if (cushion !== expCushion || display !== expDisplay) {
      throw new Error(
        `getFreeFundsCushion(${remaining}, ${trough}) = {cushion:${cushion}, display:${display}}, expected {cushion:${expCushion}, display:${expDisplay}}`
      );
    }
    // Invariants: shown low (trough + cushion) never overshoots past 0, and
    // bucket + balances stay conserved (display + cushion = remaining, cents).
    const shownLow = calc.roundToCents(trough + cushion);
    if (trough < 0 && shownLow > 0) {
      throw new Error(`Cushion overshoots: trough ${trough} + cushion ${cushion} = ${shownLow} > 0`);
    }
    if (calc.roundToCents(display + cushion) !== calc.roundToCents(Math.max(0, Number(remaining) || 0))) {
      throw new Error(`Cushion + display must equal remaining: ${display} + ${cushion} != ${remaining}`);
    }
  }
  s.cancelPendingSave();
  console.log("✅ Healthy trough leaves free funds untouched; negative trough is held back so the shown low bottoms at 0");
}

// TEST 44: Snowball projection subtracts allocation reserves at Ending Balance
// anchors, matching every CalculationService walk path. Previously the
// projection reset checking to the RAW entered figure, silently un-reserving
// allocation buckets and (with a future-dated anchor) pulling payoffs earlier.
console.log("TEST 44: Snowball Projection Reserves Survive A Future Anchor");
{
  const SA_RealDate = Date;
  const SA_FIXED_TODAY = new SA_RealDate(2026, 5, 10, 12, 0, 0); // 2026-06-10
  class SA_FrozenDate extends SA_RealDate {
    constructor(...args) {
      if (args.length === 0) { super(SA_FIXED_TODAY.getTime()); } else { super(...args); }
    }
    static now() { return SA_FIXED_TODAY.getTime(); }
  }
  global.Date = SA_FrozenDate;
  try {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);
    const ui = Object.create(DebtSnowballUI.prototype);
    ui.store = s;
    ui.recurringManager = rm;
    ui.calculationService = calc;
    ui.daySpecificOptions = [];

    // $500 reserved before the projection window; a $5000 Ending Balance lands
    // mid-projection (2026-06-20 > projection start 06-11). Salary keeps the
    // account funded so the payoff eventually happens.
    s.addTransaction("2026-06-05", {
      amount: 500, type: "expense", description: "Reserve", allocated: true, settled: true,
    });
    s.addTransaction("2026-06-20", {
      amount: 5000, type: "balance", description: "Ending Balance",
    });
    s.addRecurringTransaction({
      startDate: "2026-06-01", amount: 2000, type: "income",
      description: "Salary", recurrence: "monthly",
    });
    const debtId = s.addDebt({
      name: "Card", balance: 4600, minPayment: 50, dueDay: 25,
      recurrence: "monthly", interestRate: 0, dueStartDate: "2026-06-25",
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });

    const proj = ui.calculateSnowballProjection(2026, 5, true);
    const p = proj.payoffByDebtId[debtId];
    if (!p) throw new Error("Debt should eventually be paid off in the projection");
    // With reserves surviving the anchor, checking on 06-20 is 4500 — NOT
    // enough for the $4,600 payoff (raw-anchor behavior paid off in June).
    // July's salary tops it up, so the payoff lands in July.
    if (p.year === 2026 && p.month === 5) {
      throw new Error(
        "Payoff landed in June: the projection used the raw anchor figure (reserves were absorbed)"
      );
    }
    if (!(p.year === 2026 && p.month === 6)) {
      throw new Error(`Payoff expected July 2026, got ${p.year}-${p.month + 1}-${p.day}`);
    }
    s.cancelPendingSave();
    console.log("✅ Projection keeps allocation reserves reserved across a future Ending Balance");
  } finally {
    global.Date = SA_RealDate;
  }
}

// TEST 45: Search must not surface retired recurring definitions. "Delete this
// and future occurrences" on a series' first occurrence retires it by setting
// endDate to the day before startDate — an empty window that never expands
// onto the calendar, so it must not show up as a phantom (Recurring) result
// dated at its startDate either. Ordinary ended series (endDate ≥ startDate)
// must still appear.
console.log("TEST 45: Search Excludes Retired (endDate < startDate) Recurring Definitions");
{
  const T45_elements = new Map();
  const T45_makeElement = (id) => ({
    id,
    value: "",
    checked: false,
    disabled: false,
    innerHTML: "",
    textContent: "",
    style: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    addEventListener: () => {},
    setAttribute: () => {},
    removeAttribute: () => {},
    appendChild: () => {},
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    contains: () => false,
  });
  const T45_getEl = (id) => {
    if (!T45_elements.has(id)) T45_elements.set(id, T45_makeElement(id));
    return T45_elements.get(id);
  };
  const prevDoc = global.document;
  global.document = {
    addEventListener: () => {},
    getElementById: T45_getEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => T45_makeElement(null),
    activeElement: null,
  };
  try {
    vm.runInThisContext(fs.readFileSync(path.join(jsDir, "search-ui.js"), "utf8"));
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const sui = new SearchUI(s, rm, null);

    // Retired on its first occurrence: empty window, zero occurrences ever.
    s.addRecurringTransaction({
      id: "t45-retired",
      startDate: "2026-07-10",
      endDate: "2026-07-09",
      amount: 300,
      type: "expense",
      description: "Hair - Dayra",
      recurrence: "custom",
      customInterval: { value: 4, unit: "months" },
    });
    // Live replacement series.
    s.addRecurringTransaction({
      id: "t45-live",
      startDate: "2026-07-11",
      amount: 300,
      type: "expense",
      description: "Hair - Dayra",
      recurrence: "custom",
      customInterval: { value: 3, unit: "months" },
    });
    // Normally ended series (endDate ≥ startDate) must still be searchable.
    s.addRecurringTransaction({
      id: "t45-ended",
      startDate: "2026-01-01",
      endDate: "2026-03-01",
      amount: 60,
      type: "expense",
      description: "Hair - old salon",
      recurrence: "monthly",
    });

    T45_getEl("searchInput").value = "hair";
    sui.performSearch();
    const ids = sui.searchResults.map((r) => r.transaction.id).sort();
    if (ids.includes("t45-retired")) {
      throw new Error("Retired (endDate < startDate) definition surfaced in search");
    }
    if (JSON.stringify(ids) !== JSON.stringify(["t45-ended", "t45-live"])) {
      throw new Error(`Expected live + ended defs only, got ${JSON.stringify(ids)}`);
    }
    s.cancelPendingSave();
    console.log("✅ Retired recurring definition hidden; live and normally-ended defs still found");
  } finally {
    global.document = prevDoc;
  }
}

// TEST 46: Maintenance saves must not trip the lifecycle cloud push.
// Render-time maintenance (snowball materialization, minimum-payment
// adjustments) saves with saveData(false) but stamps per-item _lastModified;
// hasPendingCloudSave() must ignore those machine stamps (it reads only
// store.lastUpdated, bumped exclusively by modified saves) or every
// backgrounding/resume PATCHes the gist with zero user edits. The full
// per-item scan (_hasLocalChangesSinceSync) must STILL see them, so
// loadFromCloud merges instead of replacing. Also pins the absorb rule: a
// maintenance saveData(false) landing while a user edit's debounced save is
// queued must inherit the modified flag, not swallow it.
console.log("TEST 46: Maintenance Saves Don't Trip The Lifecycle Push; Queued User Flags Absorbed");
{
  const s46 = new TransactionStore();
  s46.resetData();
  s46.addTransaction("2026-07-01", {
    amount: 25,
    type: "expense",
    description: "User edit",
  });
  s46.flushPendingSave();

  const cs46 = new CloudSync(s46, () => {});
  cs46.autoSyncEnabled = false; // keep scheduleCloudSave inert in this harness
  // Simulate "synced just after that edit".
  cs46._lastSyncTime = new Date(new Date(s46.lastUpdated).getTime() + 1);
  if (cs46.hasPendingCloudSave()) {
    throw new Error("Clean just-synced store reported pending cloud save");
  }

  // Machine write: stamp an item well past the sync time and save quiet —
  // exactly what the snowball/allocation maintenance does on render.
  const t46 = s46.getTransactions()["2026-07-01"][0];
  t46._lastModified = new Date(Date.now() + 120000).toISOString();
  s46.saveData(false);
  if (cs46.hasPendingCloudSave()) {
    throw new Error("Machine stamp + saveData(false) tripped the lifecycle push");
  }
  if (!cs46._hasLocalChangesSinceSync(s46.exportData())) {
    throw new Error("Merge-path scan stopped seeing machine stamps (would replace, not merge)");
  }

  // Absorb rule: queued user-grade flag must survive a quiet maintenance save.
  // Ensure the next lastUpdated stamp lands strictly after _lastSyncTime.
  while (Date.now() <= cs46._lastSyncTime.getTime()) {}
  s46.debouncedSave(true); // user edit queued, timer not yet fired
  s46.saveData(false); // maintenance save lands first
  if (new Date(s46.lastUpdated).getTime() <= cs46._lastSyncTime.getTime()) {
    throw new Error("saveData(false) swallowed the queued user-modified flag");
  }
  if (!cs46.hasPendingCloudSave()) {
    throw new Error("Absorbed user edit not reported as pending cloud save");
  }
  s46.cancelPendingSave();
  console.log("✅ Quiet maintenance saves stay local; queued user flags absorbed and pushed");
}

// TEST 47: The tombstone record must carry every synced collection on ALL four
// construction paths (constructor, loadData, importData, resetData). loadData
// hand-maintained its own key list and omitted one collection, so after any
// reload — and saveData writes the `deletedItems` key on every save, so the
// stored blob is always there — that collection's unguarded tombstone push
// threw. The UI swallowed it as an unhandled rejection: the Delete button did
// nothing, and the untombstoned entry would resurrect on the next merge. The
// test that covered the collection missed it by calling resetData() (which
// rebuilt the key) before deleting, so the load path was never exercised.
console.log("TEST 47: Tombstone Shape Survives Every Construction Path");
{
  // Spelled out here rather than read off the store, so this test pins the
  // invariant independently of the implementation that satisfies it. Adding a
  // synced collection should mean updating this list too.
  const EXPECTED_TOMBSTONE_KEYS = [
    "transactions", "recurringTransactions", "debts",
    "cashInfusions", "skips",
  ];
  const assertShape = (store, path) => {
    EXPECTED_TOMBSTONE_KEYS.forEach((key) => {
      if (!Array.isArray(store._deletedItems[key])) {
        throw new Error(`${path} dropped the "${key}" tombstone collection`);
      }
    });
  };

  const s = new TransactionStore();
  s.resetData();
  const infusionId = s.addCashInfusion({
    name: "Tax Refund", amount: 1200, date: "2027-03-01",
  });
  s.flushPendingSave(); // writes the "deletedItems" blob to storage

  // Simulate the pre-fix on-disk shape every existing install carries: a
  // tombstone blob with one collection's key absent.
  const onDisk = JSON.parse(localStorage.getItem("deletedItems"));
  delete onDisk.cashInfusions;
  localStorage.setItem("deletedItems", JSON.stringify(onDisk));

  // Reload — the state every real session actually starts in.
  const reloaded = new TransactionStore();
  assertShape(reloaded, "loadData");

  // The delete must actually take effect and leave a tombstone behind.
  if (!reloaded.deleteCashInfusion(infusionId)) {
    throw new Error("deleteCashInfusion failed on a store built by loadData");
  }
  if (reloaded.getCashInfusions().length !== 0) {
    throw new Error("Cash infusion survived its own delete");
  }
  if (!reloaded._deletedItems.cashInfusions.some((d) => d.id === infusionId)) {
    throw new Error("Delete recorded no tombstone — a merge would resurrect it");
  }

  // importData must normalize a partial blob the same way.
  const partialExport = s.exportData();
  partialExport._deletedItems = { transactions: [] }; // missing everything else
  const imported = new TransactionStore();
  imported.resetData();
  if (!imported.importData(JSON.parse(JSON.stringify(partialExport)))) {
    throw new Error("importData rejected an export with a partial tombstone blob");
  }
  assertShape(imported, "importData");

  // resetData and a bare constructor agree with the canonical key set too.
  const fresh = new TransactionStore();
  fresh.resetData();
  assertShape(fresh, "resetData");

  reloaded.cancelPendingSave();
  imported.cancelPendingSave();
  fresh.cancelPendingSave();
  s.cancelPendingSave();
  console.log("✅ Every construction path yields a complete tombstone record; delete sticks after reload");
}

// TEST 49: the non-finite class again, at the two places dd93807 did not reach.
//
// dd93807 tightened the amount guards it could find, on the stated assumption
// that "the browser blocks this on number inputs". Two holes were left:
//
//   - js/debt-snowball.js kept `isNaN` on balance / minPayment / interestRate /
//     dailyFloor. A number input's sanitization keeps "1e999" (it is a valid
//     floating-point number per the HTML grammar), so parseFloat returns
//     Infinity and the debt is stored with an infinite balance.
//   - The domain normalizers used `Number(x) || 0`, which passes ±Infinity
//     through. That is the choke point for *imports and cloud merges*, and
//     1e999 is valid JSON — so this never needed a form at all.
//
// Either way the value dies the same quiet death: JSON.stringify writes
// Infinity as null, so the next load reads 0. A debt balance reads as PAID
// OFF. Guards are Number.isFinite
// now, and the normalizers coerce through _finiteNumber.
console.log("TEST 49: Debt/Goal Money Guards Reject Non-Finite Input");
{
  const NON_FINITE = ["1e999", "-1e999", "Infinity", "-Infinity"];

  // --- the form path: saveDebt must refuse to store a non-finite balance ---
  NON_FINITE.forEach((raw) => {
    const s = new TransactionStore();
    s.resetData();
    const ui = Object.create(DebtSnowballUI.prototype);
    ui.store = s;
    ui.recurringManager = new RecurringTransactionManager(s);
    ui.editingDebtId = null;
    ui.convertingFromRecurringId = null;
    ui.debtNameInput = { value: "Card" };
    ui.debtBalanceInput = { value: raw };
    ui.debtMinPaymentInput = { value: "50" };
    ui.debtRecurrenceInput = { value: "monthly" };
    ui.debtStartDateInput = { value: "2026-09-01" };
    ui.debtDueDayInput = { value: "1" };
    ui.debtDueDayPatternInput = { value: "" };
    ui.debtInterestInput = { value: "0" };
    ui.hideDebtForm = () => {};
    ui.refresh = () => {};
    ui.onUpdate = () => {};
    ui.saveDebt();

    if (s.getDebts().length !== 0) {
      throw new Error(`saveDebt stored a non-finite balance ${JSON.stringify(raw)}`);
    }
    s.cancelPendingSave();
  });

  // A real balance still saves, so the guard did not just refuse everything.
  {
    const s = new TransactionStore();
    s.resetData();
    const ui = Object.create(DebtSnowballUI.prototype);
    ui.store = s;
    ui.recurringManager = new RecurringTransactionManager(s);
    ui.editingDebtId = null;
    ui.convertingFromRecurringId = null;
    ui.debtNameInput = { value: "Card" };
    ui.debtBalanceInput = { value: "1250.50" };
    ui.debtMinPaymentInput = { value: "50" };
    ui.debtRecurrenceInput = { value: "monthly" };
    ui.debtStartDateInput = { value: "2026-09-01" };
    ui.debtDueDayInput = { value: "1" };
    ui.debtDueDayPatternInput = { value: "" };
    ui.debtInterestInput = { value: "19.99" };
    ui.hideDebtForm = () => {};
    ui.refresh = () => {};
    ui.onUpdate = () => {};
    ui.saveDebt();

    const debts = s.getDebts();
    if (debts.length !== 1 || debts[0].balance !== 1250.5) {
      throw new Error("saveDebt rejected or mangled an ordinary balance");
    }
    if (debts[0].interestRate !== 19.99) {
      throw new Error("saveDebt mangled an ordinary interest rate");
    }
    s.cancelPendingSave();
  }

  // --- the import/merge path: normalization is the choke point -------------
  // No form involved: this is what JSON.parse hands the store.
  [Infinity, -Infinity, NaN].forEach((bad) => {
    const s = new TransactionStore();
    s.resetData();

    const debt = s._normalizeDebt({ name: "Imported", balance: bad, minPayment: bad, interestRate: bad, dueDay: bad });
    if (!Number.isFinite(debt.balance) || !Number.isFinite(debt.minPayment) ||
        !Number.isFinite(debt.interestRate) || !Number.isFinite(debt.dueDay)) {
      throw new Error(`_normalizeDebt passed ${bad} through`);
    }

    s.setDebtSnowballSettings({ dailyFloor: bad, autoGenerate: false });
    if (!Number.isFinite(s.getDebtSnowballSettings().dailyFloor)) {
      throw new Error(`setDebtSnowballSettings passed a ${bad} dailyFloor through`);
    }
    s.cancelPendingSave();
  });

  // The failure mode itself: a stored value must survive the JSON round-trip
  // that localStorage/gist sync performs. Infinity would come back as null.
  {
    const s = new TransactionStore();
    s.resetData();
    s.addDebt({ name: "Card", balance: 1e999, minPayment: 50, dueDay: 1, recurrence: "monthly" });
    const roundTripped = JSON.parse(JSON.stringify(s.getDebts()));
    const reloaded = new TransactionStore();
    reloaded.resetData();
    const restored = reloaded._normalizeDebt(roundTripped[0]);
    if (!Number.isFinite(restored.balance)) {
      throw new Error("a debt balance survived the round-trip non-finite");
    }
    if (roundTripped[0].balance === null) {
      throw new Error("Infinity reached storage and serialized to null — the guard did not hold");
    }
    s.cancelPendingSave();
    reloaded.cancelPendingSave();
  }

  console.log("✅ Debt/goal money rejects non-finite input at the form and on import");
}

// TEST 50: the non-finite class, third pass — the collection TEST 49 missed.
//
// TEST 49's own comment names "the domain normalizers" as the choke point for
// imports and cloud merges, but only debts (and the since-removed savings
// goals) were converted.
// Cash infusions and debtSnowballSettings.dailyFloor kept `Number(x) || 0` at
// four hand-written sites (loadData ×2, importData ×2), and cash infusions had
// no normalizer at all — addCashInfusion/updateCashInfusion stored whatever the
// caller passed, the same asymmetry TEST 49 closed for addDebt/updateDebt.
//
// It matters because importData is what loadFromCloud feeds every merged gist
// through, and "1e999" is valid JSON. An infinite infusion clears every debt in
// the snowball projection (each debt is paid min(balance, Infinity)), so the
// plan reports everything paid off; then JSON.stringify writes it as null and
// the next load reads 0, so the plan changes again with no user action. An
// infinite dailyFloor is the mirror image — no surplus ever clears the floor,
// so no debt is ever paid off.
console.log("TEST 50: Cash-Infusion / Daily-Floor Money Rejects Non-Finite Input");
{
  const BAD = [Infinity, -Infinity, NaN];

  // --- the normalizer itself ------------------------------------------------
  BAD.forEach((bad) => {
    const s = new TransactionStore();
    s.resetData();
    const inf = s._normalizeCashInfusion({ name: "Bonus", amount: bad, date: "2026-09-01" });
    if (!Number.isFinite(inf.amount)) {
      throw new Error(`_normalizeCashInfusion passed ${bad} through`);
    }
    s.cancelPendingSave();
  });

  // --- add/update normalize on the way in, like addDebt --------------------
  {
    const s = new TransactionStore();
    s.resetData();
    const id = s.addCashInfusion({ name: "Bonus", amount: 1e999, date: "2026-09-01" });
    if (!Number.isFinite(s.getCashInfusions()[0].amount)) {
      throw new Error("addCashInfusion stored a non-finite amount");
    }
    s.updateCashInfusion(id, { amount: -1e999 });
    if (!Number.isFinite(s.getCashInfusions()[0].amount)) {
      throw new Error("updateCashInfusion stored a non-finite amount");
    }
    if (s.getCashInfusions()[0].id !== id) {
      throw new Error("updateCashInfusion changed the infusion's id");
    }
    s.cancelPendingSave();
  }

  // --- the import path: what JSON.parse hands the store on a cloud merge ----
  {
    const s = new TransactionStore();
    s.resetData();
    // 1e999 written as JSON *text*, i.e. exactly what a gist body can contain.
    const imported = JSON.parse(
      '{"transactions":{},"monthlyBalances":{},"recurringTransactions":[],' +
      '"cashInfusions":[{"id":"c1","name":"Bonus","amount":1e999,"date":"2026-09-01"}],' +
      '"debtSnowballSettings":{"dailyFloor":1e999,"autoGenerate":false}}'
    );
    if (Number.isFinite(imported.cashInfusions[0].amount)) {
      throw new Error("test setup is wrong: 1e999 did not parse to Infinity");
    }
    s.importData(imported);
    if (!Number.isFinite(s.getCashInfusions()[0].amount)) {
      throw new Error("importData passed a non-finite cash infusion amount through");
    }
    if (!Number.isFinite(s.getDebtSnowballSettings().dailyFloor)) {
      throw new Error("importData passed a non-finite dailyFloor through");
    }
    s.cancelPendingSave();
  }

  // --- the localStorage load path, for both collections ---------------------
  {
    const s = new TransactionStore();
    s.resetData();
    s.cancelPendingSave();
    // Hand-written stored blobs: saveData would have serialized Infinity to
    // null, so this is the shape a foreign/legacy writer leaves behind.
    localStorage.setItem(
      "cashInfusions",
      '[{"id":"c1","name":"Bonus","amount":1e999,"date":"2026-09-01"}]'
    );
    localStorage.setItem(
      "debtSnowballSettings",
      '{"dailyFloor":1e999,"autoGenerate":false}'
    );
    const reloaded = new TransactionStore();
    reloaded.loadData();
    if (!Number.isFinite(reloaded.getCashInfusions()[0].amount)) {
      throw new Error("loadData passed a non-finite cash infusion amount through");
    }
    if (!Number.isFinite(reloaded.getDebtSnowballSettings().dailyFloor)) {
      throw new Error("loadData passed a non-finite dailyFloor through");
    }
    reloaded.cancelPendingSave();
    localStorage.removeItem("cashInfusions");
    localStorage.removeItem("debtSnowballSettings");
  }

  // --- ordinary money still round-trips untouched ---------------------------
  {
    const s = new TransactionStore();
    s.resetData();
    const id = s.addCashInfusion({
      name: "Tax refund", amount: 1250.5, date: "2026-09-01", targetDebtId: "d1",
    });
    s.setDebtSnowballSettings({ dailyFloor: 75.25, autoGenerate: false });
    s.saveData(true);

    const reloaded = new TransactionStore();
    reloaded.loadData();
    const inf = reloaded.getCashInfusions().find((i) => i.id === id);
    if (!inf || inf.amount !== 1250.5 || inf.name !== "Tax refund" ||
        inf.date !== "2026-09-01" || inf.targetDebtId !== "d1") {
      throw new Error(`a real cash infusion was mangled: ${JSON.stringify(inf)}`);
    }
    if (reloaded.getDebtSnowballSettings().dailyFloor !== 75.25) {
      throw new Error("a real dailyFloor was mangled by the reload");
    }
    s.cancelPendingSave();
    reloaded.cancelPendingSave();
  }

  console.log("✅ Cash infusions and the daily floor reject non-finite input on add, import, and load");
}

// TEST 53: the non-finite class, fourth pass — the walk's own inputs.
//
// TESTs 48/49/50 worked outward from the forms: transaction amounts, debt and
// goal money, cash infusions and the daily floor. Every one of those guards
// sits on a path where a human typed the number. The three inputs the balance
// walk actually steps through — the transactions map, the recurring
// definitions, and the monthly anchors — are assigned straight from
// JSON.parse by both loadData and importData and were never guarded at all,
// so no form guard could reach them.
//
// "1e999" is valid JSON and parses to Infinity, so restoring an export (or a
// gist body) is enough. What the user sees: the 30-day Minimum reads
// -Infinity and every balance from that day on is meaningless; then the next
// save writes the amount back as null, because that is how JSON.stringify
// renders Infinity, so the reload after that shows a *third* set of numbers
// with no action taken in between.
//
// The repair only rewrites non-finite values, so an ordinary dataset passes
// through byte-identical — asserted below, because a normalizer that re-rounds
// live money would be a worse bug than the one it fixes.
console.log("TEST 53: Walk Inputs Reject Non-Finite Money On Import And Load");
{
  const badJson =
    '{"transactions":{"2026-09-10":[' +
    '{"id":"t1","amount":1e999,"type":"expense","description":"Rent","settled":true},' +
    '{"id":"t2","amount":-1e999,"type":"income","description":"Refund"}]},' +
    '"monthlyBalances":{"2026-9":{"startingBalance":1e999,"endingBalance":-1e999}},' +
    '"recurringTransactions":[{"id":"r1","amount":1e999,"type":"expense",' +
    '"description":"Gym","recurrence":"monthly","startDate":"2026-09-01"}]}';

  const assertAllFinite = (s, where) => {
    Object.keys(s.getTransactions()).forEach((date) => {
      s.getTransactions()[date].forEach((t) => {
        if (!Number.isFinite(t.amount)) {
          throw new Error(`${where}: transaction amount is ${t.amount}`);
        }
      });
    });
    s.getRecurringTransactions().forEach((rt) => {
      if (!Number.isFinite(rt.amount)) {
        throw new Error(`${where}: recurring amount is ${rt.amount}`);
      }
    });
    const balances = s.getMonthlyBalances();
    Object.keys(balances).forEach((key) => {
      if (
        !Number.isFinite(balances[key].startingBalance) ||
        !Number.isFinite(balances[key].endingBalance)
      ) {
        throw new Error(`${where}: monthly anchor is non-finite`);
      }
    });
  };

  // --- the import path: restoring a backup ---------------------------------
  {
    const s = new TransactionStore();
    s.resetData();
    const imported = JSON.parse(badJson);
    if (Number.isFinite(imported.transactions["2026-09-10"][0].amount)) {
      throw new Error("test setup is wrong: 1e999 did not parse to Infinity");
    }
    s.importData(imported);
    assertAllFinite(s, "importData");

    // ...and the walk that reads them stays finite.
    const calc = new CalculationService(s, new RecurringTransactionManager(s));
    const walked = calc.walkDays("2026-09-01", "2026-09-30", { seedBalance: 0 });
    if (!Number.isFinite(walked.balance)) {
      throw new Error(`walk produced a non-finite balance: ${walked.balance}`);
    }
    s.cancelPendingSave();
  }

  // --- the localStorage load path ------------------------------------------
  {
    const s = new TransactionStore();
    s.resetData();
    s.cancelPendingSave();
    const bad = JSON.parse(badJson);
    localStorage.setItem("transactions", JSON.stringify(bad.transactions));
    localStorage.setItem("monthlyBalances", JSON.stringify(bad.monthlyBalances));
    localStorage.setItem(
      "recurringTransactions",
      JSON.stringify(bad.recurringTransactions)
    );
    // JSON.stringify renders Infinity as null — exactly the residue a dataset
    // corrupted before this guard existed leaves in storage.
    const reloaded = new TransactionStore();
    reloaded.loadData();
    assertAllFinite(reloaded, "loadData");
    reloaded.cancelPendingSave();
  }

  // --- finite money must survive untouched ---------------------------------
  {
    const s = new TransactionStore();
    s.resetData();
    s.addTransaction("2026-09-10", {
      amount: 10.005, type: "expense", description: "Odd cents", settled: true,
    });
    s.addTransaction("2026-09-11", {
      amount: 1234.56, type: "income", description: "Paycheck",
    });
    const before = JSON.stringify(s.getTransactions());
    const repaired = s._repairWalkAmounts();
    if (repaired !== 0) {
      throw new Error(`clean data reported ${repaired} repair(s)`);
    }
    if (JSON.stringify(s.getTransactions()) !== before) {
      throw new Error("repair altered finite amounts");
    }
    s.cancelPendingSave();
  }
  console.log("✅ Non-finite walk inputs repaired on import and load; finite money untouched");
}

// A holiday's OBSERVED date can land in the previous calendar year: when Jan 1
// falls on a Saturday the federal observance moves to Dec 31. getUSBankingHolidays
// files that date under the JANUARY year, so isUSBankingHoliday — which only ever
// consulted the date's own year — never matched it, and a business-day-adjusted
// payment was scheduled onto a day the banks are closed.
console.log("TEST 54: Observed New Year's Day Lands In The Previous Year");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);

  // Jan 1 2028 is a Saturday -> observed Friday Dec 31 2027.
  if (new Date(2028, 0, 1).getDay() !== 6) {
    throw new Error("test premise is wrong: Jan 1 2028 is not a Saturday");
  }
  const dec31 = new Date(2027, 11, 31, 12, 0, 0);
  if (!rm.isUSBankingHoliday(dec31)) {
    throw new Error("Dec 31 2027 not recognized as the observed New Year holiday");
  }
  if (rm.isBusinessDay(dec31)) {
    throw new Error("Dec 31 2027 counted as a business day");
  }

  // Same-year observances must be unaffected, and an ordinary December weekday
  // must not become a holiday just because December now checks two years.
  if (!rm.isUSBankingHoliday(new Date(2026, 6, 3, 12, 0, 0))) {
    throw new Error("July 4 2026 (Sat) observed Fri Jul 3 was lost");
  }
  if (rm.isUSBankingHoliday(new Date(2027, 11, 30, 12, 0, 0))) {
    throw new Error("Dec 30 2027 wrongly reported as a holiday");
  }
  if (rm.isUSBankingHoliday(new Date(2026, 11, 31, 12, 0, 0))) {
    throw new Error("Dec 31 2026 wrongly reported as a holiday");
  }

  // ...and the expansion actually moves the payment off it.
  s.addRecurringTransaction({
    id: "nye-bill",
    amount: 40,
    type: "expense",
    description: "Month-end bill",
    recurrence: "monthly",
    startDate: "2027-12-31",
    lastDayOfMonth: true,
    businessDayAdjustment: "previous",
  });
  rm.applyRecurringTransactions(2027, 11);
  const placed = Object.keys(s.getTransactions()).filter((d) =>
    (s.getTransactions()[d] || []).some((t) => t.recurringId === "nye-bill")
  );
  if (placed.length !== 1 || placed[0] !== "2027-12-30") {
    throw new Error(
      `expected the bill on 2027-12-30, got ${JSON.stringify(placed)}`
    );
  }
  s.cancelPendingSave();
  console.log("✅ Cross-year observed holiday recognized; payment adjusts off it");
}

// _pruneDeletedItems runs inside saveData's try, immediately before
// triggerSaveCallbacks. A malformed tombstone entry (typeof null === "object",
// so it passed the object check and then threw on .deletedAt) took the callbacks
// down with it — and those callbacks are what schedule the cloud push. The save
// "succeeded" from the user's point of view while sync silently stopped for the
// rest of the session. Only external data can carry such an entry, so the fix is
// at the shared normalize choke point plus a defensive read in the prune.
console.log("TEST 55: Malformed Tombstones Can't Silence The Save Callbacks");
{
  const s = new TransactionStore();
  s.resetData();
  s.cancelPendingSave();

  let callbackFired = false;
  s.registerSaveCallback(() => { callbackFired = true; });
  // Straight into the array, the way a legacy in-memory writer could.
  s._deletedItems.transactions.push(null);
  s._deletedItems.transactions.push({ id: "keep-me", deletedAt: Date.now() });
  s.saveData(true);
  if (!callbackFired) {
    throw new Error("save callbacks did not fire — cloud sync would stop being scheduled");
  }
  if (localStorage.getItem("deletedItems") === null) {
    throw new Error("deletedItems was never written");
  }
  const written = JSON.parse(localStorage.getItem("deletedItems"));
  if (!written.transactions.some((d) => d && d.id === "keep-me")) {
    throw new Error("a good tombstone was lost alongside the malformed one");
  }

  // The load and import paths drop unusable entries outright, so nothing
  // downstream (prune, merge) ever sees them again.
  const junk = {
    transactions: [null, 42, [], { deletedAt: 1 }, "legacy-id", { id: "ok", deletedAt: Date.now() }],
    cashInfusions: "not-an-array",
    skips: [null, { date: "2026-09-01", recurringId: "r1", skipped: true, at: Date.now() }],
  };
  const normalized = s._normalizeDeletedItems(junk);
  if (normalized.transactions.length !== 2) {
    throw new Error(
      `expected the legacy string + the valid record to survive, got ${JSON.stringify(normalized.transactions)}`
    );
  }
  if (!Array.isArray(normalized.cashInfusions) || normalized.cashInfusions.length !== 0) {
    throw new Error("a non-array collection was not reset to an empty array");
  }
  if (normalized.skips.length !== 1) {
    throw new Error(`expected one usable skip event, got ${normalized.skips.length}`);
  }
  s._TOMBSTONE_KEYS.forEach((key) => {
    if (!Array.isArray(normalized[key])) {
      throw new Error(`tombstone key ${key} is not an array`);
    }
  });

  // The cloud merge reads remote tombstones straight from gist JSON, so it has
  // to tolerate the same junk rather than throwing mid-merge.
  const sync = new CloudSync(s, () => {});
  const merged = sync._mergeData(
    { transactions: {}, _deletedItems: { transactions: [null, { id: "a", deletedAt: 1 }] } },
    { transactions: {}, _deletedItems: { transactions: "nope", debts: [null] } }
  );
  if (merged._deletedItems.transactions.length !== 1) {
    throw new Error("merge did not drop the malformed remote tombstones cleanly");
  }
  s.cancelPendingSave();
  console.log("✅ Malformed tombstones are dropped; saves still notify cloud sync");
}

// The add form's amount field is type="text" with a numeric inputmode, and its
// input handler re-reads the raw digits as cents. It stripped every non-digit,
// so a leading minus vanished: an overdrawn Ending Balance typed as -42.10 was
// stored as +42.10 and the reconciliation anchor was wrong by twice the
// overdraft, with nothing on screen to say so.
console.log("TEST 56: Cents Formatter Keeps A Negative Ending Balance Negative");
{
  const format = (raw) => {
    const el = { value: raw };
    TransactionUI.prototype.formatAmountAsCents(el);
    return el.value;
  };
  const cases = [
    ["4210", "42.10"],
    ["-4210", "-42.10"],
    ["-$1,234.56", "-1234.56"],
    ["-", "-"],          // sign typed before any digit
    ["-0", "0.00"],      // never render or store -0.00
    ["", ""],
    ["0", "0.00"],
  ];
  cases.forEach(([raw, expected]) => {
    const got = format(raw);
    if (got !== expected) {
      throw new Error(`formatAmountAsCents("${raw}") = "${got}", expected "${expected}"`);
    }
  });
  // The formatted value must stay parseable, and a lone sign must not slip
  // through addTransaction's finite-amount guard as a number.
  if (Number.parseFloat(format("-4210")) !== -42.1) {
    throw new Error("negative amount does not parse back to a negative number");
  }
  if (Number.isFinite(Number.parseFloat(format("-")))) {
    throw new Error("a lone minus parsed as a finite amount");
  }
  console.log("✅ Negative amounts survive the cents formatter; -0 never appears");
}

// calculateInfusionAllocations picked its projection window off the first
// infusion after sorting by date. An undated infusion ("" from an import or a
// cloud merge, per _normalizeCashInfusion) sorts first, so the window read as
// null and the method bailed with {} — silently dropping the "Applied: …"
// breakdown for every OTHER infusion. The projection walk already skips undated
// infusions; this path now agrees with it.
console.log("TEST 57: An Undated Infusion Doesn't Erase The Allocation Breakdown");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const ui = Object.create(DebtSnowballUI.prototype);
  ui.store = s;
  ui.recurringManager = rm;
  ui.daySpecificOptions = [];

  const debtId = s.addDebt({
    name: "Card A",
    balance: 500,
    minPayment: 25,
    dueDay: 1,
    recurrence: "monthly",
    dueStartDate: "2026-09-01",
  });
  const goodId = s.addCashInfusion({ name: "Bonus", amount: 300, date: "2026-09-15" });
  const allocationsBefore = ui.calculateInfusionAllocations();
  const appliedBefore = allocationsBefore[goodId] || {};
  if (!(Number(appliedBefore[debtId]) > 0)) {
    throw new Error("test setup is wrong: the dated infusion had no allocation");
  }

  // Now add one the user could never enter through the form, but an import can.
  const undatedId = s.addCashInfusion({ name: "Legacy", amount: 100 });
  if (s.getCashInfusions().find((i) => i.id === undatedId).date !== "") {
    throw new Error("test setup is wrong: the undated infusion kept a date");
  }
  const allocationsAfter = ui.calculateInfusionAllocations();
  const appliedAfter = allocationsAfter[goodId] || {};
  if (!(Number(appliedAfter[debtId]) > 0)) {
    throw new Error("the dated infusion lost its breakdown because of an undated sibling");
  }
  if (Number(appliedAfter[debtId]) !== Number(appliedBefore[debtId])) {
    throw new Error("the undated infusion changed the dated one's allocation");
  }
  if (Object.keys(allocationsAfter[undatedId] || {}).length !== 0) {
    throw new Error("an undated infusion was allocated to a debt");
  }
  s.cancelPendingSave();
  console.log("✅ Undated infusions are ignored; dated breakdowns are unchanged");
}

// TEST 59: An Ending Balance Between The Bank's Two Dates Is Reported As Drift
//
// A card purchase swiped one day and posted the next may legitimately be
// logged under either date, so _run normally stays quiet when the app agrees
// with EITHER bank date — the two conventions differ only cosmetically, and
// every balance after both dates is identical.
//
// An Ending Balance anchor between them breaks that symmetry. The anchor hard-
// resets the running balance and absorbs everything dated on or before it, so
// an entry parked on the pre-anchor side is written off while the bank still
// takes the money on the post-anchor side. That error never self-corrects, so
// the pair must be reported AND must re-date to the POSTED day — moving to the
// transaction date would leave it on the absorbed side, where it already sits.
console.log("TEST 59: An Ending Balance Between The Bank's Two Dates Is Reported As Drift");
{
  // SAMS SUBS: transacted 7/2, posted 7/3. JASONS DELI anchors the window.
  const csv = [
    "Posted Date,Transaction Date,Description,Deposit,Withdrawal,Balance",
    "7/03/2026,7/02/2026,Withdrawal Debit Card SAMS SUBS OF PORT CHARL,,($15.57),$1000.00",
    "7/01/2026,7/01/2026,Withdrawal Debit Card JASONS DELI,,($53.25),$1015.57",
  ].join("\n");

  // Store with the two purchases logged on their TRANSACTION dates, plus an
  // optional Ending Balance on `anchorDate`.
  const build = (anchorDate) => {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const ui = new BankReconcileUI(s, rm, () => {}, () => {});
    s.addTransaction("2026-07-01", {
      amount: 53.25, type: "expense", description: "Jasons Deli", settled: true,
    });
    s.addTransaction("2026-07-02", {
      amount: 15.57, type: "expense", description: "Sams Subs", settled: true,
    });
    if (anchorDate) {
      s.addTransaction(anchorDate, {
        amount: 1000, type: "balance", description: "Ending Balance",
      });
    }
    const parsed = ui._parseSuncoastCsv(csv);
    if (parsed.error) throw new Error("Parse error: " + parsed.error);
    ui._run(parsed.rows);
    return { s, rm, ui };
  };

  // (a) Anchor on the transaction date -> the split straddles it. Report it,
  //     target the posted date, and don't offer a series shift (a schedule
  //     move cannot express "posts a day later").
  {
    const { s, ui } = build("2026-07-02");
    const r = ui.result;
    if (r.matchedCount !== 2) {
      throw new Error(`Both lines must still match: matched=${r.matchedCount}`);
    }
    if (r.dateDrifted.length !== 1) {
      throw new Error(
        `Anchor-crossing pair must be reported: ${JSON.stringify(r.dateDrifted)}`
      );
    }
    const p = r.dateDrifted[0];
    if (p.app.date !== "2026-07-02" || p.crossedAnchor !== "2026-07-02") {
      throw new Error(
        `Wrong pair/anchor: app=${p.app.date} anchor=${p.crossedAnchor}`
      );
    }
    if (p.targetDate !== "2026-07-03") {
      throw new Error(
        `Must re-date to the POSTED day, not the transaction day: ${p.targetDate}`
      );
    }
    if (p.seriesShiftable !== false) {
      throw new Error("A posting lag must not offer a series shift");
    }
    s.cancelPendingSave();
  }

  // (b) No anchor at all -> the same split is cosmetic. Stay quiet, or every
  //     next-day-posting card purchase becomes a false alarm.
  {
    const { s, ui } = build(null);
    if (ui.result.dateDrifted.length !== 0) {
      throw new Error(
        `Split with no anchor must stay quiet: ${JSON.stringify(ui.result.dateDrifted)}`
      );
    }
    s.cancelPendingSave();
  }

  // (c) Anchor ON the posted date -> the figure is the balance at the close of
  //     that day, so it already reflects the charge. Both sides absorb it;
  //     nothing to report. (Guards the half-open interval in _anchorBetween.)
  {
    const { s, ui } = build("2026-07-03");
    if (ui.result.dateDrifted.length !== 0) {
      throw new Error(
        `Anchor on the posted date must stay quiet: ${JSON.stringify(ui.result.dateDrifted)}`
      );
    }
    s.cancelPendingSave();
  }

  // (d) Move actually relocates to the posted date and clears the finding.
  //     Before the _fixDate fix this was a silent no-op: it targeted
  //     bank.date, which equals the entry's own date on an anchor-crossing
  //     pair, so the early return fired and the row nagged forever.
  {
    const { s, ui } = build("2026-07-02");
    ui._fixDate(ui.result.dateDrifted[0]);
    const has = (date) =>
      (s.getTransactions()[date] || []).some((t) => t.description === "Sams Subs");
    if (has("2026-07-02")) {
      throw new Error("Entry was not moved off the pre-anchor date");
    }
    if (!has("2026-07-03")) {
      throw new Error("Entry did not land on the posted date");
    }
    // _fixDate re-runs the report; the finding must not come back.
    if (ui.result.dateDrifted.length !== 0) {
      throw new Error(
        `Move must clear the finding: ${JSON.stringify(ui.result.dateDrifted)}`
      );
    }
    s.cancelPendingSave();
  }

  // (e) An ordinary drift — the entry agrees with NEITHER bank date — keeps
  //     targeting the transaction date, the long-standing behavior.
  {
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const ui = new BankReconcileUI(s, rm, () => {}, () => {});
    s.addTransaction("2026-07-01", {
      amount: 53.25, type: "expense", description: "Jasons Deli", settled: true,
    });
    s.addTransaction("2026-07-04", {
      amount: 15.57, type: "expense", description: "Sams Subs", settled: true,
    });
    const parsed = ui._parseSuncoastCsv(csv);
    if (parsed.error) throw new Error("Parse error: " + parsed.error);
    ui._run(parsed.rows);
    const r = ui.result;
    if (r.dateDrifted.length !== 1) {
      throw new Error(
        `Ordinary drift must still be reported: ${JSON.stringify(r.dateDrifted)}`
      );
    }
    const p = r.dateDrifted[0];
    if (p.crossedAnchor !== null || p.targetDate !== "2026-07-02") {
      throw new Error(
        `Ordinary drift must target the transaction date: anchor=${p.crossedAnchor} target=${p.targetDate}`
      );
    }
    s.cancelPendingSave();
  }

  console.log(
    "✅ Anchor-crossing splits reported and re-dated to the posted day; cosmetic splits stay quiet"
  );
}

// TEST 60: Relocating an allocation bucket must not orphan the expenses drawing
// from it. A date change moves a transaction by delete + re-add, so the bucket
// comes back under a fresh id (the old one is tombstoned and can't be reused).
// Before repointAllocationDraws the drawers kept naming the dead id: the
// "Drawn from" label vanished and the next edit of a drawing expense found no
// bucket to refund, so the reserve silently stopped absorbing the change.
console.log("TEST 60: Moving An Allocation Bucket Keeps Its Draws Linked");
{
  const s = new TransactionStore();
  s.resetData();

  const bucketId = s.addTransaction("2026-08-01", {
    amount: 200,
    type: "expense",
    description: "Groceries Bucket",
    allocated: true,
    settled: true,
  });
  s.addTransaction("2026-08-05", {
    amount: 50,
    type: "expense",
    description: "Publix",
    settled: true,
    drawsFromAllocationId: bucketId,
  });

  if (s.findTransactionById(bucketId).transaction.amount !== 150) {
    throw new Error("Draw did not debit the bucket");
  }

  // Relocate the bucket the way saveEdit's date-change path does.
  const loc = s.findTransactionById(bucketId);
  const moved = { ...s.getTransactions()[loc.date][loc.index] };
  s.deleteTransaction(loc.date, loc.index);
  const newId = s.addTransaction("2026-08-02", {
    amount: moved.amount,
    type: "expense",
    description: moved.description,
    allocated: true,
    settled: true,
  });
  if (s.repointAllocationDraws(bucketId, newId) !== 1) {
    throw new Error("repointAllocationDraws did not update the drawing expense");
  }

  const drawer = s.getTransactions()["2026-08-05"][0];
  if (drawer.drawsFromAllocationId !== newId) {
    throw new Error(
      `Drawer still points at the dead bucket id: ${drawer.drawsFromAllocationId}`
    );
  }
  const info = s.getAllocationInfoById(drawer.drawsFromAllocationId);
  if (!info || info.date !== "2026-08-02") {
    throw new Error(`Draw label lost the relocated bucket: ${JSON.stringify(info)}`);
  }

  // The reserve must absorb a later edit of the drawing expense again.
  s.updateTransaction("2026-08-05", 0, { amount: 60 });
  const remaining = s.findTransactionById(newId).transaction.amount;
  if (remaining !== 140) {
    throw new Error(`Bucket did not re-absorb the edit: ${remaining} (expected 140)`);
  }

  // A no-op / unknown re-point must not touch anything.
  if (s.repointAllocationDraws(newId, newId) !== 0) {
    throw new Error("Self re-point should be a no-op");
  }
  if (s.repointAllocationDraws("does-not-exist", newId) !== 0) {
    throw new Error("Re-pointing an unknown id should be a no-op");
  }

  s.cancelPendingSave();
  console.log("✅ A relocated allocation bucket keeps its draws and its reserve");
}

// TEST 61: syncSnowballTransactionsForMonth only reconciles rows stamped with a
// month it is actually materializing (current month + forward horizon), so a
// payoff row the user had already materialized further out survived deleting
// its debt and kept counting as a real expense on those far-future days.
// cleanupOrphanedDebtMinimums — which already scans every date once per render —
// now sweeps snowball rows whose debt is gone.
console.log("TEST 61: Deleting A Debt Sweeps Its Far-Future Snowball Payoff Rows");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  // Same idiom the other snowball tests use: the constructor wires DOM/history
  // listeners that don't exist here.
  const ui = Object.create(DebtSnowballUI.prototype);
  ui.store = s;
  ui.recurringManager = rm;
  ui.daySpecificOptions = [];

  const liveDebtId = s.addDebt({
    name: "Card A",
    balance: 500,
    minPayment: 25,
    recurrence: "monthly",
    dueStartDate: "2026-08-05",
  });
  const goneDebtId = s.addDebt({
    name: "Card B",
    balance: 900,
    minPayment: 40,
    recurrence: "monthly",
    dueStartDate: "2026-08-09",
  });

  const txns = s.getTransactions();
  const addSnowballRow = (date, debtId, monthKey, name) => {
    if (!txns[date]) txns[date] = [];
    txns[date].push({
      id: Utils.generateUniqueId(),
      _lastModified: new Date().toISOString(),
      amount: 300,
      type: "expense",
      description: `Snowball Payoff: ${name}`,
      debtId,
      debtRole: "snowball",
      debtName: name,
      snowballMonth: monthKey,
      snowballGenerated: true,
    });
  };
  // Far outside any horizon the sweep would otherwise reconcile.
  addSnowballRow("2028-03-14", goneDebtId, "2028-03", "Card B");
  addSnowballRow("2028-05-14", liveDebtId, "2028-05", "Card A");

  s.deleteDebt(goneDebtId);
  if (!ui.cleanupOrphanedDebtMinimums()) {
    throw new Error("Cleanup reported no change after a debt was deleted");
  }

  const after = s.getTransactions();
  const orphan = (after["2028-03-14"] || []).filter(
    (t) => t.snowballGenerated === true
  );
  if (orphan.length !== 0) {
    throw new Error("Snowball payoff row for the deleted debt survived the sweep");
  }
  const kept = (after["2028-05-14"] || []).filter(
    (t) => t.snowballGenerated === true && t.debtId === liveDebtId
  );
  if (kept.length !== 1) {
    throw new Error("Sweep removed the surviving debt's payoff row");
  }
  const tombstoned = s._deletedItems.transactions.length;
  if (tombstoned === 0) {
    throw new Error("Removed snowball row was not tombstoned for sync");
  }

  // Idempotent: a second pass finds nothing left to do.
  if (ui.cleanupOrphanedDebtMinimums()) {
    throw new Error("Cleanup is not idempotent");
  }

  s.cancelPendingSave();
  console.log("✅ Orphaned snowball payoff rows are swept and tombstoned; live ones stay");
}

// TEST 62: CalculationService's caches (daily totals, monthly summaries,
// reserved totals) are only refreshed by updateMonthlyBalances, which runs
// during a calendar render. The day-detail modal re-renders BEFORE that happens
// on every in-modal mutation, and the snowball projection runs before it too —
// so both used to read pre-mutation figures. Both entry points now refresh
// first; this pins the underlying staleness so the guards can't be dropped.
console.log("TEST 62: Balance Reads That Follow A Mutation See The New Data");
{
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const cs = new CalculationService(s, rm);

  const now = new Date();
  const mk = (day) =>
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const anchorDay = mk(5);
  const spendDay = mk(10);

  s.addTransaction(anchorDay, { amount: 1000, type: "balance", description: "Ending Balance" });
  s.addTransaction(spendDay, { amount: 100, type: "expense", description: "Groceries", settled: true });

  cs.updateMonthlyBalances(new Date(now.getFullYear(), now.getMonth(), 1));
  if (cs.getDayBalanceBreakdown(spendDay).balance !== 900) {
    throw new Error("Baseline breakdown is wrong");
  }

  s.deleteTransaction(spendDay, 0);

  // Without a refresh the caches still answer 900 — that is the bug being
  // guarded against, and it is what the modal used to render.
  const stale = cs.getDayBalanceBreakdown(spendDay);
  if (stale.balance !== 900) {
    throw new Error(
      "Cache no longer goes stale; the refresh guards in renderModalBalance / " +
        "calculateSnowballProjection may need revisiting"
    );
  }

  // The refresh both entry points perform must recover the true figure.
  cs.updateMonthlyBalances(Utils.parseDateString(spendDay));
  const fresh = cs.getDayBalanceBreakdown(spendDay);
  if (fresh.balance !== 1000 || fresh.expense !== 0) {
    throw new Error(
      `Refreshed breakdown still stale: ${JSON.stringify(fresh)}`
    );
  }
  if (cs.getRunningBalanceForDate(spendDay) !== 1000) {
    throw new Error("Running balance still stale after refresh");
  }

  // invalidateCache() alone (what calculateSnowballProjection does before it
  // seeds its checking balance) is enough for the within-month case.
  s.addTransaction(spendDay, { amount: 250, type: "expense", description: "Vet", settled: true });
  cs.invalidateCache();
  if (cs.getRunningBalanceForDate(spendDay) !== 750) {
    throw new Error("invalidateCache did not refresh the running balance");
  }

  s.cancelPendingSave();
  console.log("✅ Modal and snowball balance reads refresh before they read");
}

// TEST 63: a localStorage write that throws (over quota is the realistic case)
// used to be swallowed whole: some keys were written and some weren't, and
// because triggerSaveCallbacks sat inside the same try, CloudSync stopped being
// told there was anything to push. The user lost the change locally AND lost
// the last route it had to the cloud, with nothing on screen. The in-memory
// data is still correct, so the callbacks must fire regardless.
console.log("TEST 63: A Failed Local Write Still Notifies Cloud Sync (And Says So)");
{
  const written = {};
  let failWrites = false;
  const flakyStorage = {
    getItem: (key) => (key in written ? written[key] : null),
    setItem: (key, val) => {
      if (failWrites && key === "debts") {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      written[key] = val;
    },
    removeItem: (key) => { delete written[key]; },
  };

  const s = new TransactionStore(flakyStorage);
  s.resetData();
  s.cancelPendingSave();

  let calls = 0;
  let sawModified = false;
  s.registerSaveCallback((isDataModified) => {
    calls++;
    if (isDataModified) sawModified = true;
  });

  const notices = [];
  const realNotify = Utils.showNotification;
  Utils.showNotification = (message, type) => notices.push({ message, type });
  try {
    failWrites = true;
    s.addTransaction("2026-08-20", { amount: 12.5, type: "expense", description: "Coffee" });
    s.flushPendingSave();

    if (calls !== 1 || !sawModified) {
      throw new Error(
        `save callbacks did not fire after a failed write (calls=${calls}, modified=${sawModified})`
      );
    }
    if (!notices.some((n) => n.type === "error")) {
      throw new Error("a failed local write told the user nothing");
    }
    const firstCount = notices.length;

    // The warning must not repeat on every subsequent debounced save.
    s.saveData(true);
    if (notices.length !== firstCount) {
      throw new Error("repeated write failures spam the user with notifications");
    }

    // Recovering re-arms the warning for the next failure.
    failWrites = false;
    s.saveData(true);
    if (s._storageWriteFailed !== false) {
      throw new Error("a successful write did not clear the failure flag");
    }
    failWrites = true;
    s.saveData(true);
    if (notices.length <= firstCount) {
      throw new Error("a fresh failure after a recovery was not reported");
    }
  } finally {
    Utils.showNotification = realNotify;
    s.cancelPendingSave();
  }
  console.log("✅ Failed local writes still schedule a cloud push and surface once");
}

// TEST 64: changing or disabling the PIN re-keys every stored value. Committing
// the new hash (or removing the old one) BEFORE that rewrite lands is a one-way
// data loss when the write fails: the disk keeps ciphertext encrypted with a key
// the stored hash no longer matches, so the correct PIN stops opening the data.
// The rewrite must go first and the PIN state must roll back on failure.
async function runPinRekeyTest() {
  console.log("TEST 64: A Failed Re-Key Leaves The PIN And The Data Consistent");

  const nodeCrypto = require("crypto");
  const prevCrypto = global.crypto;
  const prevBtoa = global.btoa;
  const prevAtob = global.atob;
  const prevPKC = global.PublicKeyCredential;
  const prevPrompt = Utils.showModalPrompt;
  const prevAlert = Utils.showModalAlert;

  global.crypto = {
    getRandomValues: (arr) => {
      nodeCrypto.randomFillSync(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
      return arr;
    },
    subtle: {
      digest: async (_alg, data) =>
        nodeCrypto.createHash("sha256").update(Buffer.from(data)).digest().buffer,
    },
  };
  global.btoa = (s) => Buffer.from(s, "binary").toString("base64");
  global.atob = (s) => Buffer.from(s, "base64").toString("binary");
  global.PublicKeyCredential = undefined;

  vm.runInThisContext(fs.readFileSync(path.join(jsDir, "pin-protection.js"), "utf8"));

  const alerts = [];
  Utils.showModalAlert = async (message) => { alerts.push(message); };

  const mem = {};
  let failWrites = false;
  const storage = {
    getItem: (k) => (k in mem ? mem[k] : null),
    setItem: (k, v) => {
      if (failWrites) {
        const e = new Error("QuotaExceededError");
        e.name = "QuotaExceededError";
        throw e;
      }
      mem[k] = v;
    },
    removeItem: (k) => { delete mem[k]; },
  };

  const pin = new PinProtection();
  await pin.ensureWebAuthnInit();
  try {
    const store = new TransactionStore(storage, pin);
    store.resetData();
    store.addTransaction("2026-08-10", { amount: 42.5, type: "expense", description: "Coffee" });
    store.flushPendingSave();

    await pin.setPin("1234");
    store.saveData(false);
    pin.stopInactivityMonitoring();
    if (!String(mem.transactions).startsWith("xor2:")) {
      throw new Error("Setup: data was not encrypted with the PIN");
    }

    // --- Change the PIN while every write fails --------------------------
    failWrites = true;
    Utils.showModalPrompt = (message) => {
      if (/current PIN/i.test(message)) return Promise.resolve("1234");
      if (/new PIN/i.test(message)) return Promise.resolve("9999");
      if (/Confirm/i.test(message)) return Promise.resolve("9999");
      return Promise.resolve(null);
    };
    await pin.promptChangePin(store);
    failWrites = false;
    pin.stopInactivityMonitoring();

    if (pin.getCurrentPin() !== "1234") {
      throw new Error(
        `failed re-key left currentPin as "${pin.getCurrentPin()}" — the stored ciphertext can no longer be read`
      );
    }
    if (!alerts.some((a) => /was not changed/i.test(a))) {
      throw new Error("a failed PIN change did not tell the user it was refused");
    }
    // Reloading with the original PIN must still recover the data.
    const reloadPin = new PinProtection();
    await reloadPin.ensureWebAuthnInit();
    reloadPin.currentPin = "1234";
    const reloaded = new TransactionStore(storage, reloadPin);
    reloadPin.stopInactivityMonitoring();
    if (reloaded._loadFailed) {
      throw new Error("data became unreadable after a failed PIN change");
    }
    const amount = reloaded.getTransactions()["2026-08-10"]?.[0]?.amount;
    if (amount !== 42.5) {
      throw new Error(`data lost after a failed PIN change: ${amount}`);
    }

    // --- Disable the PIN while every write fails --------------------------
    alerts.length = 0;
    failWrites = true;
    Utils.showModalPrompt = (message) => {
      if (/current PIN/i.test(message)) return Promise.resolve("1234");
      if (/new PIN/i.test(message)) return Promise.resolve("");
      return Promise.resolve(null);
    };
    await pin.promptChangePin(store);
    failWrites = false;
    pin.stopInactivityMonitoring();

    if (pin.getCurrentPin() !== "1234") {
      throw new Error("a failed PIN disable dropped the key the data is encrypted with");
    }
    if (!pin.isPinSet()) {
      throw new Error("a failed PIN disable removed the hash anyway");
    }
    if (!alerts.some((a) => /left in place/i.test(a))) {
      throw new Error("a failed PIN disable did not tell the user it was refused");
    }

    // --- And the happy path still works ----------------------------------
    alerts.length = 0;
    Utils.showModalPrompt = (message) => {
      if (/current PIN/i.test(message)) return Promise.resolve("1234");
      if (/new PIN/i.test(message)) return Promise.resolve("");
      return Promise.resolve(null);
    };
    await pin.promptChangePin(store);
    pin.stopInactivityMonitoring();
    if (pin.isPinSet()) {
      throw new Error("disabling the PIN did not remove the hash");
    }
    if (String(mem.transactions).startsWith("xor2:")) {
      throw new Error("disabling the PIN did not rewrite the data in the clear");
    }
    const plainReload = new TransactionStore(storage, null);
    if (plainReload.getTransactions()["2026-08-10"]?.[0]?.amount !== 42.5) {
      throw new Error("data did not survive disabling the PIN");
    }
    plainReload.cancelPendingSave();
    store.cancelPendingSave();
  } finally {
    pin.stopInactivityMonitoring();
    global.crypto = prevCrypto;
    global.btoa = prevBtoa;
    global.atob = prevAtob;
    global.PublicKeyCredential = prevPKC;
    Utils.showModalPrompt = prevPrompt;
    Utils.showModalAlert = prevAlert;
  }

  console.log("✅ A failed PIN re-key rolls back; the happy path still re-keys cleanly");
}

// TEST 65: the cloud-sync credentials dialog is built at runtime, so the
// wholesale modal sweeps (the inactivity lock's closeAllModals, an import) only
// HID it. The promise saveToCloud/loadFromCloud was awaiting then stayed pending
// forever, so their finally never ran and _isSyncing stayed true — every later
// sync short-circuited with "Sync already in progress" for the rest of the
// session. An external teardown must settle it.
// Runs inside the sequential async chain: it swaps global.document, and a
// block that restores it from a .finally() would do so while a LATER async test
// is mid-await (that is exactly what broke TEST 67).
async function runCredentialsTeardownTest() {
  console.log("TEST 65: Tearing Down The Credentials Dialog Doesn't Wedge Sync");
  const T65_make = (tag) => ({
    tagName: tag, style: {}, className: "", id: "", value: "", checked: false,
    children: [],
    setAttribute() {}, removeAttribute() {},
    appendChild(child) { this.children.push(child); return child; },
    remove() { this.removed = true; },
    addEventListener() {}, focus() {},
    querySelector: () => null, querySelectorAll: () => [],
    get innerHTML() { return ""; }, set innerHTML(_v) {},
  });
  const prevDoc = global.document;
  const prevModalManager = global.ModalManager;
  global.document = {
    createElement: T65_make,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {}, removeEventListener() {},
    body: { appendChild() {}, removeChild() {} },
  };
  const stack = [];
  global.ModalManager = {
    openModal: (m) => stack.push(m),
    closeModal: (m) => { const i = stack.indexOf(m); if (i !== -1) stack.splice(i, 1); },
    topModal: () => stack[stack.length - 1] || null,
  };

  try {
    const s = new TransactionStore();
    s.resetData();
    s.cancelPendingSave();
    const sync = new CloudSync(s, () => {});

    let outcome = null;
    const pending = sync
      .promptForCredentials()
      .then(() => { outcome = "resolved"; })
      .catch((e) => { outcome = e.message; });

    // promptForCredentials awaits the stored credentials before it builds the
    // dialog, so let that microtask run first.
    await new Promise((resolve) => setImmediate(resolve));
    if (stack.length !== 1) {
      throw new Error("credentials dialog was not registered with the modal stack");
    }
    // What closeAllModals / importData now do.
    sync.cancelCredentialsPrompt();
    await pending;

    if (outcome !== "Credentials entry cancelled") {
      throw new Error(`external teardown left the prompt unsettled (outcome=${outcome})`);
    }
    if (stack.length !== 0) {
      throw new Error("cancelled dialog stayed on the modal stack");
    }
    // Idempotent: a second teardown must not throw or double-settle.
    sync.cancelCredentialsPrompt();
    s.cancelPendingSave();
  } finally {
    global.document = prevDoc;
    global.ModalManager = prevModalManager;
  }

  console.log("✅ An externally torn-down credentials prompt settles instead of wedging sync");
}

// TEST 66: JSON.parse accepting a stored value is not the same as the app being
// able to use it. A truncated write or a hand-edited backup can leave `123`,
// `true`, `null` or `"text"` under a key the rest of the code reads as a map or
// a list. loadData assigned those straight through and the failure surfaced far
// away and UNCAUGHT — updateMonthlyBalances writing a property onto a number,
// hasMoveAnomaly reading .fromDate off null — leaving a blank app. And the cloud
// merge had the same hole: `x || []` misses every non-null junk value, so a
// malformed gist threw "remoteItems.forEach is not a function" mid-merge and
// the device could never push again.
console.log("TEST 66: Corrupt Stored / Remote Shapes Degrade Instead Of Bricking");
{
  const STORE_KEYS = [
    "transactions", "monthlyBalances", "recurringTransactions",
    "skippedTransactions", "debts", "cashInfusions",
    "debtSnowballSettings", "monthlyNotes", "movedTransactions", "deletedItems",
  ];
  const RAW_JUNK = [
    "123", "true", "null", '"text"', "[]", "{}", "[null,null]",
    '{"2026-08-01":"not-an-array"}', '{"k":null}',
    // Junk one level down: a bad ROW inside an otherwise-valid day used to
    // throw on `t.id` and take the whole dataset down with it.
    '{"2026-08-01":[null]}',
    '{"2026-08-01":[null,{"amount":1,"type":"expense"},7]}',
    '{"2026-08-01":[[]]}',
    '{"2026-08-01":[{}]}',
    '[{"id":null}]',
    '[null,{"amount":5,"type":"expense","recurrence":"monthly","startDate":"2026-08-01"}]',
  ];

  const prevWarn = console.warn;
  console.warn = () => {}; // the guards are deliberately noisy
  try {
    STORE_KEYS.forEach((key) => {
      RAW_JUNK.forEach((junk) => {
        for (const k in localStorageData) delete localStorageData[k];
        const seed = new TransactionStore();
        seed.resetData();
        seed.addTransaction("2026-08-10", { amount: 10, type: "expense", description: "A" });
        seed.addRecurringTransaction({
          startDate: "2026-08-01", amount: 5, type: "expense",
          description: "R", recurrence: "monthly",
        });
        seed.addDebt({ name: "D", balance: 100, minPayment: 10 });
        seed.flushPendingSave();
        localStorageData[key] = junk;

        try {
          const s = new TransactionStore();
          const rm = new RecurringTransactionManager(s);
          const cs = new CalculationService(s, rm);
          cs.updateMonthlyBalances(new Date(2026, 7, 1));
          cs.calculateMinimum();
          cs.getDayBalanceBreakdown("2026-08-10");
          s.getAllocations();
          s.getUnsettledTransactions();
          s.autoSettleExpiredRecurring();
          s.closeOutExpiredAllocations();
          s.rollForwardAllocations();
          s.hasMoveAnomaly("2026-08-10");
          s.exportData();
          s.cancelPendingSave();
        } catch (err) {
          throw new Error(
            `corrupt "${key}" = ${junk} still breaks the app: ${err.message}`
          );
        }
      });
    });

    // The cloud merge must survive the same junk on either side.
    const goodPayload = () => ({
      transactions: {
        "2026-08-10": [{ id: "a", amount: 10, type: "expense", description: "A", _lastModified: "2026-08-10T00:00:00Z" }],
      },
      monthlyBalances: {},
      recurringTransactions: [],
      skippedTransactions: {},
      debts: [], cashInfusions: [],
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
      monthlyNotes: {}, movedTransactions: {},
      _deletedItems: { transactions: [], recurringTransactions: [], debts: [], cashInfusions: [], skips: [] },
      lastUpdated: "2026-08-10T00:00:00Z",
    });
    const MERGE_JUNK = [null, 123, true, "text", [], {}, [null], { "2026-08-01": "nope" }, { k: null }];
    const store66 = new TransactionStore();
    store66.resetData();
    store66.cancelPendingSave();
    const sync66 = new CloudSync(store66, () => {});
    Object.keys(goodPayload()).forEach((field) => {
      MERGE_JUNK.forEach((junk) => {
        [["remote", (a, b) => { b[field] = junk; }], ["local", (a) => { a[field] = junk; }]].forEach(
          ([side, corrupt]) => {
            const a = goodPayload();
            const b = goodPayload();
            corrupt(a, b);
            let merged;
            try {
              merged = sync66._mergeData(a, b, a.lastUpdated);
              JSON.stringify(merged);
            } catch (err) {
              throw new Error(
                `corrupt ${side} "${field}" aborts the merge: ${err.message}`
              );
            }
            // The merge must still produce every declared collection in a
            // shape importData can consume.
            ["debts", "cashInfusions", "recurringTransactions"].forEach((c) => {
              if (!Array.isArray(merged[c])) {
                throw new Error(`merge produced a non-array ${c} from corrupt ${side} ${field}`);
              }
            });
            ["transactions", "skippedTransactions", "movedTransactions", "monthlyNotes"].forEach((c) => {
              if (!merged[c] || typeof merged[c] !== "object" || Array.isArray(merged[c])) {
                throw new Error(`merge produced a non-map ${c} from corrupt ${side} ${field}`);
              }
            });
          }
        );
      });
    });
    store66.cancelPendingSave();
  } finally {
    console.warn = prevWarn;
    for (const k in localStorageData) delete localStorageData[k];
  }
  console.log("✅ Unusable stored and remote shapes are ignored, not fatal");
}

// TEST 67: an edit made WHILE a push is in flight must survive it. saveToCloud
// used to snapshot local data before the GET, merge that stale snapshot with
// the remote copy, and then import the result — replacing the live transactions
// map. Anything the user entered during the round trip was destroyed in memory
// AND on disk, silently, with no error and nothing in the UI. Auto-sync pushes
// 10s after every change, so the window is open constantly.
async function runPushRaceTest() {
  console.log("TEST 67: An Edit Made During A Push Survives The Merge");

  const s = new TransactionStore();
  s.resetData();
  s.cancelPendingSave();
  s.addTransaction("2026-08-01", { amount: 10, type: "expense", description: "Before push" });
  s.flushPendingSave();

  const sync = new CloudSync(s, () => {});
  sync.getCloudCredentialsAsync = async () => ({ token: "tok", gistId: "gid" });

  const remoteData = {
    transactions: {
      "2026-07-01": [{ id: "r1", amount: 5, type: "expense", description: "Remote only", _lastModified: "2026-07-01T00:00:00Z" }],
    },
    monthlyBalances: {}, recurringTransactions: [], skippedTransactions: {},
    movedTransactions: {}, debts: [], cashInfusions: [],
    monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
    _deletedItems: { transactions: [], recurringTransactions: [], debts: [], cashInfusions: [], skips: [] },
    lastUpdated: "2026-07-01T00:00:00Z",
  };

  const prevFetch = global.fetch;
  const prevDoc = global.document;
  const prevShow = Utils.showLoading, prevHide = Utils.hideLoading;
  Utils.showLoading = () => {};
  Utils.hideLoading = () => {};
  global.document = {
    addEventListener: () => {}, querySelector: () => null, getElementById: () => null,
    // The concurrent edit legitimately queues a follow-up push, and
    // scheduleCloudSave builds the ⌛ indicator element.
    createElement: () => ({
      style: {}, setAttribute() {}, addEventListener() {},
      textContent: "", title: "", remove() {},
    }),
  };

  let patchBody = null;
  let injected = false;
  const etagHeaders = { get: () => '"etag-x"' };
  global.fetch = async (url, opts) => {
    if (opts && opts.method === "PATCH") {
      patchBody = JSON.parse(opts.body);
      return { ok: true, status: 200, headers: etagHeaders };
    }
    // The GET is where the user's next keystroke lands.
    await new Promise((resolve) => setImmediate(resolve));
    if (!injected) {
      injected = true;
      s.addTransaction("2026-08-20", { amount: 77.77, type: "expense", description: "TYPED DURING PUSH" });
      s.flushPendingSave();
    }
    return {
      ok: true, status: 200, headers: etagHeaders,
      json: async () => ({
        files: { "cashflow_data.json": { content: JSON.stringify(remoteData), truncated: false } },
      }),
    };
  };

  try {
    await sync.saveToCloud(true);

    const hasIt = (map) =>
      !!(map && map["2026-08-20"] || []).length &&
      map["2026-08-20"].some((t) => t.description === "TYPED DURING PUSH");

    if (!injected) {
      throw new Error("Setup: the concurrent edit was never injected");
    }
    if (!hasIt(s.getTransactions())) {
      throw new Error("the edit made during the push was erased from memory");
    }
    const onDisk = JSON.parse(localStorageData["transactions"] || "{}");
    if (!hasIt(onDisk)) {
      throw new Error("the edit made during the push was erased from localStorage");
    }
    if (!patchBody || !hasIt(patchBody.files["cashflow_data.json"]
      ? JSON.parse(patchBody.files["cashflow_data.json"].content).transactions
      : null)) {
      throw new Error("the edit made during the push never reached the cloud copy");
    }
    // The remote-only row must still have been merged in — the fix must not
    // turn the merge into a blind overwrite.
    if (!(s.getTransactions()["2026-07-01"] || []).length) {
      throw new Error("remote-only data was dropped instead of merged");
    }
  } finally {
    // The concurrent edit legitimately queued a follow-up push; drop its timer
    // so it can't fire after this test has restored the DOM stubs.
    sync.cancelPendingCloudSave();
    global.fetch = prevFetch;
    global.document = prevDoc;
    Utils.showLoading = prevShow;
    Utils.hideLoading = prevHide;
    s.cancelPendingSave();
  }

  console.log("✅ A transaction entered during a push survives in memory, on disk, and in the cloud copy");
}

// TEST 68: the snowball projection expands each debt's schedule through a
// throwaway RecurringTransactionManager backed by a hand-written dummy store
// (getRecurringOccurrencesForMonth, which delegates to
// RecurringTransactionManager.expandIsolated since the store moved there so
// nextOccurrenceAfter could share it). That store is maintained by hand, so it
// drifts silently: it covered only 5 of the 12 store methods the manager can
// call, and _clearRecurringExpansions reaches trackDeletedTransaction for any
// instance carrying an id. Rows built there have no id today, so it was
// unreachable — and a change that stamped ids on expansions would have turned
// every projection into a TypeError. Pin the contract instead of trusting it.
console.log("TEST 68: The Projection's Dummy Store Covers Everything Its Manager Can Call");
{
  // Source-level guard, like verify-walk-parity's. The classes are declared
  // with `class` inside vm.runInThisContext, so they live in the global LEXICAL
  // scope and cannot be intercepted through `global.` — read the source instead.
  const managerSource = fs.readFileSync(path.join(jsDir, "recurring-manager.js"), "utf8");
  const required = [
    ...new Set(
      [...managerSource.matchAll(/\bthis\.store\.([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1])
    ),
  ].sort();
  if (required.length === 0) {
    throw new Error("Setup: found no this.store.* calls in recurring-manager.js");
  }

  // The literal lives in RecurringTransactionManager.expandIsolated, in the
  // same file whose calls it has to cover.
  const literalStart = managerSource.indexOf("const dummyStore = {");
  if (literalStart === -1) {
    throw new Error("Could not find expandIsolated's dummy store literal");
  }
  if (managerSource.indexOf("const dummyStore = {", literalStart + 1) !== -1) {
    throw new Error("recurring-manager.js has two dummy store literals; this check reads only the first");
  }
  // One implementation: a second hand-written copy elsewhere would drift
  // exactly the way this one used to, with nothing reading it.
  fs.readdirSync(jsDir).forEach((file) => {
    if (!file.endsWith(".js") || file === "recurring-manager.js") return;
    if (fs.readFileSync(path.join(jsDir, file), "utf8").includes("const dummyStore = {")) {
      throw new Error(`${file} carries its own dummy store; expand through RecurringTransactionManager.expandIsolated`);
    }
  });
  const literalEnd = managerSource.indexOf("\n    };", literalStart);
  const literal = managerSource.slice(literalStart, literalEnd);
  const provided = new Set(
    [...literal.matchAll(/^\s{6}([A-Za-z_$][\w$]*)\s*:/gm)].map((m) => m[1])
  );

  const missing = required.filter((name) => !provided.has(name));
  if (missing.length > 0) {
    throw new Error(
      "expandIsolated's dummy store is missing store method(s) " +
        `RecurringTransactionManager can call: ${missing.join(", ")}. ` +
        "Add them (no-op if harmless, throwing if a mutation would be a bug)."
    );
  }

  // And prove the read path really works end to end through that store.
  const ui68 = Object.create(DebtSnowballUI.prototype);
  const occurrences = ui68.getRecurringOccurrencesForMonth(
    {
      id: "probe",
      startDate: "2026-08-05",
      amount: 10,
      type: "expense",
      description: "probe",
      recurrence: "monthly",
    },
    2026,
    7
  );
  if (occurrences.length !== 1 || occurrences[0].dateString !== "2026-08-05") {
    throw new Error(
      `dummy-store expansion returned ${JSON.stringify(occurrences)}`
    );
  }

  console.log(
    `✅ Dummy store implements all ${required.length} store methods recurring-manager can call`
  );
}

// TEST 69: cross-file lists that are maintained by hand and fail SILENTLY when
// they drift.
//
//  (a) index.html's <script> tags vs sw.js's CORE_ASSETS. A script added to the
//      page but not to the precache list breaks the app only when it is
//      offline — the one moment nobody is watching, and the one the whole
//      offline-first design exists for.
//  (b) the two vm harnesses' Utils stubs. A helper used by vm-loaded code but
//      missing from a stub means any test reaching it dies on a bare TypeError
//      instead of exercising the path, and a stub thinner than its twin lets
//      code pass in one harness and throw in the other.
console.log("TEST 69: Hand-Maintained Cross-File Lists Have Not Drifted");
{
  const repoRoot = path.join(__dirname, "..");
  const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

  // ---- (a) page scripts vs service-worker precache ----------------------
  const pageScripts = [...read("index.html").matchAll(/<script src="(js\/[^"]+)"/g)].map(
    (m) => m[1]
  );
  const precached = [...read("sw.js").matchAll(/"\.\/(js\/[^"]+)"/g)].map((m) => m[1]);
  if (pageScripts.length === 0 || precached.length === 0) {
    throw new Error("Setup: could not read the script or precache lists");
  }
  const notPrecached = pageScripts.filter((s) => !precached.includes(s));
  const precachedButUnused = precached.filter((s) => !pageScripts.includes(s));
  if (notPrecached.length > 0) {
    throw new Error(
      `index.html loads script(s) sw.js does not precache — the app would break offline: ${notPrecached.join(", ")}`
    );
  }
  if (precachedButUnused.length > 0) {
    throw new Error(
      `sw.js precaches script(s) index.html no longer loads: ${precachedButUnused.join(", ")}`
    );
  }
  // Load ORDER matters too (sequential dependencies), so the two lists must agree on it.
  if (pageScripts.join("|") !== precached.join("|")) {
    throw new Error(
      "index.html and sw.js list the same scripts in a different order — keep them in step"
    );
  }

  // ---- (b) Utils stubs in both harnesses --------------------------------
  const utilsUsed = new Set();
  fs.readdirSync(jsDir)
    .filter((f) => f.endsWith(".js") && f !== "utils.js")
    .forEach((f) => {
      for (const m of fs.readFileSync(path.join(jsDir, f), "utf8").matchAll(
        /\bUtils\.([A-Za-z_$][\w$]*)/g
      )) {
        utilsUsed.add(m[1]);
      }
    });

  const stubMembers = (rel) => {
    const source = read(rel);
    const start = source.indexOf("global.Utils = {");
    if (start === -1) throw new Error(`Setup: no Utils stub in ${rel}`);
    const segment = source.slice(start, source.indexOf("\n};", start));
    return new Set(
      [...segment.matchAll(/^ {2}([A-Za-z_$][\w$]*)\s*[:(]/gm)].map((m) => m[1])
    );
  };
  const logicStub = stubMembers("scripts/verify-logic.js");
  const parityStub = stubMembers("scripts/verify-walk-parity.js");

  [
    ["verify-logic.js", logicStub],
    ["verify-walk-parity.js", parityStub],
  ].forEach(([name, stub]) => {
    const gaps = [...utilsUsed].filter((member) => !stub.has(member)).sort();
    if (gaps.length > 0) {
      throw new Error(
        `${name}'s Utils stub is missing member(s) the sources use: ${gaps.join(", ")}`
      );
    }
  });
  const onlyInLogic = [...logicStub].filter((m) => !parityStub.has(m)).sort();
  const onlyInParity = [...parityStub].filter((m) => !logicStub.has(m)).sort();
  if (onlyInLogic.length > 0 || onlyInParity.length > 0) {
    throw new Error(
      "the two harness Utils stubs have diverged — " +
        `only in verify-logic: [${onlyInLogic}], only in verify-walk-parity: [${onlyInParity}]`
    );
  }

  console.log(
    `✅ ${pageScripts.length} scripts precached in the same order; both Utils stubs cover all ${utilsUsed.size} used members`
  );
}

// TEST 70: expansion cost must not grow with how OLD a series is.
//
// The day-stepped recurrences used to catch up to the rendered month by
// stepping one period at a time from startDate — O(distance). That loop runs
// once per rendered month, and updateMonthlyBalances renders every month from
// the earliest transaction forward, so a render was quadratic in history
// length: a dataset with 8 years of history spent seconds re-walking the same
// intervals. This pins the shape of the fix (constant work regardless of age)
// AND that it did not change a single emitted occurrence.
console.log("TEST 70: Expansion Cost Doesn't Grow With A Series' Age");
{
  const expandMonth = (definition, year, month) => {
    const transactions = {};
    const store = {
      getTransactions: () => transactions,
      getRecurringTransactions: () => [definition],
      getSkippedTransactions: () => ({}),
      isTransactionSkipped: () => false,
      trackDeletedTransaction: () => {},
      saveData: () => {},
      debouncedSave: () => {},
    };
    const manager = new RecurringTransactionManager(store);
    manager.applyRecurringTransactions(year, month);
    return { manager, dates: Object.keys(transactions).sort() };
  };

  // --- correctness: a young and an old series produce the same cadence -----
  // The two anchors must be an exact multiple of 7 days apart, or they simply
  // fall on different weekdays and a difference would mean nothing.
  const weekAnchor = (weeksBack) => {
    const base = new Date(2026, 6, 1, 12, 0, 0); // 1 July 2026
    base.setDate(base.getDate() - weeksBack * 7);
    return Utils.formatDateString(base);
  };
  const weeklyDates = (weeksBack) =>
    expandMonth(
      {
        id: "w", amount: 5, type: "expense", description: "w",
        recurrence: "weekly", startDate: weekAnchor(weeksBack),
      },
      2026, 6 // July 2026
    ).dates.map((d) => d.slice(8));
  const young = weeklyDates(52);   // ~1 year back
  const old = weeklyDates(520);    // ~10 years back, same weekday
  if (young.length === 0) {
    throw new Error("Setup: the weekly series produced no occurrences");
  }
  if (JSON.stringify(young) !== JSON.stringify(old)) {
    throw new Error(
      `a 10-year-old weekly series expands differently from a 1-year-old one: ${old} vs ${young}`
    );
  }

  // --- shape: catching up must not walk every interval --------------------
  // A daily custom series anchored 10 years back would need ~3650 steps to
  // reach the window if it walked; the arithmetic catch-up needs one.
  const definition = {
    id: "c", amount: 5, type: "expense", description: "c",
    recurrence: "custom", customInterval: { value: 1, unit: "days" },
    startDate: "2015-01-05",
  };
  const original = RecurringTransactionManager.prototype.getCustomIntervalDate;
  let calls = 0;
  RecurringTransactionManager.prototype.getCustomIntervalDate = function (...args) {
    calls++;
    return original.apply(this, args);
  };
  let produced;
  try {
    produced = expandMonth(definition, 2026, 6).dates;
  } finally {
    RecurringTransactionManager.prototype.getCustomIntervalDate = original;
  }
  if (produced.length !== 31) {
    throw new Error(`daily custom series produced ${produced.length} days in July, expected 31`);
  }
  // One catch-up call plus one per emitted day, with headroom.
  if (calls > produced.length + 10) {
    throw new Error(
      `expansion walked the whole interval history: ${calls} getCustomIntervalDate calls ` +
        `for ${produced.length} occurrences — the catch-up is stepping again`
    );
  }

  console.log(
    `✅ A 10-year-old series expands identically to a young one, in ${calls} interval computations`
  );
}

// TEST 71: an unrecognized custom-interval UNIT must not hang the expansion.
//
// applyCustomRecurrence guards the interval VALUE (a zero/negative step would
// stall the catch-up loop) but not the unit. getCustomIntervalDate only knows
// days/weeks/months and returns the START date unchanged for anything else, so
// the month-stepped branch — `while (currentDate < startOfMonth)` — never
// advances and the render never returns. The add form's <select> can only emit
// the three known units, but recurring definitions are NOT normalized on the
// way in (unlike debts, which _normalizeDebt coerces), so a hand-edited backup
// or a merged gist carrying "years" is enough to freeze the app on load.
console.log("TEST 71: An Unknown Custom-Interval Unit Skips Instead Of Hanging");
{
  const expandWithUnit = (unit) => {
    const transactions = {};
    const store = {
      getTransactions: () => transactions,
      getRecurringTransactions: () => [
        {
          id: "u",
          amount: 10,
          type: "expense",
          description: "odd unit",
          recurrence: "custom",
          customInterval: { value: 1, unit },
          startDate: "2020-01-01",
        },
      ],
      getSkippedTransactions: () => ({}),
      isTransactionSkipped: () => false,
      trackDeletedTransaction: () => {},
      saveData: () => {},
      debouncedSave: () => {},
    };
    const manager = new RecurringTransactionManager(store);
    // A real hang would never return, so bound the work instead of the wall
    // clock: every step of the stalled loop calls getCustomIntervalDate.
    const original = RecurringTransactionManager.prototype.getCustomIntervalDate;
    let calls = 0;
    RecurringTransactionManager.prototype.getCustomIntervalDate = function (...args) {
      calls++;
      if (calls > 5000) {
        throw new Error(
          `expansion is not advancing: ${calls} interval computations for unit "${unit}"`
        );
      }
      return original.apply(this, args);
    };
    try {
      manager.applyRecurringTransactions(2026, 6);
    } finally {
      RecurringTransactionManager.prototype.getCustomIntervalDate = original;
    }
    return Object.keys(transactions).sort();
  };

  // The known units still expand exactly as before.
  const daily = expandWithUnit("days");
  if (daily.length !== 31) {
    throw new Error(`daily custom series produced ${daily.length} days in July, expected 31`);
  }
  const monthly = expandWithUnit("months");
  if (monthly.length !== 1) {
    throw new Error(`monthly custom series produced ${monthly.length} days in July, expected 1`);
  }

  // The unknown ones are skipped, not walked.
  ["years", "fortnights", "", null, undefined].forEach((unit) => {
    const dates = expandWithUnit(unit);
    if (dates.length !== 0) {
      throw new Error(
        `custom series with unit "${unit}" materialized ${dates.length} occurrence(s); expected none`
      );
    }
  });

  console.log("✅ Unknown custom-interval units are skipped; known ones expand unchanged");
}

// TEST 72: a recurring instance whose series definition is gone must still be
// editable.
//
// editTransaction's "all" scope guards `if (recurringTransaction)` and returns
// false when the definition is missing; the "future" scope read
// `recurringTransaction.recurrence` while assembling the split and threw
// instead, so the whole edit died with a TypeError and the user's change was
// lost. An instance CAN outlive its definition — a cloud merge that keeps a
// modified instance while the other device's tombstone removes the series is
// exactly that shape.
console.log("TEST 72: Editing An Instance Whose Series Is Gone Doesn't Throw");
{
  const store = new TransactionStore();
  store.transactions = {
    "2026-08-10": [
      {
        id: "orphan-1",
        amount: 50,
        type: "expense",
        description: "Ghost bill",
        recurringId: "series-that-no-longer-exists",
        modifiedInstance: true,
        _lastModified: "2026-08-01T00:00:00.000Z",
      },
    ],
  };
  store.recurringTransactions = [];
  const manager = new RecurringTransactionManager(store);

  ["future", "all"].forEach((scope) => {
    let result;
    try {
      result = manager.editTransaction(
        "2026-08-10",
        0,
        { amount: 75, type: "expense", description: "Ghost bill (edited)" },
        scope
      );
    } catch (error) {
      throw new Error(`editTransaction threw for scope "${scope}": ${error.message}`);
    }
    if (result !== true) {
      throw new Error(`editTransaction returned ${result} for scope "${scope}"; expected true`);
    }
  });

  const edited = store.transactions["2026-08-10"][0];
  if (edited.amount !== 75) {
    throw new Error(`orphaned instance kept amount ${edited.amount}; expected the edited 75`);
  }
  if (edited.modifiedInstance !== true) {
    throw new Error("the edited orphan lost its modifiedInstance flag, so it won't persist");
  }
  if (store.recurringTransactions.length !== 0) {
    throw new Error(
      `editing an orphan fabricated ${store.recurringTransactions.length} recurring definition(s)`
    );
  }

  console.log("✅ An orphaned recurring instance edits cleanly under every scope");
}

// TEST 73: one unusable amount must cost only its own row.
//
// roundToCents maps NaN to 0 — a deliberate safety net — but the day's subtotal
// was accumulated as `subtotal + t.amount`, so a row with no usable amount
// turned the whole running sum into NaN and then into 0, discarding every
// EARLIER row on that day. Three income rows of 1000 / (no amount key) / 250
// reported 250. No error, no warning, just a wrong number on the calendar and
// in every balance downstream of it. _repairWalkAmounts skipped the same rows
// because `undefined` short-circuited its guard, so a reload never healed it.
console.log("TEST 73: One Unusable Amount Costs Only Its Own Row");
{
  const badAmounts = [undefined, null, "abc", {}, [], NaN, Infinity, -Infinity];

  // --- read side: the walk contains the damage to the offending row --------
  badAmounts.forEach((bad) => {
    const rows = [
      { type: "income", amount: 1000, description: "good before" },
      { type: "income", amount: bad, description: "bad" },
      { type: "income", amount: 250, description: "good after" },
      { type: "expense", amount: 100, description: "expense good" },
      { type: "expense", amount: bad, description: "expense bad" },
    ];
    // `amount: undefined` still creates the key; delete it so the "missing
    // key entirely" shape is genuinely exercised.
    if (bad === undefined) {
      delete rows[1].amount;
      delete rows[4].amount;
    }
    const store = {
      getTransactions: () => ({ "2026-08-20": rows }),
      getMonthlyBalances: () => ({}),
      getMoveForRecurring: () => null,
    };
    const service = new CalculationService(store, {
      isTransactionSkipped: () => false,
    });
    const totals = service.calculateDailyTotals("2026-08-20");
    if (totals.income !== 1250) {
      throw new Error(
        `amount ${String(bad)} in the middle of a day gave income ${totals.income}; expected 1250`
      );
    }
    if (totals.expense !== 100) {
      throw new Error(
        `amount ${String(bad)} gave expense ${totals.expense}; expected 100`
      );
    }
  });

  // --- write side: the sweep repairs the stored value so it stops recurring -
  {
    const store = new TransactionStore();
    store.transactions = {
      "2026-08-20": [
        { id: "a", type: "income", amount: 1000 },
        { id: "b", type: "income", description: "no amount key" },
        { id: "c", type: "income", amount: null },
      ],
    };
    store.recurringTransactions = [{ id: "r", type: "expense", description: "no amount" }];
    store.monthlyBalances = { "2026-08": { startingBalance: 10 } };
    const repaired = store._repairWalkAmounts();
    if (store.transactions["2026-08-20"][1].amount !== 0) {
      throw new Error("a transaction with no amount key was left unrepaired");
    }
    if (store.recurringTransactions[0].amount !== 0) {
      throw new Error("a recurring definition with no amount key was left unrepaired");
    }
    if (store.transactions["2026-08-20"][0].amount !== 1000) {
      throw new Error("the sweep rewrote a perfectly good amount");
    }
    // monthlyBalances is derived and rebuilt every render; an absent field
    // there is incompleteness, not corruption, and must stay absent.
    if ("endingBalance" in store.monthlyBalances["2026-08"]) {
      throw new Error("the sweep invented an endingBalance on a derived record");
    }
    if (repaired !== 3) {
      throw new Error(`sweep reported ${repaired} repairs; expected 3`);
    }
  }

  console.log("✅ An unusable amount zeroes only itself, and the sweep repairs it on disk");
}

// TEST 74: the reserved-total index must answer exactly what the scan did.
//
// getReservedTotalOnOrBefore is now a prefix-summed index with a binary-search
// lookup instead of a full re-scan of the transactions map per call (the scan
// cost anchors x dataset — quadratic in history length, and the largest single
// cost of a render on a multi-year dataset). An index is only worth having if
// it is exactly right, so pin it against a brute-force reference: same
// skip-awareness, same allocated-expense filter, same per-step cent rounding.
console.log("TEST 74: The Reserved-Total Index Matches A Brute-Force Scan");
{
  // Deterministic PRNG so a failure is reproducible.
  const rng = (seed) => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  const reference = (transactions, skipped, dateString) => {
    let total = 0;
    Object.keys(transactions)
      .sort()
      .forEach((d) => {
        if (d > dateString) return;
        transactions[d].forEach((t) => {
          if (t.type !== "expense" || t.allocated !== true) return;
          if (t.recurringId && (skipped[d] || []).includes(t.recurringId)) return;
          const n = Number(t.amount);
          total = Math.round((total + (Number.isFinite(n) ? n : 0)) * 100) / 100;
        });
      });
    return Math.round(total * 100) / 100;
  };

  let checked = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const rnd = rng(seed);
    const transactions = {};
    const skipped = {};
    const base = new Date(2024, 0, 1);
    for (let i = 0; i < 220; i++) {
      const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
      const key = Utils.formatDateString(d);
      const rows = [];
      const count = Math.floor(rnd() * 3);
      for (let r = 0; r < count; r++) {
        const allocated = rnd() < 0.5;
        const row = {
          // Cent-valued, which is all the app's own forms can produce.
          amount: Math.round(rnd() * 40000) / 100,
          type: rnd() < 0.15 ? "income" : "expense",
          description: `r${i}-${r}`,
        };
        if (allocated && row.type === "expense") {
          row.allocated = true;
          if (rnd() < 0.4) row.recurringId = `series-${r % 3}`;
        }
        rows.push(row);
      }
      if (rows.length) transactions[key] = rows;
      if (rnd() < 0.1) skipped[key] = [`series-${Math.floor(rnd() * 3)}`];
    }

    const service = new CalculationService(
      { getTransactions: () => transactions, getMonthlyBalances: () => ({}) },
      {
        isTransactionSkipped: (date, id) => (skipped[date] || []).includes(id),
      }
    );

    // Query every date in the span plus points outside it on both sides.
    const probes = Object.keys(transactions).sort();
    probes.push("2000-01-01", "2099-12-31");
    probes.forEach((dateString) => {
      const expected = reference(transactions, skipped, dateString);
      const actual = service.getReservedTotalOnOrBefore(dateString);
      if (actual !== expected) {
        throw new Error(
          `seed ${seed} @ ${dateString}: index says ${actual}, scan says ${expected}`
        );
      }
      checked++;
    });

    // The index is cache-generation scoped: a mutation followed by
    // invalidateCache must be visible, or a render would show a stale reserve.
    const firstDate = Object.keys(transactions).sort()[0];
    const lastDate = probes[probes.length - 3];
    const before = service.getReservedTotalOnOrBefore(lastDate);
    (transactions[firstDate] = transactions[firstDate] || []).push({
      amount: 12.34,
      type: "expense",
      description: "late arrival",
      allocated: true,
    });
    service.invalidateCache();
    const after = service.getReservedTotalOnOrBefore(lastDate);
    if (Math.round((after - before) * 100) / 100 !== 12.34) {
      throw new Error(
        `seed ${seed}: the index did not pick up a new reserve after invalidateCache ` +
          `(${before} -> ${after})`
      );
    }
  }

  console.log(`✅ Index and scan agree on ${checked} lookups, and the index invalidates`);
}

// TEST 75: expanding a recurring series must not leave empty date entries.
//
// addRecurringTransactionToDate created transactions[date] = [] BEFORE the two
// allocation guards that `return` — a past auto-close-out bucket, and a
// superseded rolling one — so every skipped occurrence left an empty array
// behind under its date. Those keys are not harmless: updateMonthlyBalances
// derives the month range it walks from the map's KEYS, so an empty entry at an
// old date widens every render's work. They were only ever cleared as a side
// effect of an unrelated full-map loop in _collapseSupersededRollingAllocations,
// which does not run for every dataset — so for anyone without a rolling
// allocation series they simply accumulated.
console.log("TEST 75: Expansion Leaves No Empty Date Entries Behind");
{
  const countEmpty = (transactions) =>
    Object.keys(transactions).filter(
      (d) => Array.isArray(transactions[d]) && transactions[d].length === 0
    );

  // A past-dated auto-close-out allocation series: every occurrence before
  // today is refused, so every one of them used to leave an empty key.
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth() - 4, 5);
  const transactions = {};
  const store = {
    getTransactions: () => transactions,
    getRecurringTransactions: () => [
      {
        id: "closeout",
        amount: 100,
        type: "expense",
        description: "Pinned bucket",
        recurrence: "monthly",
        startDate: Utils.formatDateString(start),
        allocated: true,
        autoCloseout: true,
      },
    ],
    getSkippedTransactions: () => ({}),
    isTransactionSkipped: () => false,
    trackDeletedTransaction: () => {},
    saveData: () => {},
    debouncedSave: () => {},
  };
  const manager = new RecurringTransactionManager(store);
  for (let back = 4; back >= 0; back--) {
    const d = new Date(today.getFullYear(), today.getMonth() - back, 1);
    manager.applyRecurringTransactions(d.getFullYear(), d.getMonth());
  }

  const empties = countEmpty(transactions);
  if (empties.length > 0) {
    throw new Error(
      `expansion left ${empties.length} empty date entr${empties.length === 1 ? "y" : "ies"}: ${empties.join(", ")}`
    );
  }
  // Guard against a vacuous pass: the guards under test must have actually
  // fired, i.e. the past occurrences really were refused.
  const materialized = Object.keys(transactions).length;
  if (materialized > 1) {
    throw new Error(
      `expected at most the current period to materialize, got ${materialized} dates`
    );
  }

  console.log("✅ Refused occurrences leave no empty date keys in the map");
}

// TEST 76: a recurring definition with no usable startDate must not brick the
// calendar.
//
// applyRecurringTransactions gates each series on `startDate <= targetEndOfMonth`.
// Utils.parseDateString returns NULL for a missing or malformed date, and
// `null <= aDate` coerces null to 0 and the date to its timestamp — so the gate
// is always true and every one of the ten apply*Recurrence branches then
// dereferenced the null (getFullYear / getMonth / daysBetween) and threw. That
// throw takes down applyRecurringTransactions, and with it updateMonthlyBalances
// and the whole render: a blank calendar with no way back short of clearing
// storage. Recurring definitions are NOT normalized on the way in from an import
// or a cloud merge (debts are, via _normalizeDebt), so one bad value in a
// restored backup was enough.
console.log("TEST 76: A Recurring Series With No Usable Start Date Is Skipped");
{
  const RECURRENCES = [
    "once", "daily", "weekly", "bi-weekly", "monthly", "semi-monthly",
    "quarterly", "semi-annual", "yearly", "custom",
  ];
  const BAD_DATES = [undefined, null, "", "not-a-date", "2026-13", 20260101, {}, []];

  RECURRENCES.forEach((recurrence) => {
    BAD_DATES.forEach((startDate) => {
      const transactions = {};
      const definition = {
        id: `bad-${recurrence}`,
        amount: 25,
        type: "expense",
        description: "Broken series",
        recurrence,
        startDate,
      };
      if (recurrence === "custom") {
        definition.customInterval = { value: 1, unit: "months" };
      }
      if (recurrence === "semi-monthly") {
        definition.semiMonthlyDays = [1, 15];
      }
      // A good series alongside it: the bad one must not take the good one down.
      const good = {
        id: "good",
        amount: 40,
        type: "expense",
        description: "Working series",
        recurrence: "monthly",
        startDate: "2026-08-03",
      };
      const store = {
        getTransactions: () => transactions,
        getRecurringTransactions: () => [definition, good],
        getSkippedTransactions: () => ({}),
        isTransactionSkipped: () => false,
        trackDeletedTransaction: () => {},
        saveData: () => {},
        debouncedSave: () => {},
      };
      const manager = new RecurringTransactionManager(store);
      try {
        manager.applyRecurringTransactions(2026, 7); // August 2026
      } catch (error) {
        throw new Error(
          `recurrence "${recurrence}" with startDate ${JSON.stringify(startDate)} threw: ${error.message}`
        );
      }
      const rows = Object.values(transactions).flat();
      if (rows.some((t) => t.recurringId === definition.id)) {
        throw new Error(
          `recurrence "${recurrence}" with startDate ${JSON.stringify(startDate)} materialized an occurrence`
        );
      }
      if (!rows.some((t) => t.recurringId === "good")) {
        throw new Error(
          `the healthy series stopped expanding alongside a broken "${recurrence}" one`
        );
      }
    });
  });

  // The sibling path: countOccurrencesBefore walks the same schedules.
  const manager = new RecurringTransactionManager({
    getTransactions: () => ({}),
    getRecurringTransactions: () => [],
    getSkippedTransactions: () => ({}),
    isTransactionSkipped: () => false,
  });
  RECURRENCES.forEach((recurrence) => {
    BAD_DATES.forEach((startDate) => {
      const count = manager.countOccurrencesBefore(
        { recurrence, startDate, customInterval: { value: 1, unit: "days" } },
        Utils.parseDateString("2026-08-20")
      );
      if (count !== 0) {
        throw new Error(
          `countOccurrencesBefore returned ${count} for an unusable startDate (${recurrence})`
        );
      }
    });
  });

  console.log(
    `✅ ${RECURRENCES.length * BAD_DATES.length} broken series skipped cleanly; healthy ones unaffected`
  );
}

// TEST 77: one malformed collection must not reject an entire import.
//
// importData read its collections with `x || []` / `x || {}`, which only
// catches null and undefined. A truncated write or a hand edit that leaves
// `"debts": 0` in an otherwise good backup threw inside .map, landed in
// importData's catch, restored the pre-import backup and reported "Invalid file
// format" — the user lost the WHOLE restore over one bad key. loadData's rule
// for exactly the same data is the opposite: treat an unusable shape as missing,
// keep the empty default, warn, and carry on. This pins the two to that rule.
console.log("TEST 77: A Malformed Collection Doesn't Reject The Whole Import");
{
  const goodPayload = () => ({
    transactions: {
      "2026-08-10": [
        { id: "keep-me", amount: 42.5, type: "expense", description: "Real row", _lastModified: "2026-08-01T00:00:00.000Z" },
      ],
    },
    monthlyBalances: {},
    recurringTransactions: [
      { id: "rt-keep", amount: 10, type: "expense", description: "Series", recurrence: "monthly", startDate: "2026-08-01" },
    ],
    debts: [{ id: "d1", name: "Card", balance: 100, minPayment: 10 }],
    cashInfusions: [{ id: "c1", name: "Refund", amount: 50, date: "2026-09-01" }],
    skippedTransactions: {},
    movedTransactions: {},
    monthlyNotes: { "2026-08": { text: "note" } },
    debtSnowballSettings: { dailyFloor: 5 },
    lastUpdated: "2026-08-01T00:00:00.000Z",
  });

  const JUNK = [0, 1, "", "text", true, [], {}, null];
  const COLLECTIONS = [
    "debts", "cashInfusions",
    "skippedTransactions", "movedTransactions", "monthlyNotes",
  ];

  COLLECTIONS.forEach((key) => {
    JUNK.forEach((junk) => {
      const store = new TransactionStore();
      const payload = goodPayload();
      payload[key] = junk;
      const ok = store.importData(payload);
      if (!ok) {
        throw new Error(
          `import rejected outright because "${key}" was ${JSON.stringify(junk)}`
        );
      }
      // Everything else must have survived.
      const rows = Object.values(store.transactions).flat();
      if (!rows.some((t) => t.description === "Real row")) {
        throw new Error(`transactions were lost when "${key}" was ${JSON.stringify(junk)}`);
      }
      if (!store.recurringTransactions.some((rt) => rt.id === "rt-keep")) {
        throw new Error(`recurring definitions were lost when "${key}" was ${JSON.stringify(junk)}`);
      }
      // And the malformed one degraded to the empty default, not to junk.
      const landed = store[key];
      const expectArray = ["debts", "cashInfusions"].includes(key);
      const usable = expectArray
        ? Array.isArray(landed)
        : landed && typeof landed === "object" && !Array.isArray(landed);
      if (!usable) {
        throw new Error(
          `"${key}" landed as ${JSON.stringify(landed)} after importing ${JSON.stringify(junk)}`
        );
      }
    });
  });

  // A per-day value that isn't a list is dropped, and its siblings survive.
  {
    const store = new TransactionStore();
    const payload = goodPayload();
    payload.transactions["2026-08-11"] = 7;
    payload.transactions["2026-08-12"] = [null, 5, { id: "ok", amount: 1, type: "expense" }];
    if (!store.importData(payload)) {
      throw new Error("import rejected a payload with one unusable day");
    }
    if (store.transactions["2026-08-11"] !== undefined) {
      throw new Error("a non-list day survived the import");
    }
    const day12 = store.transactions["2026-08-12"] || [];
    if (day12.length !== 1 || day12[0].id !== "ok") {
      throw new Error(`unusable rows were not pruned from a day: ${JSON.stringify(day12)}`);
    }
    if (!Object.values(store.transactions).flat().some((t) => t.description === "Real row")) {
      throw new Error("a good day was lost alongside a bad one");
    }
  }

  console.log(
    `✅ ${COLLECTIONS.length * JUNK.length} malformed collections degraded instead of failing the restore`
  );
}

// TEST 78: the reserve index must not survive a mid-walk expansion.
//
// walkDays({ ensureRecurringExpansion: true }) materializes each month as it
// crosses it — and expanding a month can create recurring ALLOCATION instances,
// which are exactly what the reserve index sums. An index built at the first
// anchor and reused at a later one therefore reads a reserve total computed
// before the later month existed. That is not an abstract staleness: the anchor
// resets the running balance to `entered − reserved`, so a missing reserve puts
// the balance permanently too HIGH from that day on, with nothing to show for
// it. (Before the index existed, an unseen date was rescanned from scratch, so
// this could not happen.) calculateMinimum's forward leg is exactly this walk.
console.log("TEST 78: A Mid-Walk Expansion Drops The Stale Reserve Index");
{
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  const firstOf = (offset) => Utils.formatDateString(new Date(y, m + offset, 1));

  const RESERVE = 300;
  const store = new TransactionStore();
  store.recurringTransactions = [
    {
      id: "alloc",
      amount: RESERVE,
      type: "expense",
      description: "Monthly reserve",
      recurrence: "monthly",
      startDate: firstOf(-2),
      allocated: true,
      autoCloseout: true,
      _lastModified: "2020-01-01T00:00:00.000Z",
    },
  ];
  const earlyAnchor = Utils.formatDateString(new Date(y, m, 5));
  const lateAnchor = Utils.formatDateString(new Date(y, m + 2, 20));
  store.transactions = {
    [earlyAnchor]: [
      { id: "a1", amount: 5000, type: "balance", description: "EB", _lastModified: "2020-01-01T00:00:00.000Z" },
    ],
    [lateAnchor]: [
      { id: "a2", amount: 7000, type: "balance", description: "EB", _lastModified: "2020-01-01T00:00:00.000Z" },
    ],
  };

  const manager = new RecurringTransactionManager(store);
  const service = new CalculationService(store, manager);

  const anchors = [];
  service.walkDays(
    Utils.formatDateString(new Date(y, m, 1)),
    Utils.formatDateString(new Date(y, m + 3, 0)),
    {
      seedBalance: 0,
      ensureRecurringExpansion: true,
      onDay: (r) => {
        if (r.isAnchor) {
          anchors.push({
            date: r.dateString,
            reserved: r.reservedOnOrBefore,
            balance: r.balance,
          });
        }
      },
    }
  );

  if (anchors.length !== 2) {
    throw new Error(`Setup: expected 2 anchors in the walk, saw ${anchors.length}`);
  }
  // The later anchor sits after at least two materialized reserve instances
  // (this month's and next month's), so its reserve total must be non-zero and
  // the balance must be the entered figure minus it.
  const late = anchors[1];
  if (!(late.reserved >= RESERVE)) {
    throw new Error(
      `the later anchor saw reserved=${late.reserved}; the index went stale across the ` +
        `expansion that created those buckets (expected at least ${RESERVE})`
    );
  }
  if (service.roundToCents(late.balance) !== service.roundToCents(7000 - late.reserved)) {
    throw new Error(
      `anchor balance ${late.balance} does not equal entered 7000 − reserved ${late.reserved}`
    );
  }
  // And a fresh service walking the SAME (now fully expanded) data must agree —
  // i.e. the incremental walk matched the all-at-once answer.
  const fresh = new CalculationService(store, manager);
  const freshReserved = fresh.getReservedTotalOnOrBefore(lateAnchor);
  if (freshReserved !== late.reserved) {
    throw new Error(
      `incremental walk saw reserved=${late.reserved}, a fresh scan says ${freshReserved}`
    );
  }

  // The snowball projection expands months lazily too (getDayFlow) and reads
  // reserves at anchor days, so it owes the same contract. It reaches this
  // state whenever store.monthlyBalances is already populated — which is the
  // NORMAL case, because loadData restores that map from localStorage, so
  // calculateMonthlySummary finds the month present and skips the
  // updateMonthlyBalances call that would otherwise pre-expand everything.
  {
    const store2 = new TransactionStore();
    store2.recurringTransactions = [
      {
        id: "alloc2", amount: 250, type: "expense", description: "Reserve",
        recurrence: "monthly",
        startDate: Utils.formatDateString(new Date(y, m - 1, 2)),
        allocated: true, autoCloseout: true,
        _lastModified: "2020-01-01T00:00:00.000Z",
      },
      {
        id: "pay2", amount: 3000, type: "income", description: "Pay",
        recurrence: "monthly",
        startDate: Utils.formatDateString(new Date(y, m - 1, 1)),
        _lastModified: "2020-01-01T00:00:00.000Z",
      },
    ];
    // TWO anchors, and the near one matters: it forces the index to be built
    // EARLY in the walk, before getDayFlow has expanded the far anchor's month.
    // With only the far anchor the index happens to be built after its own
    // month is expanded, and the check passes whether or not the fix is there.
    const nearAnchor = Utils.formatDateString(
      new Date(y, m, Math.min(today.getDate() + 2, 27))
    );
    const farAnchor = Utils.formatDateString(new Date(y, m + 2, 15));
    store2.transactions = {
      [nearAnchor]: [
        { id: "na", amount: 9000, type: "balance", description: "EB", _lastModified: "2020-01-01T00:00:00.000Z" },
      ],
      [farAnchor]: [
        { id: "fa", amount: 9000, type: "balance", description: "EB", _lastModified: "2020-01-01T00:00:00.000Z" },
      ],
    };
    store2.debts = [
      store2._normalizeDebt({
        id: "pd", name: "Card", balance: 800, minPayment: 40, dueDay: 10,
        recurrence: "monthly", interestRate: 10,
        dueStartDate: Utils.formatDateString(new Date(y, m, 10)),
      }),
    ];
    store2.debtSnowballSettings = { dailyFloor: 100, extraPaymentStartMonth: "", autoGenerate: true };
    // Prime monthlyBalances exactly as a load would, so nothing pre-expands.
    for (let k = -2; k <= 8; k++) {
      const d = new Date(y, m + k, 1);
      store2.monthlyBalances[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`] =
        { startingBalance: 0, endingBalance: 0 };
    }

    const manager2 = new RecurringTransactionManager(store2);
    const service2 = new CalculationService(store2, manager2);
    const seen = {};
    const realLookup = service2.getReservedTotalOnOrBefore.bind(service2);
    service2.getReservedTotalOnOrBefore = (d) => {
      const v = realLookup(d);
      if (!(d in seen)) seen[d] = v;
      return v;
    };
    const snowball = new DebtSnowballUI(store2, manager2, () => {}, service2);
    snowball.ensureMinimumPaymentRecurring(store2.debts[0]);
    snowball.calculateSnowballProjection(y, m, true, {
      captureThroughIndex: y * 12 + m + 6,
    });

    if (!(farAnchor in seen)) {
      throw new Error("Setup: the projection never read a reserve at the far anchor");
    }
    // Two reserve buckets exist on/before that anchor (this month's and the
    // next). A stale index reports 0.
    const fresh2 = new CalculationService(store2, manager2);
    const expected = fresh2.getReservedTotalOnOrBefore(farAnchor);
    if (expected <= 0) {
      throw new Error(`Setup: expected a non-zero reserve at ${farAnchor}, got ${expected}`);
    }
    if (seen[farAnchor] !== expected) {
      throw new Error(
        `the projection read reserved=${seen[farAnchor]} at ${farAnchor}; a fresh scan says ` +
          `${expected} — getDayFlow's expansion left the index stale, so the projected ` +
          `checking balance (and the floor check that decides payoffs) reads high`
      );
    }
  }

  console.log(
    `✅ The later anchor reserved $${late.reserved} across a mid-walk expansion; the projection agrees too`
  );
}

// TEST 79: parseDateString must never hand back an Invalid Date.
//
// Its guard was `isNaN(year) || isNaN(month) || isNaN(day)` — and
// isNaN(Infinity) is FALSE. So "1e999-01-01" (or "Infinity-1-1", or a year past
// the Date range like "1e309-01-01") produced `new Date(Infinity, ...)`: an
// Invalid Date, which is TRUTHY. Every `if (!date) return` in the app therefore
// waved it through, and Utils.formatDateString turned it into the literal
// string "NaN-NaN-NaN" — which then became a KEY in the transactions map, where
// it would sit forever. Dates arrive unvalidated from imports and cloud merges,
// which is exactly why this function documents a null return.
console.log("TEST 79: parseDateString Returns Null, Never An Invalid Date");
{
  const NON_FINITE = [
    "1e999-01-01", "Infinity-01-01", "-Infinity-1-1",
    "2026-1e999-01", "2026-01-1e999", "1e309-01-01",
  ];
  NON_FINITE.forEach((input) => {
    const out = Utils.parseDateString(input);
    if (out !== null) {
      const kind = out instanceof Date && isNaN(out.getTime()) ? "an Invalid Date" : String(out);
      throw new Error(`parseDateString(${JSON.stringify(input)}) returned ${kind}; expected null`);
    }
  });

  // Nothing that already worked may change.
  const UNCHANGED = {
    "2026-08-20": "2026-08-20",
    "2026-8-2": "2026-08-02",
    "2026-08-20T00:00": "2026-08-20",   // ISO date-time tolerance
    "2026-02-29": "2026-03-01",         // 2026 is not a leap year; JS rolls over
    "2024-02-29": "2024-02-29",         // 2024 is
    "2026-12-31": "2026-12-31",
  };
  Object.keys(UNCHANGED).forEach((input) => {
    const out = Utils.parseDateString(input);
    if (!out) {
      throw new Error(`parseDateString(${JSON.stringify(input)}) regressed to null`);
    }
    const got = Utils.formatDateString(out);
    if (got !== UNCHANGED[input]) {
      throw new Error(
        `parseDateString(${JSON.stringify(input)}) gave ${got}, expected ${UNCHANGED[input]}`
      );
    }
  });

  // The empty/garbage cases still return null.
  [null, undefined, "", "abc", 42, {}].forEach((input) => {
    if (Utils.parseDateString(input) !== null) {
      throw new Error(`parseDateString(${JSON.stringify(input)}) should be null`);
    }
  });

  // The consequence the fix exists to prevent: expansion must not key the
  // transactions map on "NaN-NaN-NaN".
  {
    const transactions = {};
    const store = {
      getTransactions: () => transactions,
      getRecurringTransactions: () => [
        {
          id: "inf",
          amount: 10,
          type: "expense",
          description: "Infinite start",
          recurrence: "monthly",
          startDate: "1e999-01-01",
        },
      ],
      getSkippedTransactions: () => ({}),
      isTransactionSkipped: () => false,
      trackDeletedTransaction: () => {},
      saveData: () => {},
      debouncedSave: () => {},
    };
    const manager = new RecurringTransactionManager(store);
    manager.applyRecurringTransactions(2026, 7);
    const keys = Object.keys(transactions);
    if (keys.some((k) => k.includes("NaN"))) {
      throw new Error(`expansion produced a NaN-keyed date: ${keys.join(", ")}`);
    }
    if (keys.length !== 0) {
      throw new Error(`a series with a non-finite start date materialized ${keys.length} date(s)`);
    }
  }

  console.log(
    `✅ ${NON_FINITE.length} non-finite date strings return null; valid dates unchanged`
  );
}

// TEST 80: every cross-file call must resolve, and every file must load in
// index.html's order.
//
// This app has no build step and no type checker, so a method that is renamed
// or moved between a class and one of its prototype companions still parses
// fine — it fails only when a user happens to reach that call. The components
// call each other constantly (app wires eleven of them together, the menu
// markup calls into four by name, index.html has inline onclick handlers), and
// none of those edges is checked by anything else.
//
// Loads every source into its OWN vm context in index.html's exact order, which
// also proves the load order itself: a file referencing a class declared later
// throws right here.
console.log("TEST 80: Every Cross-File Call Resolves");
{
  const vmModule = require("vm");
  const indexHtml = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  const order = [...indexHtml.matchAll(/<script src="(js\/[^"]+)"><\/script>/g)].map((m) => m[1]);
  if (order.length < 20) {
    throw new Error(`Setup: only found ${order.length} script tags in index.html`);
  }

  const stubEl = () => ({
    style: {}, value: "", textContent: "", innerHTML: "", dataset: {}, options: { length: 0 },
    checked: false, hidden: false, disabled: false,
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    appendChild() {}, removeChild() {}, insertBefore() {}, remove() {},
    addEventListener() {}, removeEventListener() {}, focus() {}, blur() {},
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, contains: () => false,
    classList: { add() {}, remove() {}, contains: () => false, toggle() {} },
    getBoundingClientRect: () => ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }),
    scrollIntoView() {}, parentElement: null, parentNode: { insertBefore() {} },
    children: [], childNodes: [], cloneNode() { return stubEl(); },
  });
  const mem = {
    _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; },
    setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; }, clear() { this._d = {}; },
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    Date, Math, Number, JSON, Set, Map, isNaN, parseInt, parseFloat,
    Object, Array, String, Boolean, Infinity, RegExp, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage: mem, crypto: require("crypto").webcrypto,
    TextEncoder, TextDecoder, Uint8Array, ArrayBuffer,
    btoa: (x) => Buffer.from(x, "binary").toString("base64"),
    atob: (x) => Buffer.from(x, "base64").toString("binary"),
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({}), text: async () => "" }),
    navigator: { onLine: true },
    history: { pushState() {}, back() {}, state: null },
    IntersectionObserver: function () { return { observe() {}, disconnect() {} }; },
    Node: { TEXT_NODE: 3 },
    URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} },
    Blob: function () {}, FileReader: function () { this.readAsText = () => {}; },
    PublicKeyCredential: undefined,
    document: {
      getElementById: () => stubEl(), querySelector: () => stubEl(), querySelectorAll: () => [],
      createElement: () => stubEl(), createTextNode: () => stubEl(), body: stubEl(),
      addEventListener() {}, removeEventListener() {}, activeElement: null, contains: () => false,
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  vmModule.createContext(sandbox);
  order.forEach((rel) => {
    try {
      vmModule.runInContext(fs.readFileSync(path.join(__dirname, "..", rel), "utf8"), sandbox);
    } catch (error) {
      throw new Error(`${rel} failed to load in index.html order: ${error.message}`);
    }
  });

  vmModule.runInContext(
    `globalThis.__c = { TransactionStore, RecurringTransactionManager, CalculationService,
       TransactionUI, CalendarUI, SearchUI, BankReconcileUI, DebtSnowballUI,
       CloudSync, PinProtection, CashflowApp };
     globalThis.__u = Utils; globalThis.__m = ModalManager;`,
    sandbox
  );

  // Which class each field name refers to, so `this.<field>.<method>()` resolves.
  const FIELD = {
    store: "TransactionStore", recurringManager: "RecurringTransactionManager",
    calculationService: "CalculationService", transactionUI: "TransactionUI",
    calendarUI: "CalendarUI", searchUI: "SearchUI", bankReconcile: "BankReconcileUI",
    debtSnowball: "DebtSnowballUI", debtSnowballUI: "DebtSnowballUI",
    cloudSync: "CloudSync",
    pinProtection: "PinProtection", app: "CashflowApp",
  };
  const membersOf = (ctor) => {
    const out = new Set();
    let proto = ctor.prototype;
    while (proto && proto !== Object.prototype) {
      Object.getOwnPropertyNames(proto).forEach((k) => out.add(k));
      proto = Object.getPrototypeOf(proto);
    }
    return out;
  };
  const members = {};
  Object.keys(sandbox.__c).forEach((k) => { members[k] = membersOf(sandbox.__c[k]); });
  const utilsMembers = new Set(Object.keys(sandbox.__u));
  const modalMembers = new Set(Object.keys(sandbox.__m));

  const unresolved = [];
  let resolved = 0;
  order.forEach((rel) => {
    // In the store companions `this.debts` / `.cashInfusions` are DATA arrays;
    // skip them should a UI component ever share one of those names.
    const isStore = /transaction-store/.test(rel);
    const lines = fs.readFileSync(path.join(__dirname, "..", rel), "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      [/this\.(\w+)\.(\w+)\s*\(/g, /window\.app\.(\w+)\.(\w+)\s*\(/g].forEach((re) => {
        let m;
        while ((m = re.exec(line))) {
          const field = m[1], method = m[2];
          if (isStore && ["debts", "cashInfusions"].includes(field)) continue;
          const cls = FIELD[field];
          if (!cls) continue;
          resolved++;
          if (!members[cls].has(method)) {
            unresolved.push(`${rel}:${i + 1} this.${field}.${method}() — ${cls} has no such method`);
          }
        }
      });
      let m;
      const ure = /\bUtils\.(\w+)\s*\(/g;
      while ((m = ure.exec(line))) {
        resolved++;
        if (!utilsMembers.has(m[1])) unresolved.push(`${rel}:${i + 1} Utils.${m[1]}() is not defined`);
      }
      const mre = /\bModalManager\.(\w+)\s*\(/g;
      while ((m = mre.exec(line))) {
        resolved++;
        if (!modalMembers.has(m[1])) unresolved.push(`${rel}:${i + 1} ModalManager.${m[1]}() is not defined`);
      }
    });
  });

  // The inline handlers in index.html and in the menu markup CalendarUI builds
  // are the easiest of all to break: they are strings, so nothing checks them.
  const handlerSources = [
    ["index.html", [...indexHtml.matchAll(/on\w+="([^"]+)"/g)].map((m) => m[1])],
    ["calendar-ui menu markup",
      [...fs.readFileSync(path.join(__dirname, "../js/calendar-ui.js"), "utf8")
        .matchAll(/onclick="([^"]+)"/g)].map((m) => m[1])],
  ];
  handlerSources.forEach(([label, snippets]) => {
    snippets.forEach((code) => {
      let m;
      const re = /\bapp\.(\w+)\.(\w+)\s*\(/g;
      while ((m = re.exec(code))) {
        const cls = FIELD[m[1]];
        if (!cls) continue;
        resolved++;
        if (!members[cls].has(m[2])) unresolved.push(`${label}: app.${m[1]}.${m[2]}() — ${cls} has no such method`);
      }
      const re2 = /\bapp\.(\w+)\s*\(/g;
      while ((m = re2.exec(code))) {
        if (FIELD[m[1]]) continue;
        resolved++;
        if (!members.CashflowApp.has(m[1])) unresolved.push(`${label}: app.${m[1]}() — CashflowApp has no such method`);
      }
      const re3 = /\bpinProtection\.(\w+)\s*\(/g;
      while ((m = re3.exec(code))) {
        resolved++;
        if (!members.PinProtection.has(m[1])) unresolved.push(`${label}: pinProtection.${m[1]}() — PinProtection has no such method`);
      }
    });
  });

  if (unresolved.length) {
    throw new Error(
      `${unresolved.length} cross-file call(s) do not resolve:\n  ` + unresolved.slice(0, 10).join("\n  ")
    );
  }
  // Vacuity guard: if the regexes stop matching, this test proves nothing.
  if (resolved < 400) {
    throw new Error(`only ${resolved} cross-file calls were checked; the scan is not finding them`);
  }

  console.log(`✅ ${order.length} files load in order; ${resolved} cross-file calls all resolve`);
}

// TEST 81: the two harness Utils stubs must BEHAVE like the real Utils.
//
// Both vm harnesses hand-stub Utils (they load no DOM). TEST 69 already checks
// that the stubs are not MISSING anything the loaded sources call — but a stub
// that exists and quietly disagrees is worse than a missing one: every test
// using it then proves something about the harness rather than about the app.
// This had already happened twice. isLastCalendarDayOfMonth was reimplemented
// independently in both stubs and disagreed with js/utils.js on malformed
// input; and verify-walk-parity's escapeHtml was `String(str)` — an identity
// function that did no escaping at all, so any future check on markup-building
// code would have passed while the real code escaped nothing.
console.log("TEST 81: The Harness Utils Stubs Match The Real Utils");
{
  const vmModule = require("vm");
  const realCtx = {
    console: { log() {}, warn() {}, error() {} },
    Date, Math, Number, JSON, isNaN, parseInt, parseFloat, Object, Array, String, Infinity, RegExp,
    setTimeout, Node: { TEXT_NODE: 3 },
    document: {
      getElementById: () => null, querySelectorAll: () => [],
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {} }),
      body: { appendChild() {}, childNodes: [] },
    },
    window: {},
  };
  realCtx.globalThis = realCtx;
  vmModule.createContext(realCtx);
  vmModule.runInContext(
    fs.readFileSync(path.join(__dirname, "../js/utils.js"), "utf8") + "\n;globalThis.__REAL = Utils;",
    realCtx
  );
  const realUtils = realCtx.__REAL;

  const loadStub = (harness) => {
    const src = fs.readFileSync(path.join(__dirname, harness), "utf8");
    const at = src.indexOf("global.Utils");
    if (at === -1) throw new Error(`${harness} no longer defines a Utils stub`);
    const open = src.indexOf("{", src.indexOf("=", at));
    let depth = 0, end = -1;
    for (let i = open; i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") { depth--; if (depth === 0) { end = i; break; } }
    }
    if (end === -1) throw new Error(`${harness}: could not delimit the Utils stub`);
    const helper = (src.match(/function __parseDateStringStub[\s\S]*?\n\}/) || [""])[0];
    const ctx = { console, Date, Math, Number, JSON, isNaN, parseInt, parseFloat, Object, Array, String, Infinity, RegExp, setTimeout };
    ctx.globalThis = ctx;
    vmModule.createContext(ctx);
    vmModule.runInContext(`${helper}\nglobalThis.__STUB = ${src.slice(open, end + 1)};`, ctx);
    return ctx.__STUB;
  };

  const DATE_STRINGS = [
    "2026-08-20", "2026-8-2", "", null, undefined, "abc", "----", "2026-13-45",
    "1e999-01-01", "Infinity-01-01", "2026-1e999-01", "1e309-01-01",
    "2026-08-20T00:00", "2024-02-29", "2026-02-29", "0-0-0", "-1-1",
    "2026-12-31", "2025-01-01", "2026-01-31", "2026-04-30", 42, {},
  ];
  const DATES = [
    new Date(2026, 7, 20, 12, 0, 0), new Date(2024, 1, 29, 12, 0, 0),
    new Date(2026, 0, 1, 12, 0, 0), new Date(2026, 11, 31, 12, 0, 0),
  ];
  const AMOUNTS = [
    0, 1, -1, 1234.5, 1234.567, -0.004, 1e6, NaN, Infinity, null, undefined, "12.3",
    // NEGATIVE ZERO. The balance walk rounds with Math.round(x * 100) / 100, and
    // a day that lands exactly on zero by subtraction gets there through a tiny
    // negative float (0.01 + 0.06 - 0.07 is one), which rounds to -0.
    // toLocaleString is the only formatter that renders that as "-0.00".
    -0, Math.round((0.01 + 0.06 - 0.07) * 100) / 100,
  ];
  const HTML = ["<b>", "a&b", '"q"', "'s'", "plain", "", "<script>alert(1)</script>", "café ☕"];

  const shape = (v) =>
    v instanceof Date ? (isNaN(v.getTime()) ? "InvalidDate" : v.toISOString()) : JSON.stringify(v);

  const divergences = [];
  let compared = 0;
  ["verify-logic.js", "verify-walk-parity.js"].forEach((harness) => {
    const stub = loadStub(harness);
    const compare = (name, inputs) => {
      if (typeof stub[name] !== "function") return;
      inputs.forEach((input) => {
        compared++;
        const a = shape(realUtils[name](input));
        const b = shape(stub[name](input));
        if (a !== b) {
          divergences.push(`${harness} ${name}(${JSON.stringify(input)}): real=${a} stub=${b}`);
        }
      });
    };
    compare("parseDateString", DATE_STRINGS);
    compare("isLastCalendarDayOfMonth", DATE_STRINGS);
    compare("formatDateString", DATES);
    compare("formatAmount", AMOUNTS);
    compare("escapeHtml", HTML);
  });

  if (divergences.length) {
    throw new Error(
      `${divergences.length} stub/real divergence(s):\n  ` + divergences.slice(0, 8).join("\n  ")
    );
  }
  if (compared < 100) {
    throw new Error(`only ${compared} stub comparisons ran; the stub extraction is not finding the methods`);
  }

  // Agreement is not correctness: both sides could be wrong together. Money
  // formatting has exactly one absolute rule — a zero never wears a minus sign.
  [-0, 0, -0.004, 0.01 + 0.06 - 0.07, Math.round((0.01 + 0.06 - 0.07) * 100) / 100].forEach((zero) => {
    const shown = realUtils.formatAmount(zero);
    if (shown !== "0.00") {
      throw new Error(
        `formatAmount rendered a zero balance as "${shown}" — a zero must never show a minus sign`
      );
    }
  });
  // ...and a genuinely negative amount must still keep its sign.
  if (realUtils.formatAmount(-12.34) !== "-12.34") {
    throw new Error("formatAmount dropped the sign from a real negative amount");
  }

  console.log(`✅ Both stubs agree with the real Utils across ${compared} comparisons, and zero never shows a minus`);
}

// TEST 82: editing a debt's due date must not leave phantom minimum payments.
//
// ensureSnowballPaymentsForHorizon ran cleanupOrphanedDebtMinimums FIRST, then
// projected, then tightened each minimum series' endDate to its projected
// payoff. The sweep therefore ran against the OLD window: every instance the
// tightening put out of window survived, because nothing else removes them.
// After a due-date edit the calendar showed six $60 minimums beyond the debt's
// payoff — $360 of spending that does not exist, depressing every balance after
// it — until the user happened to trigger a second render. Real money, wrong,
// with no error.
console.log("TEST 82: A Due-Date Edit Leaves No Minimums Past The Payoff");
{
  // Pinned to a mid-month day. The debt clears tomorrow, so the only minimum
  // this setup materializes is the zeroed first due date (today + 3); when
  // that crossed into the next month it was never built, and the vacuity
  // guard failed on every run from the 29th of a 31-day month (or the 28th
  // of a 30-day one) through month end.
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 14, 12, 0, 0);
  global.Date = class extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  };
  try {
  const today = new Date();
  const dayOffset = (o) =>
    Utils.formatDateString(new Date(today.getFullYear(), today.getMonth(), today.getDate() + o));

  const store = new TransactionStore();
  store.transactions = {
    [dayOffset(-1)]: [
      { id: "anchor", amount: 6000, type: "balance", description: "EB", _lastModified: "2026-01-01T00:00:00.000Z" },
    ],
  };
  store.recurringTransactions = [
    { id: "pay", amount: 3200, type: "income", description: "Pay", recurrence: "monthly", startDate: dayOffset(-40), _lastModified: "2026-01-01T00:00:00.000Z" },
  ];
  const manager = new RecurringTransactionManager(store);
  const service = new CalculationService(store, manager);
  const snowball = new DebtSnowballUI(store, manager, () => {}, service);

  const debtId = store.addDebt({
    name: "Card", balance: 1800, minPayment: 60, dueDay: 22,
    recurrence: "monthly", interestRate: 18, dueStartDate: dayOffset(3),
  });
  snowball.ensureMinimumPaymentRecurring(store.getDebts().find((d) => d.id === debtId));
  store.setDebtSnowballSettings({ dailyFloor: 100, extraPaymentStartMonth: "", autoGenerate: true });

  const beyondPayoff = () => {
    const debt = store.getDebts().find((d) => d.id === debtId);
    const series = store.getRecurringTransactions().find((r) => r.id === (debt && debt.minRecurringId));
    if (!series || !series.endDate) return [];
    const out = [];
    const transactions = store.getTransactions();
    Object.keys(transactions).forEach((date) => {
      transactions[date].forEach((t) => {
        if (t.debtRole !== "minimum" || t.debtId !== debtId) return;
        const occurrence = t.originalDate || date;
        if (occurrence > series.endDate) out.push(`${occurrence} ($${t.amount})`);
      });
    });
    return out;
  };

  const minimumCount = () =>
    Object.values(store.getTransactions())
      .flat()
      .filter((t) => t.debtRole === "minimum" && t.debtId === debtId).length;

  // Settle into a steady state across a few months, as navigating does.
  for (let k = 0; k < 4; k++) {
    const month = new Date(today.getFullYear(), today.getMonth() + k, 1);
    snowball.ensureSnowballPaymentsForHorizon(month.getFullYear(), month.getMonth());
  }
  if (beyondPayoff().length) {
    throw new Error(`Setup: already stale before the edit: ${beyondPayoff().join(", ")}`);
  }
  // Vacuity guard, taken BEFORE the edit: there must be materialized minimums
  // for the edit to be able to strand. (Afterwards the correct count can
  // legitimately be zero — the projection may clear the debt before the first
  // minimum of the new schedule is even due.)
  const beforeEdit = minimumCount();
  if (beforeEdit === 0) {
    throw new Error("Setup: no minimum payments were materialized before the edit");
  }

  // Edit the due date exactly as saveDebt does, then render ONCE.
  store.updateDebt(debtId, { dueDay: 5, dueStartDate: dayOffset(35) });
  snowball.ensureMinimumPaymentRecurring(store.getDebts().find((d) => d.id === debtId));
  manager.invalidateCache();
  snowball.ensureSnowballPaymentsForHorizon(today.getFullYear(), today.getMonth());

  const stale = beyondPayoff();
  if (stale.length) {
    throw new Error(
      `${stale.length} minimum payment(s) survive past the series' endDate after ONE render: ` +
        stale.slice(0, 4).join(", ")
    );
  }

  // The edit must actually have produced a bounded window, or the sweep had
  // nothing to enforce and this proves nothing.
  const debt = store.getDebts().find((d) => d.id === debtId);
  const series = store.getRecurringTransactions().find((r) => r.id === debt.minRecurringId);
  if (!series || !series.endDate) {
    throw new Error("Setup: the minimum series has no endDate, so no window was tightened");
  }

  console.log(
    `✅ ${beforeEdit} minimums before the edit, ${minimumCount()} after, none past the ${series.endDate} payoff`
  );
  store.cancelPendingSave();
  } finally {
    global.Date = RealDate;
  }
}

// TEST 83: expansion and cleanup must agree on which date the endDate bounds.
//
// The recurrence expansion filters on the ADJUSTED LANDING date
// (`targetDate <= endDate`), and computeMinimumPaymentEndDate writes a landing
// date there on purpose ("anchored to its real, possibly adjusted, date") so
// the payment that CLEARS a debt is retained. cleanupOrphanedDebtMinimums
// filtered on the SCHEDULED occurrence instead. For a final payment scheduled
// on a Sunday and adjusted back to the Friday that IS the endDate, the two
// disagreed permanently: expansion re-created the row every render (landing
// 27th <= end 27th), cleanup deleted it every render (scheduled 29th > end
// 27th). The debt's last payment flickered in and out and the running balance
// moved by its amount on every single render — the "figures change just by
// navigating" failure this codebase has fixed before.
console.log("TEST 83: Expansion And Cleanup Agree On The Recurrence Window");
{
  // A month whose 29th is a Sunday, so "previous business day" lands on the 27th.
  const base = new Date();
  let sunday = null;
  for (let k = 0; k < 24 && !sunday; k++) {
    const candidate = new Date(base.getFullYear(), base.getMonth() + k, 29);
    if (candidate.getDay() === 0) sunday = candidate;
  }
  if (!sunday) throw new Error("Setup: found no upcoming month whose 29th is a Sunday");
  const landing = Utils.formatDateString(new Date(sunday.getFullYear(), sunday.getMonth(), 27));

  const transactions = {};
  const store = new TransactionStore();
  store.transactions = transactions;
  store.recurringTransactions = [
    {
      id: "biz", amount: 60, type: "expense", description: "Debt Payment: Card",
      recurrence: "monthly",
      startDate: Utils.formatDateString(new Date(sunday.getFullYear(), sunday.getMonth() - 3, 29)),
      businessDayAdjustment: "previous",
      endDate: landing,        // exactly what computeMinimumPaymentEndDate produces
      debtId: "card", debtRole: "minimum", debtName: "Card",
    },
  ];
  store.debts = [
    store._normalizeDebt({ id: "card", name: "Card", balance: 500, minPayment: 60, minRecurringId: "biz" }),
  ];
  const manager = new RecurringTransactionManager(store);
  const snowball = new DebtSnowballUI(store, manager, () => {}, new CalculationService(store, manager));

  const clearingRowPresent = () =>
    Array.isArray(transactions[landing]) &&
    transactions[landing].some((t) => t.recurringId === "biz");

  manager.applyRecurringTransactions(sunday.getFullYear(), sunday.getMonth());
  if (!clearingRowPresent()) {
    throw new Error(`Setup: expansion did not place the adjusted payment on ${landing}`);
  }

  // The row expansion just created must survive the cleanup, and every render
  // after it — otherwise the two are fighting.
  for (let render = 1; render <= 5; render++) {
    snowball.cleanupOrphanedDebtMinimums();
    if (!clearingRowPresent()) {
      throw new Error(
        `render ${render}: cleanup deleted the payment expansion placed on ${landing} — ` +
          `it filters on the scheduled date while expansion filters on the landing date`
      );
    }
    manager.invalidateCache();
    manager.applyRecurringTransactions(sunday.getFullYear(), sunday.getMonth());
    if (!clearingRowPresent()) {
      throw new Error(`render ${render}: expansion stopped producing the payment on ${landing}`);
    }
  }

  // The other direction still works: a payment adjusted FORWARD past the
  // endDate is not generated, and any stale copy is swept.
  {
    const forwardStore = new TransactionStore();
    const fwd = {};
    forwardStore.transactions = fwd;
    const scheduled = Utils.formatDateString(new Date(sunday.getFullYear(), sunday.getMonth(), 28)); // Saturday
    const forwardLanding = Utils.formatDateString(new Date(sunday.getFullYear(), sunday.getMonth(), 30));
    forwardStore.recurringTransactions = [
      {
        id: "fwd", amount: 60, type: "expense", description: "Debt Payment: Card",
        recurrence: "monthly",
        startDate: Utils.formatDateString(new Date(sunday.getFullYear(), sunday.getMonth() - 3, 28)),
        businessDayAdjustment: "next",
        endDate: scheduled,   // the landing date (the 30th) is PAST this
        debtId: "card2", debtRole: "minimum", debtName: "Card",
      },
    ];
    forwardStore.debts = [
      forwardStore._normalizeDebt({ id: "card2", name: "Card", balance: 500, minPayment: 60, minRecurringId: "fwd" }),
    ];
    // Plant a stale materialized copy at the forward landing date.
    fwd[forwardLanding] = [
      { id: "stale", amount: 60, type: "expense", description: "Debt Payment: Card",
        recurringId: "fwd", originalDate: scheduled, debtId: "card2", debtRole: "minimum",
        modifiedInstance: true, _lastModified: "2026-01-01T00:00:00.000Z" },
    ];
    const fwdManager = new RecurringTransactionManager(forwardStore);
    const fwdSnowball = new DebtSnowballUI(forwardStore, fwdManager, () => {}, new CalculationService(forwardStore, fwdManager));
    fwdSnowball.cleanupOrphanedDebtMinimums();
    if ((fwd[forwardLanding] || []).some((t) => t.id === "stale")) {
      throw new Error(
        `a payment landing on ${forwardLanding}, past its series end ${scheduled}, was not swept`
      );
    }
  }

  console.log("✅ A business-day-adjusted final payment survives every render, and forward-adjusted strays are still swept");
}

// TEST 84: one unreadable date KEY must not poison the whole balance chain.
//
// updateMonthlyBalances derives the month range from the transactions map's
// raw KEYS. Nothing validates those on the way in from an import or a cloud
// merge, and it built each one with `new Date(...split("-").map(Number))` — so
// a junk key ("garbage") produced an Invalid Date. Every later `<` / `>`
// against NaN is false, so once earliestDate/latestDate held it they never
// recovered, and only when the junk key came FIRST in key-insertion order
// (which makes the failure intermittent). allMonths then collapsed to the
// single key "NaN-NaN": every real month lost its entry, so each month
// restarted from 0 instead of carrying the prior month's close. A $500 August
// income stopped funding September, silently.
console.log("TEST 84: A Junk Date Key Doesn't Poison The Monthly Balance Chain");
{
  const buildPayload = (keys) => {
    const transactions = {};
    keys.forEach((k) => {
      if (k === "junk") {
        transactions["garbage"] = [
          { id: "j", amount: 1, type: "income", description: "junk" },
        ];
      } else if (k === "aug") {
        transactions["2026-08-10"] = [
          { id: "a", amount: 500, type: "income", description: "Salary" },
        ];
      } else if (k === "sep") {
        transactions["2026-09-05"] = [
          { id: "b", amount: 120, type: "expense", description: "Bill" },
        ];
      }
    });
    return { transactions, monthlyBalances: {}, recurringTransactions: [] };
  };

  const septemberStart = (keys) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    if (!store.importData(buildPayload(keys))) {
      throw new Error("import of the fixture failed");
    }
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    calc.updateMonthlyBalances(new Date(2026, 8, 15, 12, 0, 0));
    return {
      balances: store.getMonthlyBalances(),
      summary: calc.calculateMonthlySummary(2026, 8),
    };
  };

  const clean = septemberStart(["aug", "sep"]);
  if (clean.balances["2026-09"].startingBalance !== 500) {
    throw new Error(
      `baseline broken: September should start at 500, got ${clean.balances["2026-09"].startingBalance}`
    );
  }

  // The junk key in every insertion position — first is the one that used to break.
  [
    ["junk", "aug", "sep"],
    ["aug", "junk", "sep"],
    ["aug", "sep", "junk"],
  ].forEach((keys) => {
    const got = septemberStart(keys);
    if (got.balances["NaN-NaN"]) {
      throw new Error(`junk key at ${keys.indexOf("junk")} produced a "NaN-NaN" month`);
    }
    if (!got.balances["2026-08"] || !got.balances["2026-09"]) {
      throw new Error(
        `junk key at ${keys.indexOf("junk")} dropped real months: ${Object.keys(got.balances)}`
      );
    }
    if (got.balances["2026-09"].startingBalance !== 500) {
      throw new Error(
        `junk key at ${keys.indexOf("junk")} broke the carry-forward: September started at ` +
          `${got.balances["2026-09"].startingBalance}, expected 500`
      );
    }
    if (got.summary.startingBalance !== clean.summary.startingBalance) {
      throw new Error(
        `junk key at ${keys.indexOf("junk")} changed the September summary: ` +
          `${got.summary.startingBalance} vs ${clean.summary.startingBalance}`
      );
    }
  });

  // A key the OLD parse could not read but the shared guard can: an ISO
  // date-time key must still count toward the month range, not be discarded.
  {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    store.importData({
      transactions: {
        "2026-08-10": [{ id: "a", amount: 500, type: "income", description: "Salary" }],
      },
      monthlyBalances: {},
      recurringTransactions: [],
    });
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    calc.updateMonthlyBalances(new Date(2026, 7, 15, 12, 0, 0));
    if (!store.getMonthlyBalances()["2026-08"]) {
      throw new Error("a healthy single-month dataset lost its month entry");
    }
  }

  console.log("✅ An unreadable date key is skipped; every real month keeps its balance");
}

// TEST 85: the free-funds designation must follow a "this and future" split.
//
// editTransaction's future scope rewrites the series: it ends the old
// definition and creates a new one from the edit forward, carrying `allocated`,
// `autoCloseout` and the floor-suggestion settings across. `freeFunds` was not
// carried, so the designation stayed on the ENDED series. getFreeFundsRecurringId
// still reported a holder — free-funds mode stayed ON and the ⭐ toggle still
// read as active — while getFreeFundsAllocation resolved the old series' LAST
// bucket (a stale amount), and then nothing at all once that series had no
// instance on/before today. The free-funds figure is the number the family
// spends against.
console.log("TEST 85: Free Funds Follows A This-And-Future Split");
{
  const setup = (defOverrides = {}) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    const manager = new RecurringTransactionManager(store);
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const startStr = `${year}-${String(month + 1).padStart(2, "0")}-01`;
    const id = manager.addRecurringTransaction({
      amount: 200,
      type: "expense",
      description: "Free Funds",
      recurrence: "weekly",
      startDate: startStr,
      allocated: true,
      ...defOverrides,
    });
    store.setFreeFundsAllocation(id);
    manager.applyRecurringTransactions(year, month);
    return { store, manager, id, year, month };
  };

  const firstInstanceOf = (store, recurringId) => {
    const transactions = store.getTransactions();
    const dates = Object.keys(transactions).sort();
    for (const d of dates) {
      const i = transactions[d].findIndex((t) => t.recurringId === recurringId);
      if (i !== -1) return { date: d, index: i };
    }
    return null;
  };

  // (a) amount edit, scope "future": the designation moves to the new series
  // and the live bucket reports the NEW amount.
  {
    const { store, manager, id, year, month } = setup();
    if (store.getFreeFundsRecurringId() !== id) {
      throw new Error("baseline: the series was not designated");
    }
    const hit = firstInstanceOf(store, id);
    if (!hit) throw new Error("baseline: no instance materialized to edit");
    manager.editTransaction(
      hit.date,
      hit.index,
      { amount: 250, type: "expense", description: "Free Funds" },
      "future"
    );
    const holder = store.getFreeFundsRecurringId();
    if (!holder) {
      throw new Error("the free-funds designation was lost entirely by the split");
    }
    if (holder === id) {
      throw new Error("the designation was stranded on the ended series");
    }
    const holders = store
      .getRecurringTransactions()
      .filter((rt) => rt.freeFunds === true);
    if (holders.length !== 1) {
      throw new Error(`expected exactly one free-funds holder, found ${holders.length}`);
    }
    const newDef = store.getRecurringTransactions().find((rt) => rt.id === holder);
    if (newDef.allocated !== true) {
      throw new Error("the new series carries freeFunds without allocated");
    }
    manager.applyRecurringTransactions(year, month);
    const bucket = store.getFreeFundsAllocation();
    if (!bucket) {
      throw new Error("no live free-funds bucket after the split");
    }
    if (bucket.recurringId !== holder) {
      throw new Error(
        `the live bucket still points at the old series (${bucket.recurringId})`
      );
    }
    if (bucket.remaining !== 250) {
      throw new Error(
        `the live bucket reports the stale amount ${bucket.remaining}, expected 250`
      );
    }
  }

  // (b) the same split moving the type OFF expense leaves no allocation series,
  // so the designation is dropped rather than transferred to a phantom one.
  {
    const { store, manager, id } = setup();
    const hit = firstInstanceOf(store, id);
    manager.editTransaction(
      hit.date,
      hit.index,
      { amount: 250, type: "income", description: "Free Funds" },
      "future"
    );
    if (store.getFreeFundsRecurringId() !== null) {
      throw new Error(
        "a split onto income left a free-funds holder with no allocation series"
      );
    }
    if (store.getRecurringTransactions().some((rt) => rt.freeFunds === true)) {
      throw new Error("a stale freeFunds flag survived the type change");
    }
  }

  // (c) scope "all" moving the type off expense clears the flag too.
  {
    const { store, manager, id } = setup();
    const hit = firstInstanceOf(store, id);
    manager.editTransaction(
      hit.date,
      hit.index,
      { amount: 250, type: "income", description: "Free Funds" },
      "all"
    );
    if (store.getRecurringTransactions().some((rt) => rt.freeFunds === true)) {
      throw new Error('scope "all" left freeFunds on a series that is no longer an allocation');
    }
    if (store.getFreeFundsRecurringId() !== null) {
      throw new Error('scope "all" left a free-funds holder after the type change');
    }
  }

  console.log("✅ The free-funds designation moves with the series a split keeps running");
}

// TEST 86: the balance chain must not depend on which months were visited.
//
// updateMonthlyBalances derived its month range from the transactions map's
// keys alone. A recurring series can START before the oldest row in that map,
// and its early occurrences only exist once their month is expanded — which is
// what this range drives. Those months were therefore never expanded, their
// income/expense never joined the chain, and the first time the user paged back
// to one it materialized permanently: every balance from that month forward,
// including today's and the 30-day Minimum, jumped. Users who enter an Ending
// Balance never saw it (the anchor resets the walk, so pre-anchor months can't
// reach today) — which is exactly why it could sit there unnoticed.
console.log("TEST 86: The Balance Chain Doesn't Depend On Where You Navigated");
{
  const now = new Date();
  const Y = now.getFullYear();
  const M = now.getMonth();
  const ds = (y, m, d) =>
    `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  const build = (withAnchor) => {
    const transactions = {
      // The only one-time row lives in the CURRENT month, so the map's earliest
      // key is months later than the series' start date.
      [ds(Y, M, 5)]: [
        { id: "a", amount: 300, type: "expense", description: "Rent",
          _lastModified: new Date().toISOString() },
      ],
    };
    if (withAnchor) {
      transactions[ds(Y, M, 1)] = [
        { id: "anch", amount: 2500, type: "balance", description: "Ending Balance",
          _lastModified: new Date().toISOString() },
      ];
    }
    return {
      transactions,
      monthlyBalances: {},
      recurringTransactions: [
        { id: "pay", amount: 1000, type: "income", description: "Paycheck",
          recurrence: "monthly", startDate: ds(Y, M - 4, 1),
          _lastModified: new Date().toISOString() },
      ],
      debts: [], cashInfusions: [],
      skippedTransactions: {}, movedTransactions: {}, monthlyNotes: {},
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
      lastUpdated: new Date().toISOString(),
    };
  };

  [true, false].forEach((withAnchor) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    store.importData(build(withAnchor));
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    const render = (vy, vm) => {
      manager.applyRecurringTransactions(vy, vm);
      calc.updateMonthlyBalances(new Date(vy, vm, 1, 12, 0, 0));
    };

    render(Y, M);
    const before = calc.calculateMinimum();
    const beforeBalance = calc.getRunningBalanceForDate(ds(Y, M, 20));

    render(Y, M - 3); // page back past the series' start
    render(Y, M);     // and come home

    const after = calc.calculateMinimum();
    const afterBalance = calc.getRunningBalanceForDate(ds(Y, M, 20));

    const label = withAnchor ? "with an Ending Balance" : "with no Ending Balance";
    if (Math.abs(before - after) > 0.005) {
      throw new Error(
        `${label}: the 30-day Minimum moved just by navigating: ${before} -> ${after}`
      );
    }
    if (Math.abs(beforeBalance - afterBalance) > 0.005) {
      throw new Error(
        `${label}: the running balance moved just by navigating: ${beforeBalance} -> ${afterBalance}`
      );
    }
  });

  // And the un-navigated answer must be the COMPLETE one: four monthly
  // paychecks before the current month are part of the chain, not missing from it.
  {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    store.importData(build(false));
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    manager.applyRecurringTransactions(Y, M);
    calc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
    const months = Object.keys(store.getMonthlyBalances());
    const seriesMonth = `${Y}-${String(M - 4 + 1).padStart(2, "0")}`;
    const seriesStart = new Date(Y, M - 4, 1);
    const expectedKey = `${seriesStart.getFullYear()}-${String(seriesStart.getMonth() + 1).padStart(2, "0")}`;
    if (!months.includes(expectedKey)) {
      throw new Error(
        `the series' own start month ${expectedKey} is missing from the chain: ${months}`
      );
    }
    void seriesMonth;
  }

  // An unusable startDate must not poison the range (TEST 76's class of input).
  {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    const payload = build(false);
    payload.recurringTransactions.push({
      id: "broken", amount: 5, type: "expense", description: "Broken",
      recurrence: "monthly", startDate: "not-a-date",
      _lastModified: new Date().toISOString(),
    });
    store.importData(payload);
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    calc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
    const months = Object.keys(store.getMonthlyBalances());
    if (months.some((k) => k.includes("NaN"))) {
      throw new Error(`an unusable startDate produced a junk month: ${months}`);
    }
  }

  console.log("✅ Paging back and returning leaves every balance exactly where it was");
}

// TEST 87: a superseded rolling-allocation bucket must not come back on the
// second render.
//
// A rolling recurring allocation keeps only its latest occurrence on/before
// today live; earlier periods are collapsed. But the collapse can only run once
// the SUPERSEDOR has been materialized, which happens when a LATER month is
// expanded — after the earlier month's expansion cache entry was already
// captured with the bucket still in it. The next render hits that cache, and
// _applyCachedTransactions replays it verbatim without re-running the collapse.
// Nothing removed the row again: the dead period's reserve was subtracted from
// every projected balance, so the forward plan and the 30-day Minimum dropped by
// the bucket amount from the second render on — permanently, and with nothing on
// screen to explain it.
console.log("TEST 87: A Superseded Allocation Bucket Stays Collapsed");
{
  const now = new Date();
  const Y = now.getFullYear();
  const M = now.getMonth();
  const ds = (y, m, d) =>
    `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  [
    { label: "quarterly", recurrence: "quarterly", startsBack: 4, amount: 265.83 },
    { label: "monthly", recurrence: "monthly", startsBack: 5, amount: 120 },
  ].forEach(({ label, recurrence, startsBack, amount }) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    const start = new Date(Y, M - startsBack, 23);
    store.importData({
      transactions: {
        [ds(Y, M, 5)]: [
          { id: "a", amount: 300, type: "expense", description: "Rent",
            _lastModified: new Date().toISOString() },
        ],
      },
      monthlyBalances: {},
      recurringTransactions: [
        { id: "bucket", amount, type: "expense", description: "Groceries bucket",
          recurrence,
          startDate: ds(start.getFullYear(), start.getMonth(), start.getDate()),
          allocated: true, settled: true,
          _lastModified: new Date().toISOString() },
      ],
      debts: [], cashInfusions: [],
      skippedTransactions: {}, movedTransactions: {}, monthlyNotes: {},
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
      lastUpdated: new Date().toISOString(),
    });
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    const todayStr = Utils.formatDateString(new Date(Y, M, now.getDate(), 12, 0, 0));

    const render = () => {
      manager.applyRecurringTransactions(Y, M);
      calc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
      return calc.calculateMinimum();
    };
    const liveBuckets = () => {
      const transactions = store.getTransactions();
      return Object.keys(transactions)
        .filter((d) => d <= todayStr)
        .filter((d) => transactions[d].some((t) => t.recurringId === "bucket"))
        .sort();
    };

    const min1 = render();
    const live1 = liveBuckets();
    if (live1.length !== 1) {
      throw new Error(
        `${label}: render 1 left ${live1.length} past buckets live (${live1}); exactly one should be`
      );
    }
    for (let pass = 2; pass <= 4; pass++) {
      const min = render();
      const live = liveBuckets();
      if (live.length !== 1 || live[0] !== live1[0]) {
        throw new Error(
          `${label}: render ${pass} resurrected superseded buckets — ${live} vs ${live1}`
        );
      }
      if (Math.abs(min - min1) > 0.005) {
        throw new Error(
          `${label}: the 30-day Minimum moved on render ${pass}: ${min1} -> ${min}`
        );
      }
    }
  });

  // The cache-HIT half. Any path that replaces the transactions map wholesale —
  // a cloud merge importing the merged copy — drops the ephemeral expansions
  // while leaving the expansion caches populated. The next render replays those
  // cached months, and the supersede rule is cross-month: re-adding the LIVE
  // bucket is what retires the earlier ones. The collapse ran only on the
  // full-expansion path, so when the live bucket's month came back as a cache
  // HIT nothing retired the earlier bucket, and its reserve was subtracted from
  // every projected balance for good.
  {
    const now = new Date();
    const Y = now.getFullYear();
    const M = now.getMonth();
    const ds = (y, m, d) =>
      `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const todayStr = ds(Y, M, now.getDate());

    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    // Three past periods, so the live one is two supersedors deep.
    const start = new Date(Y, M - 3, 29);
    store.importData({
      transactions: {
        [ds(Y, M, 5)]: [
          { id: "a", amount: 300, type: "expense", description: "Rent",
            _lastModified: new Date().toISOString() },
        ],
      },
      monthlyBalances: {},
      recurringTransactions: [
        { id: "bucket", amount: 194.63, type: "expense", description: "Groceries bucket",
          recurrence: "monthly",
          startDate: ds(start.getFullYear(), start.getMonth(), start.getDate()),
          allocated: true, settled: true,
          _lastModified: new Date().toISOString() },
      ],
      debts: [], cashInfusions: [],
      skippedTransactions: {}, movedTransactions: {}, monthlyNotes: {},
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
      lastUpdated: new Date().toISOString(),
    });
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    const sync = new CloudSync(store, () => {});
    // The harness has no real DOM, so let the save callbacks stay quiet rather
    // than reaching CloudSync's pending-indicator markup.
    sync.autoSyncEnabled = false;
    const render = () => {
      store.closeOutExpiredAllocations();
      store.rollForwardAllocations();
      manager.applyRecurringTransactions(Y, M);
      calc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
      return calc.calculateMinimum();
    };
    const pastBuckets = () => {
      const transactions = store.getTransactions();
      return Object.keys(transactions)
        .filter((d) => d <= todayStr)
        .filter((d) => transactions[d].some((t) => t.recurringId === "bucket"))
        .sort();
    };

    // ONE render, then merge — the shape a real auto-sync produces. A second
    // render before the merge would have re-expanded (and re-cached) the
    // superseded months cleanly, hiding the very state this pins.
    const min1 = render();
    const live1 = pastBuckets();
    if (live1.length !== 1) {
      throw new Error(
        `setup: expected exactly one live past bucket before the merge, got ${live1}`
      );
    }

    // A push that merges the remote copy in and imports the result — the map is
    // replaced, the expansion caches are not.
    const local = store.exportData();
    const merged = sync._mergeData(
      local, JSON.parse(JSON.stringify(local)), local.lastUpdated
    );
    store.importData(merged);

    // The FIRST render after the merge is the one the user is looking at. It
    // self-healed on the next render, which is exactly what made this invisible.
    for (let pass = 1; pass <= 3; pass++) {
      const min = render();
      const live = pastBuckets();
      if (live.length !== 1 || live[0] !== live1[0]) {
        throw new Error(
          `render ${pass} after a merge resurrected superseded buckets — ${live} vs ${live1}`
        );
      }
      if (Math.abs(min - min1) > 0.005) {
        throw new Error(
          `the 30-day Minimum moved after a merge (render ${pass}): ${min1} -> ${min}`
        );
      }
    }
    store.cancelPendingSave();
  }

  console.log("✅ Rolling allocation buckets stay collapsed across repeated renders");
}

// TEST 88: a "this and future" split must never uncap a capped series.
//
// The split carries the remaining occurrence count to the new definition as
// `maxOccurrences - occurrencesBefore`, but only when that subtraction is
// strictly positive — otherwise it wrote nothing, and "no maxOccurrences" does
// not mean "none left", it means NO CAP. countOccurrencesBefore is an
// arithmetic estimate (business-day adjustments and Nth-weekday rules can put
// it a step out), so over-counting by one on the final occurrence turned a
// series the user capped at N into one that repeats forever — and every
// projected balance carried the phantom occurrences.
console.log("TEST 88: A This-And-Future Split Never Uncaps A Capped Series");
{
  const makeStore = () => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    return store;
  };

  // Normal case: the remainder is carried exactly.
  {
    const store = makeStore();
    const manager = new RecurringTransactionManager(store);
    const id = manager.addRecurringTransaction({
      amount: 100, type: "expense", description: "Capped",
      recurrence: "monthly", startDate: "2026-01-15", maxOccurrences: 12,
    });
    manager.applyRecurringTransactions(2026, 3); // April 2026 = occurrence #4
    const transactions = store.getTransactions();
    const date = Object.keys(transactions).sort().find((d) =>
      d.startsWith("2026-04") && transactions[d].some((t) => t.recurringId === id)
    );
    if (!date) throw new Error("setup: no April occurrence materialized");
    const index = transactions[date].findIndex((t) => t.recurringId === id);
    manager.editTransaction(
      date, index,
      { amount: 150, type: "expense", description: "Capped" },
      "future"
    );
    const created = store.getRecurringTransactions().find((rt) => rt.id !== id);
    if (!created) throw new Error("the split created no new series");
    if (created.maxOccurrences !== 9) {
      throw new Error(
        `expected 9 remaining occurrences (12 minus the 3 before April), got ${created.maxOccurrences}`
      );
    }
  }

  // The regression: whenever the count-so-far reaches or passes the cap, the new
  // series must still be capped — never left open-ended. Driven by stubbing
  // countOccurrencesBefore, which is exactly the estimate that can run over.
  [12, 13, 40].forEach((over) => {
    const store = makeStore();
    const manager = new RecurringTransactionManager(store);
    const id = manager.addRecurringTransaction({
      amount: 100, type: "expense", description: "Capped",
      recurrence: "monthly", startDate: "2026-01-15", maxOccurrences: 12,
    });
    manager.applyRecurringTransactions(2026, 3);
    const transactions = store.getTransactions();
    const date = Object.keys(transactions).sort().find((d) =>
      d.startsWith("2026-04") && transactions[d].some((t) => t.recurringId === id)
    );
    const index = transactions[date].findIndex((t) => t.recurringId === id);
    manager.countOccurrencesBefore = () => over;
    manager.editTransaction(
      date, index,
      { amount: 150, type: "expense", description: "Capped" },
      "future"
    );
    const created = store.getRecurringTransactions().find((rt) => rt.id !== id);
    if (!created) throw new Error("the split created no new series");
    if (!created.maxOccurrences || created.maxOccurrences < 1) {
      throw new Error(
        `count-so-far ${over} against a cap of 12 left the new series uncapped ` +
          `(maxOccurrences = ${JSON.stringify(created.maxOccurrences)})`
      );
    }
    // The clicked occurrence is itself one occurrence of the new series, so the
    // floor is exactly 1 — never more than the original cap.
    if (created.maxOccurrences > 12) {
      throw new Error(`the split widened the cap to ${created.maxOccurrences}`);
    }
  });

  // And an uncapped series must stay uncapped — the floor must not invent one.
  {
    const store = makeStore();
    const manager = new RecurringTransactionManager(store);
    const id = manager.addRecurringTransaction({
      amount: 100, type: "expense", description: "Open ended",
      recurrence: "monthly", startDate: "2026-01-15",
    });
    manager.applyRecurringTransactions(2026, 3);
    const transactions = store.getTransactions();
    const date = Object.keys(transactions).sort().find((d) =>
      d.startsWith("2026-04") && transactions[d].some((t) => t.recurringId === id)
    );
    const index = transactions[date].findIndex((t) => t.recurringId === id);
    manager.editTransaction(
      date, index,
      { amount: 150, type: "expense", description: "Open ended" },
      "future"
    );
    const created = store.getRecurringTransactions().find((rt) => rt.id !== id);
    if (created.maxOccurrences !== undefined) {
      throw new Error(
        `an uncapped series gained a cap of ${created.maxOccurrences} across the split`
      );
    }
  }

  console.log("✅ A split carries the remaining cap, floors it at 1, and never invents one");
}

// TEST 89: deleting a monthly note must survive the cloud merge.
//
// Clearing a note DELETED its key, which makes the deletion invisible to the
// merge: it sees only "local has no note, remote has one" and restores the
// remote copy. The note came back on the very next sync, in both directions —
// a monthly note could not be deleted at all while cloud sync was on. The fix
// keeps a timestamped EMPTY record as the deletion's tombstone; the merge lets
// the newer side win and drops the key once both sides are empty, so the
// tombstone self-prunes after the devices converge.
console.log("TEST 89: A Deleted Monthly Note Stays Deleted Across A Merge");
{
  const base = {
    transactions: {}, monthlyBalances: {}, recurringTransactions: [],
    skippedTransactions: {}, movedTransactions: {}, debts: [],
    cashInfusions: [], monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
    _deletedItems: {}, lastUpdated: "2026-08-01T00:00:00.000Z",
  };
  const note = (text, at) => ({ text, _lastModified: at });
  const OLD = "2026-08-01T00:00:00.000Z";
  const NEW = "2026-08-20T00:00:00.000Z";
  const fresh = () => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    return [store, new CloudSync(store, () => {})];
  };
  const textOf = (merged) =>
    (merged.monthlyNotes["2026-08"] && merged.monthlyNotes["2026-08"].text) || "";

  // The deletion, in each direction.
  {
    const [store, sync] = fresh();
    store.setMonthlyNotes("2026-08", "Car insurance due");
    store.setMonthlyNotes("2026-08", "");
    const merged = sync._mergeData(store.exportData(), {
      ...base, monthlyNotes: { "2026-08": note("Car insurance due", OLD) },
    });
    if (textOf(merged)) {
      throw new Error(`a locally cleared note was restored from remote: "${textOf(merged)}"`);
    }
    store.cancelPendingSave();
  }
  {
    const [store, sync] = fresh();
    store.setMonthlyNotes("2026-08", "Car insurance due");
    const local = store.exportData();
    local.monthlyNotes["2026-08"]._lastModified = OLD;
    const merged = sync._mergeData(local, {
      ...base, monthlyNotes: { "2026-08": note("", NEW) },
    });
    if (textOf(merged)) {
      throw new Error(`a remotely cleared note was restored from local: "${textOf(merged)}"`);
    }
    store.cancelPendingSave();
  }

  // A note the other side simply has not seen yet must still be kept — that is
  // the ordinary case, and it reads as "empty with time 0" on the naive side.
  {
    const [store, sync] = fresh();
    const merged = sync._mergeData(store.exportData(), {
      ...base, monthlyNotes: { "2026-08": note("Remote only", NEW) },
    });
    if (textOf(merged) !== "Remote only") {
      throw new Error(`a remote-only note was dropped: "${textOf(merged)}"`);
    }
    store.cancelPendingSave();
  }
  {
    const [store, sync] = fresh();
    store.setMonthlyNotes("2026-08", "Local only");
    const merged = sync._mergeData(store.exportData(), base);
    if (textOf(merged) !== "Local only") {
      throw new Error(`a local-only note was dropped: "${textOf(merged)}"`);
    }
    store.cancelPendingSave();
  }

  // Re-writing a note after the other side cleared it must win.
  {
    const [store, sync] = fresh();
    store.setMonthlyNotes("2026-08", "Rewritten");
    const merged = sync._mergeData(store.exportData(), {
      ...base, monthlyNotes: { "2026-08": note("", OLD) },
    });
    if (textOf(merged) !== "Rewritten") {
      throw new Error(`a rewrite after a remote clear was lost: "${textOf(merged)}"`);
    }
    store.cancelPendingSave();
  }

  // Once both sides agree the note is gone, the tombstone itself is dropped.
  {
    const [store, sync] = fresh();
    store.setMonthlyNotes("2026-08", "Gone");
    store.setMonthlyNotes("2026-08", "");
    const merged = sync._mergeData(store.exportData(), {
      ...base, monthlyNotes: { "2026-08": note("", OLD) },
    });
    if (merged.monthlyNotes["2026-08"] !== undefined) {
      throw new Error("a converged deletion left its tombstone behind forever");
    }
    store.cancelPendingSave();
  }

  // Two genuine, different edits still produce the conflict marker.
  {
    const [store, sync] = fresh();
    store.setMonthlyNotes("2026-08", "Local text");
    const merged = sync._mergeData(store.exportData(), {
      ...base, monthlyNotes: { "2026-08": note("Remote text", NEW) },
    });
    const text = textOf(merged);
    if (!text.includes("SYNC CONFLICT") || !text.includes("Local text") || !text.includes("Remote text")) {
      throw new Error(`conflicting edits stopped producing a conflict marker: "${text}"`);
    }
    store.cancelPendingSave();
  }

  // And the store still reports a cleared month as having no notes.
  {
    const [store] = fresh();
    store.setMonthlyNotes("2026-08", "Something");
    store.setMonthlyNotes("2026-08", "");
    if (store.hasMonthlyNotes("2026-08") !== false) {
      throw new Error("a cleared month still reports as having notes (the ★ would stay)");
    }
    if (store.getMonthlyNotes("2026-08") !== "") {
      throw new Error("a cleared month reads back non-empty text");
    }
    store.cancelPendingSave();
  }

  // A tombstone is only for a REAL deletion. Opening Notes on a blank month and
  // pressing Save must not stamp a record (or schedule a push) for nothing.
  {
    const [store] = fresh();
    store.setMonthlyNotes("2026-09", "");
    store.setMonthlyNotes("2026-10", "   ");
    const stamped = Object.keys(store.monthlyNotes);
    if (stamped.length !== 0) {
      throw new Error(
        `saving an empty note over a blank month created record(s): ${stamped}`
      );
    }
    store.cancelPendingSave();
  }

  console.log("✅ Note deletions propagate both ways, self-prune, and don't disturb real edits");
}

// TEST 90: one non-string description must not kill bank reconciliation.
//
// _appPayeeVocabulary reads descriptions STRAIGHT off stored transactions and
// fed them to _normalizeMerchant, which called .replace on them. Nothing
// coerces `description` on the way in from an import or a cloud merge — which
// is why every other read surface in the app guards with
// `typeof === "string"` — so one number or object in the dataset threw a
// TypeError out of _run(). _handleFile catches that and reports "Could not read
// that CSV file", blaming a statement that is perfectly fine, and
// reconciliation stays dead until the offending row is found by hand.
console.log("TEST 90: A Non-String Description Doesn't Break Reconciliation");
{
  const BAD = [42, {}, [], true, { text: "x" }, 0.5];

  BAD.forEach((badDescription) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    store.importData({
      transactions: {
        "2026-08-10": [
          { id: "good", amount: 25, type: "expense", description: "PUBLIX",
            _lastModified: new Date().toISOString() },
          { id: "bad", amount: 30, type: "expense", description: badDescription,
            _lastModified: new Date().toISOString() },
        ],
      },
      monthlyBalances: {},
      recurringTransactions: [
        { id: "r1", amount: 50, type: "expense", description: badDescription,
          recurrence: "monthly", startDate: "2026-08-01",
          _lastModified: new Date().toISOString() },
      ],
      debts: [], cashInfusions: [],
      skippedTransactions: {}, movedTransactions: {}, monthlyNotes: {},
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
      lastUpdated: new Date().toISOString(),
    });
    const manager = new RecurringTransactionManager(store);
    const reconcile = new BankReconcileUI(store, manager, () => {}, () => {});
    const bankRows = [
      { date: "2026-08-10", postedDate: "2026-08-10", signed: -25,
        description: "PUBLIX #1234", pending: false, matched: false },
      { date: "2026-08-11", postedDate: "2026-08-11", signed: -99.5,
        description: "AMAZON MKTPLACE", pending: false, matched: false },
    ];
    try {
      reconcile._run(bankRows);
    } catch (error) {
      throw new Error(
        `a description of ${JSON.stringify(badDescription)} broke reconciliation: ${error.message}`
      );
    }
    if (!reconcile.result) {
      throw new Error(
        `reconciliation produced no report with a description of ${JSON.stringify(badDescription)}`
      );
    }
    // The good line still reconciles — the bad row must not suppress matching.
    if (reconcile.result.matchedCount < 1) {
      throw new Error(
        `the healthy PUBLIX line stopped matching alongside a description of ` +
          `${JSON.stringify(badDescription)}`
      );
    }
    // ...and the junk never becomes a payee the block guard trusts.
    const vocab = reconcile._appPayeeVocabulary();
    if (vocab.has("OBJECT") || vocab.has("TRUE")) {
      throw new Error(
        `a coerced non-string description seeded the payee vocabulary: ${[...vocab]}`
      );
    }
    store.cancelPendingSave();
  });

  console.log(`✅ ${BAD.length} non-string description shapes reconcile cleanly`);
}

// TEST 91: the render must be stable on every awkward "today".
//
// Almost every rule in this app is written against `new Date()` — the
// projection starts at today+1, allocations roll forward to today, buckets are
// superseded by the latest occurrence on/before today, minimums before the
// projection start are historical facts. Those boundaries are only ever
// exercised on whatever day the suite happens to run, so a month-end,
// leap-day, DST or year-end bug can sit for months. (One already did: on the
// last day of a month the projection starts next month, so the daily walk never
// visits the view month — that produced "$0 / all paid off".) Freeze the clock
// and re-assert the invariants the rest of the suite pins for "some Tuesday".
console.log("TEST 91: Every Awkward 'Today' Renders Stably");
{
  const RealDate = global.Date;
  const freeze = (y, m, d) => {
    const fixedMs = new RealDate(y, m, d, 10, 0, 0).getTime();
    class FrozenDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(fixedMs);
        else super(...args);
      }
      static now() { return fixedMs; }
    }
    global.Date = FrozenDate;
  };

  const BOUNDARIES = [
    [2026, 0, 31, "Jan 31 — last day of a 31-day month"],
    [2026, 1, 28, "Feb 28 — last day of a short month"],
    [2028, 1, 29, "Feb 29 — leap day"],
    [2026, 2, 8, "Mar 8 — US DST spring forward"],
    [2026, 10, 1, "Nov 1 — US DST fall back"],
    [2026, 11, 31, "Dec 31 — last day of the year"],
    [2027, 0, 1, "Jan 1 — first day of the year"],
    [2026, 3, 30, "Apr 30 — last day of a 30-day month"],
    [2026, 5, 15, "Jun 15 — an ordinary mid-month control"],
  ];

  try {
    BOUNDARIES.forEach(([year, month, day, label]) => {
      freeze(year, month, day);
      const ds = (y, m, d) =>
        `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const stamp = new Date().toISOString();

      localStorage.clear();
      const store = new TransactionStore();
      store.resetData();
      store.importData({
        transactions: {
          [ds(year, month, Math.min(day, 5))]: [
            { id: "anchor", amount: 2500, type: "balance",
              description: "Ending Balance", _lastModified: stamp },
            { id: "unsettled", amount: 300, type: "expense", description: "Rent",
              settled: false, _lastModified: stamp },
          ],
        },
        monthlyBalances: {},
        recurringTransactions: [
          { id: "pay", amount: 1000, type: "income", description: "Paycheck",
            recurrence: "bi-weekly", startDate: ds(year, month - 2, 3),
            _lastModified: stamp },
          { id: "bucket", amount: 150, type: "expense", description: "Bucket",
            recurrence: "monthly", startDate: ds(year, month - 3, 28),
            allocated: true, settled: true, _lastModified: stamp },
          { id: "lastday", amount: 40, type: "expense", description: "Last day bill",
            recurrence: "monthly", startDate: ds(year, month - 2, 28),
            lastDayOfMonth: true, businessDayAdjustment: "previous",
            _lastModified: stamp },
        ],
        debts: [
          { id: "d0", name: "Card", balance: 1200, minPayment: 60, dueDay: 12,
            recurrence: "monthly", dueStartDate: ds(year, month - 1, 12),
            interestRate: 18, _lastModified: stamp },
        ],
        cashInfusions: [], skippedTransactions: {},
        movedTransactions: {}, monthlyNotes: {},
        debtSnowballSettings: { dailyFloor: 50, extraPaymentStartMonth: "", autoGenerate: true },
        lastUpdated: stamp,
      });

      const manager = new RecurringTransactionManager(store);
      const calc = new CalculationService(store, manager);
      const snowball = new DebtSnowballUI(store, manager, () => {}, calc);
      const render = (vy = year, vm = month) => {
        store.autoSettleExpiredRecurring();
        const closed = store.closeOutExpiredAllocations();
        store.rollForwardAllocations();
        if (closed) manager.invalidateCache();
        manager.applyRecurringTransactions(vy, vm);
        snowball.ensureSnowballPaymentsForHorizon(vy, vm);
        calc.updateMonthlyBalances(new Date(vy, vm, 1, 12, 0, 0));
      };
      const persisted = () =>
        JSON.stringify(store._filterPersistedTransactions(store.getTransactions()));

      render();
      const min1 = calc.calculateMinimum();
      const shape1 = persisted();

      render();
      const min2 = calc.calculateMinimum();
      const shape2 = persisted();

      render(year, month + 2);
      render(year, month - 2);
      render(year, month);
      const min3 = calc.calculateMinimum();

      if (!Number.isFinite(min1)) {
        throw new Error(`${label}: the 30-day Minimum is not finite (${min1})`);
      }
      if (Math.abs(min1 - min2) > 0.005) {
        throw new Error(`${label}: the Minimum moved on a repeat render: ${min1} -> ${min2}`);
      }
      if (shape1 !== shape2) {
        throw new Error(`${label}: a repeat render changed the persisted data`);
      }
      if (Math.abs(min1 - min3) > 0.005) {
        throw new Error(`${label}: the Minimum moved just by navigating: ${min1} -> ${min3}`);
      }
      const balances = store.getMonthlyBalances();
      Object.keys(balances).forEach((key) => {
        if (key.includes("NaN")) {
          throw new Error(`${label}: produced a junk month key ${key}`);
        }
        if (
          !Number.isFinite(balances[key].startingBalance) ||
          !Number.isFinite(balances[key].endingBalance)
        ) {
          throw new Error(`${label}: month ${key} has a non-finite balance`);
        }
      });
      // Exactly one past bucket of the rolling series stays live on any day.
      const todayStr = Utils.formatDateString(new Date());
      const transactions = store.getTransactions();
      const liveBuckets = Object.keys(transactions)
        .filter((d) => d <= todayStr)
        .filter((d) => transactions[d].some((t) => t.recurringId === "bucket"));
      if (liveBuckets.length !== 1) {
        throw new Error(
          `${label}: ${liveBuckets.length} past rolling buckets live (${liveBuckets}); expected 1`
        );
      }
      store.cancelPendingSave();
    });
  } finally {
    global.Date = RealDate;
  }

  console.log(`✅ ${BOUNDARIES.length} boundary dates render stably (month ends, leap day, DST, year turn)`);
}

// TEST 92: a non-string debt name must not take the calendar down.
//
// `debt.name` is compared with localeCompare in two tiebreaks — the historical
// snapshot's smallest-balance-first infusion distribution, and the plan list's
// clearance ordering — and both fire whenever two debts sit at the SAME
// remaining balance. _normalizeDebt coerced every other field but not `name`
// (its sibling _normalizeCashInfusion always has), so
// a number or object from an import or a cloud merge threw there. The snapshot
// path runs inside the calendar render (generateCalendar →
// ensureSnowballPaymentsForHorizon → the projection), so one bad name took the
// whole app down to a blank page — the same failure shape as the unparseable
// recurring startDate.
console.log("TEST 92: A Non-String Debt Name Doesn't Break The Render");
{
  const BAD_NAMES = [42, {}, [], true, null, undefined, 0, { name: "x" }];
  const now = new Date();
  const Y = now.getFullYear();
  const M = now.getMonth();
  const ds = (y, m, d) =>
    `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  BAD_NAMES.forEach((badName) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    const stamp = new Date().toISOString();
    store.importData({
      transactions: {
        [ds(Y, M, 5)]: [
          { id: "a", amount: 300, type: "expense", description: "Rent", _lastModified: stamp },
        ],
      },
      monthlyBalances: {},
      recurringTransactions: [],
      // EQUAL balances on purpose: that is what reaches the name tiebreak.
      debts: [
        { id: "d0", name: "Real Card", balance: 1000, minPayment: 50, dueDay: 5,
          recurrence: "monthly", dueStartDate: ds(Y, M - 1, 5), interestRate: 12,
          _lastModified: stamp },
        { id: "d1", name: badName, balance: 1000, minPayment: 40, dueDay: 9,
          recurrence: "monthly", dueStartDate: ds(Y, M - 1, 9), interestRate: 9,
          _lastModified: stamp },
      ],
      // An untargeted infusion is what triggers distributeAuto's ordering.
      cashInfusions: [
        { id: "c0", name: "Bonus", amount: 500, date: ds(Y, M, 10), targetDebtId: null },
      ],
      skippedTransactions: {}, movedTransactions: {}, monthlyNotes: {},
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true },
      lastUpdated: stamp,
    });

    const stored = store.getDebts().find((d) => d.id === "d1");
    if (typeof stored.name !== "string") {
      throw new Error(
        `_normalizeDebt left a ${typeof stored.name} name on the debt (${JSON.stringify(badName)})`
      );
    }

    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    const snowball = new DebtSnowballUI(store, manager, () => {}, calc);
    try {
      // The exact chain a calendar render walks.
      snowball.ensureSnowballPaymentsForHorizon(Y, M);
      calc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
      const minimum = calc.calculateMinimum();
      if (!Number.isFinite(minimum)) {
        throw new Error(`the 30-day Minimum went non-finite (${minimum})`);
      }
      // ...and the two paths that actually reach the tiebreak.
      snowball.getHistoricalDebtSnapshot(new Date(Y, M + 1, 1));
      const projection = snowball.calculateSnowballProjection(Y, M, true);
      snowball.calculateInfusionAllocations(projection);
    } catch (error) {
      throw new Error(
        `a debt name of ${JSON.stringify(badName)} broke the render chain: ${error.message}`
      );
    }
    store.cancelPendingSave();
  });

  console.log(`✅ ${BAD_NAMES.length} non-string debt-name shapes render cleanly`);
}

// TEST 93: every stored field, in every wrong shape, across every surface.
//
// Nothing coerces most fields on the way in from an import or a cloud merge —
// only the money guards (_repairWalkAmounts) and the domain normalizers do —
// so every read surface has to defend itself with `typeof`. Three separate
// bugs came from a surface that forgot: _normalizeMerchant's `.replace` (bank
// reconciliation reported "Could not read that CSV file" about a perfectly good
// statement), the debt-name localeCompare tiebreak (the CALENDAR RENDER threw),
// and hasMonthlyNotes' `.trim()` (the render again). Each was one field, one
// shape, one call — invisible to a reader and to every scenario test, because
// the scenario tests all build well-typed fixtures.
//
// So: put a wrong-typed value in EVERY field the app reads, one field at a
// time, and walk every surface that can be driven headlessly. The dataset is
// deliberately small (debts clear within a few projected months) to keep this
// affordable; validated non-vacuous by reverting each fix and watching the
// matching field/shape pair light up.
console.log("TEST 93: Every Stored Field Survives Every Wrong Shape");
{
  const now = new Date();
  const Y = now.getFullYear();
  const M = now.getMonth();
  const ds = (y, m, d) =>
    `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  // A number and a plain object cover every failure this has ever produced;
  // more shapes only multiply the runtime.
  const BAD = [42, {}];

  const basePayload = () => {
    const stamp = new Date().toISOString();
    return {
      transactions: {
        [ds(Y, M, 3)]: [
          { id: "anchor", amount: 2000, type: "balance", description: "Ending Balance", _lastModified: stamp },
        ],
        [ds(Y, M, 5)]: [
          { id: "t1", amount: 120, type: "expense", description: "Rent", settled: false, _lastModified: stamp },
          { id: "t2", amount: 80, type: "expense", description: "Bucket", allocated: true,
            settled: true, autoCloseout: true, closeoutDate: ds(Y, M, 20), _lastModified: stamp },
          { id: "t3", amount: 30, type: "expense", description: "Draw", settled: true,
            drawsFromAllocationId: "t2", drawsFromRecurringId: "r1",
            drawsFromPeriodDate: ds(Y, M, 5), _lastModified: stamp },
          // A second bucket and an expense SPLIT across both, so the sweep
          // walks the multi-row draw path too, not just the legacy single one.
          { id: "t2b", amount: 50, type: "expense", description: "Bucket 2", allocated: true,
            settled: true, _lastModified: stamp },
          { id: "t3b", amount: 45, type: "expense", description: "Split draw", settled: true,
            allocationDraws: [
              { allocationId: "t2", amount: 20, drawn: 20, recurringId: "r1", periodDate: ds(Y, M, 5) },
              { allocationId: "t2b", amount: 25, drawn: 25 },
            ], _lastModified: stamp },
          { id: "t4", amount: 900, type: "income", description: "Pay", _lastModified: stamp },
        ],
        [ds(Y, M, 9)]: [
          { id: "t5", amount: 60, type: "expense", description: "Debt Payment: Card",
            debtId: "d0", debtRole: "minimum", recurringId: "rd", modifiedInstance: true,
            originalDate: ds(Y, M, 8), _lastModified: stamp },
        ],
      },
      monthlyBalances: {},
      recurringTransactions: [
        { id: "r1", amount: 150, type: "expense", description: "Bucket series",
          recurrence: "monthly", startDate: ds(Y, M - 2, 5), allocated: true, settled: true,
          _lastModified: stamp },
        { id: "r2", amount: 500, type: "income", description: "Salary", recurrence: "bi-weekly",
          startDate: ds(Y, M - 2, 1), businessDayAdjustment: "previous", _lastModified: stamp },
        { id: "rd", amount: 60, type: "expense", description: "Debt Payment: Card",
          recurrence: "monthly", startDate: ds(Y, M - 1, 8), debtId: "d0", debtRole: "minimum",
          debtName: "Card", _lastModified: stamp },
      ],
      debts: [
        { id: "d0", name: "Card", balance: 120, minPayment: 60, dueDay: 8, recurrence: "monthly",
          dueStartDate: ds(Y, M - 1, 8), interestRate: 18, minRecurringId: "rd", _lastModified: stamp },
        // Dated, so the sweep walks the balanceAsOf reading of a balance too.
        { id: "d1", name: "Loan", balance: 100, minPayment: 40, dueDay: 15, recurrence: "monthly",
          dueStartDate: ds(Y, M - 1, 15), interestRate: 9, balanceAsOf: ds(Y, M - 1, 20),
          _lastModified: stamp },
        // Two debts IDENTICAL apart from their id, so nothing can make their
        // balances diverge and the smallest-first ordering MUST fall through to
        // the name tiebreak. Without a guaranteed tie this sweep never reaches
        // localeCompare and quietly proves nothing there.
        { id: "d2", name: "Twin A", balance: 70, minPayment: 0, dueDay: 20, recurrence: "monthly",
          dueStartDate: ds(Y, M - 1, 20), interestRate: 0, _lastModified: stamp },
        { id: "d3", name: "Twin B", balance: 70, minPayment: 0, dueDay: 20, recurrence: "monthly",
          dueStartDate: ds(Y, M - 1, 20), interestRate: 0, _lastModified: stamp },
      ],
      // An UNtargeted infusion is what makes the snapshot distribute (and tie).
      cashInfusions: [
        { id: "c0", name: "Bonus", amount: 400, date: ds(Y, M, 12), targetDebtId: null, _lastModified: stamp },
      ],
      skippedTransactions: { [ds(Y, M - 1, 5)]: ["r1"] },
      movedTransactions: {
        ["r2-" + ds(Y, M, 1)]: { recurringId: "r2", fromDate: ds(Y, M, 1), toDate: ds(Y, M, 2), movedAt: stamp },
      },
      monthlyNotes: { [`${Y}-${String(M + 1).padStart(2, "0")}`]: { text: "note", _lastModified: stamp } },
      debtSnowballSettings: { dailyFloor: 5, extraPaymentStartMonth: "", autoGenerate: true },
      lastUpdated: stamp,
    };
  };

  const exercise = (payload) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    store.importData(payload);
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    const snowball = new DebtSnowballUI(store, manager, () => {}, calc);
    const reconcile = new BankReconcileUI(store, manager, () => {}, () => {});
    const monthKey = `${Y}-${String(M + 1).padStart(2, "0")}`;

    store.autoSettleExpiredRecurring();
    store.closeOutExpiredAllocations();
    store.rollForwardAllocations();
    manager.applyRecurringTransactions(Y, M);
    snowball.ensureSnowballPaymentsForHorizon(Y, M);
    calc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
    calc.calculateMinimum();
    calc.getDayBalanceBreakdown(ds(Y, M, 5));
    calc.getBankView(Utils.formatDateString(new Date()));
    calc.getCarriedUnsettledList(ds(Y, M, 20));
    store.getAllocations();
    store.getFreeFundsAllocation();
    store.getUnsettledTransactions();
    store.getAllocationFloorSuggestion("r1");
    store.hasMonthlyNotes(monthKey);
    store.getMonthlyNotes(monthKey);
    snowball.getHistoricalDebtSnapshot(new Date(Y, M + 1, 1));
    snowball.getDebtSummaries(new Date(Y, M + 1, 1));
    const projection = snowball.calculateSnowballProjection(Y, M, true);
    snowball.calculateInfusionAllocations(projection);
    snowball.getPayoffDates();
    snowball.cleanupOrphanedDebtMinimums();
    reconcile._appPayeeVocabulary();
    reconcile._run([
      { date: ds(Y, M, 5), postedDate: ds(Y, M, 5), signed: -120, description: "RENT CO", pending: false, matched: false },
      { date: ds(Y, M, 9), postedDate: ds(Y, M, 10), signed: -60, description: "CARD PMT", pending: false, matched: false },
    ]);
    store.cancelPendingSave();
  };

  const SURFACES = [
    ["transaction", ["type", "description", "settled", "allocated", "hidden", "recurringId",
      "originalDate", "movedFrom", "originalRecurringId", "drawsFromAllocationId",
      "allocationDraws", "drawsFromRecurringId", "drawsFromPeriodDate", "drawAmount",
      "debtId", "debtRole",
      "debtName", "closeoutDate", "autoCloseout", "snowballMonth", "snowballGenerated",
      "modifiedInstance", "bankStatus", "_lastModified", "id"],
      (p, f, v) => Object.values(p.transactions).forEach((list) => list.forEach((t) => { t[f] = v; }))],
    ["recurring", ["type", "description", "recurrence", "startDate", "endDate", "daySpecific",
      "daySpecificData", "semiMonthlyDays", "semiMonthlyLastDay", "customInterval",
      "lastDayOfMonth", "businessDayAdjustment", "allocated", "autoCloseout", "freeFunds",
      "autoAdjustFloor", "floorAmount", "settled", "debtId", "debtRole", "debtName",
      "maxOccurrences", "_lastModified", "id"],
      (p, f, v) => p.recurringTransactions.forEach((r) => { r[f] = v; })],
    ["debt", ["name", "balance", "minPayment", "dueDay", "dueDayPattern", "recurrence",
      "dueStartDate", "businessDayAdjustment", "semiMonthlyDays", "semiMonthlyLastDay",
      "customInterval", "endDate", "maxOccurrences", "interestRate", "payoffPriority", "dueLastDay", "minRecurringId",
      "balanceAsOf", "interestFrom", "_lastModified", "id"],
      (p, f, v) => p.debts.forEach((d) => { d[f] = v; })],
    ["infusion", ["name", "amount", "date", "targetDebtId", "_lastModified", "id"],
      (p, f, v) => p.cashInfusions.forEach((i) => { i[f] = v; })],
    ["move", ["recurringId", "fromDate", "toDate", "movedAt"],
      (p, f, v) => Object.values(p.movedTransactions).forEach((mv) => { mv[f] = v; })],
    ["note", ["text", "_lastModified"],
      (p, f, v) => Object.values(p.monthlyNotes).forEach((n) => { n[f] = v; })],
  ];

  let runs = 0;
  SURFACES.forEach(([label, fields, mutate]) => {
    fields.forEach((field) => {
      BAD.forEach((bad) => {
        const payload = basePayload();
        mutate(payload, field, bad);
        runs++;
        try {
          exercise(payload);
        } catch (error) {
          const frame = ((error.stack || "").split("\n")[1] || "").trim();
          throw new Error(
            `${label}.${field} = ${JSON.stringify(bad)} threw: ${error.message}` +
              (frame ? `\n    ${frame}` : "")
          );
        }
      });
    });
  });

  console.log(`✅ ${runs} field/shape combinations walk every headless surface without throwing`);
}

// TEST 94: bank-reconcile actions must leave every other component consistent.
//
// The reconcile report's buttons are the app's only mutations that reach across
// three components at once: they rewrite the transactions map through
// TransactionStore, skip/move recurring occurrences through
// RecurringTransactionManager, and then re-render. Each one is covered
// individually somewhere; what is NOT covered is what they leave behind for
// everyone else — an allocation whose reserve no longer matches what was spent,
// a persisted row that lost its id (which _mergeById silently drops on the next
// sync), a duplicate id across two dates, a balance that only survives until
// the next reload, or a bank status the statement set and the action dropped (a
// fix-date Move rebuilt its copy without it; the report's re-run re-stamped the
// copy, so the loss only showed as that extra write).
console.log("TEST 94: Reconcile Actions Leave Every Component Consistent");
{
  // Pinned: the bank view only answers for days on/after the anchor (the 3rd)
  // and never after today, and the rows sit on the 7th-20th, so on the first
  // days of a month the bank-view check below would compare two nulls.
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 28, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    const now = new Date();
    const Y = now.getFullYear();
    const M = now.getMonth();
    const ds = (y, m, d) =>
      `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

    const makeContext = () => {
      localStorage.clear();
      const stamp = new Date().toISOString();
      const store = new TransactionStore();
      store.resetData();
      store.importData({
        transactions: {
          [ds(Y, M, 3)]: [
            { id: "anchor", amount: 1800, type: "balance", description: "Ending Balance", _lastModified: stamp },
          ],
          [ds(Y, M, 7)]: [
            { id: "u1", amount: 64.2, type: "expense", description: "PUBLIX", settled: false, _lastModified: stamp },
            { id: "b1", amount: 150, type: "expense", description: "Grocery Bucket",
              allocated: true, settled: true, _lastModified: stamp },
          ],
          [ds(Y, M, 12)]: [
            { id: "i1", amount: 1200, type: "income", description: "Paycheck", _lastModified: stamp },
          ],
        },
        monthlyBalances: {},
        recurringTransactions: [
          { id: "rw", amount: 22.5, type: "expense", description: "NETFLIX",
            recurrence: "monthly", startDate: ds(Y, M - 1, 9), _lastModified: stamp },
          // First occurrence THIS month, so _seriesShiftable actually offers the
          // whole-series shift — otherwise that mutation path is silently skipped.
          { id: "rs", amount: 15.75, type: "expense", description: "SPOTIFY",
            recurrence: "monthly", startDate: ds(Y, M, 18), _lastModified: stamp },
        ],
        debts: [], cashInfusions: [],
        skippedTransactions: {}, movedTransactions: {}, monthlyNotes: {},
        debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
        lastUpdated: stamp,
      });
      // The drawing expense goes in through addTransaction, NOT the import, so
      // the bucket is actually debited — importing a row that merely CLAIMS a
      // draw leaves the store inconsistent and the first mutation then "fixes"
      // it, which reads as a change and masks what the mutation really did.
      store.addTransaction(ds(Y, M, 7), {
        amount: 40, type: "expense", description: "Groceries", settled: false,
        drawsFromAllocationId: "b1",
      });
      const manager = new RecurringTransactionManager(store);
      const calc = new CalculationService(store, manager);
      const render = () => {
        manager.applyRecurringTransactions(Y, M);
        calc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
      };
      const reconcile = new BankReconcileUI(store, manager, render, () => {});
      render();
      return { store, manager, calc, reconcile, render };
    };

    const bucketRemaining = (store) => {
      const bucket = store.getAllocations().find((a) => a.description === "Grocery Bucket");
      return bucket ? bucket.remaining : null;
    };
    const drawnTotal = (store) => {
      let total = 0;
      const transactions = store.getTransactions();
      Object.keys(transactions).forEach((d) =>
        transactions[d].forEach((t) => {
          if (t.drawsFromAllocationId) total += Number(t.drawAmount) || 0;
        })
      );
      return Math.round(total * 100) / 100;
    };
    // Conservation alone cannot tell "the draw moved with the row" from "the draw
    // was dropped and the bucket refunded" — both keep bucket+drawn constant.
    const drawerCount = (store) => {
      let n = 0;
      const transactions = store.getTransactions();
      Object.keys(transactions).forEach((d) =>
        transactions[d].forEach((t) => { if (t.drawsFromAllocationId) n++; })
      );
      return n;
    };
    const persistedIds = (store) => {
      const persisted = store._filterPersistedTransactions(store.getTransactions());
      const ids = [];
      Object.keys(persisted).forEach((d) => persisted[d].forEach((t) => ids.push(t.id)));
      return ids;
    };
    const monthBalances = (calc) => {
      const daysInMonth = new Date(Y, M + 1, 0).getDate();
      const out = [];
      for (let d = 1; d <= daysInMonth; d++) out.push(calc.getRunningBalanceForDate(ds(Y, M, d)));
      return out;
    };
    const sameBalances = (a, b) =>
      a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.005);
    // The day detail's "In bank" figures as of today (dates left out: a Move
    // changes them by design).
    const bankView = (c) => {
      c.calc.invalidateCache();
      const v = c.calc.getBankView(Utils.formatDateString(new Date()));
      if (!v) throw new Error("the bank view has no open window on the pinned day");
      return JSON.stringify({
        posted: v.posted, available: v.available, pendingNet: v.pendingNet,
        expectedNet: v.expectedNet, notInBank: v.expected.map((e) => e.description).sort(),
      });
    };

    const ACTIONS = {
      "settle on the same day": (c) => {
        c.reconcile._run([
          { date: ds(Y, M, 7), postedDate: ds(Y, M, 7), signed: -64.2, description: "PUBLIX #123", pending: false, matched: false },
          { date: ds(Y, M, 7), postedDate: ds(Y, M, 7), signed: -40.0, description: "GROCERIES CO", pending: false, matched: false },
        ]);
        const pairs = c.reconcile.result.clearedUnsettled || [];
        pairs.slice().forEach((p) => c.reconcile._settle(p));
        return pairs.length;
      },
      "settle onto a later posted date (relocates)": (c) => {
        c.reconcile._run([
          { date: ds(Y, M, 7), postedDate: ds(Y, M, 9), signed: -64.2, description: "PUBLIX #123", pending: false, matched: false },
          { date: ds(Y, M, 7), postedDate: ds(Y, M, 10), signed: -40.0, description: "GROCERIES CO", pending: false, matched: false },
        ]);
        const pairs = c.reconcile.result.clearedUnsettled || [];
        pairs.slice().forEach((p) => c.reconcile._settle(p));
        return pairs.length;
      },
      "fix a drifted date": (c) => {
        c.reconcile._run([
          { date: ds(Y, M, 11), postedDate: ds(Y, M, 11), signed: -22.5, description: "NETFLIX.COM", pending: false, matched: false },
        ]);
        const pair = (c.reconcile.result.dateDrifted || [])[0];
        // A Move only corrects WHEN the money moved: whatever the run just
        // stamped on the entry has to travel with it (checked below).
        if (pair) {
          const row = c.store.getTransactions()[pair.app.date][c.reconcile._currentIndex(pair.app)];
          if (!row || !row.bankStatus) {
            throw new Error(`"fix a drifted date": the run stamped no bank status, so the view check would pin nothing`);
          }
          c.bankViewBefore = bankView(c);
          c.reconcile._fixDate(pair);
        }
        return pair ? 1 : 0;
      },
      "shift a whole series": (c) => {
        c.reconcile._run([
          { date: ds(Y, M, 20), postedDate: ds(Y, M, 20), signed: -15.75, description: "SPOTIFY USA", pending: false, matched: false },
        ]);
        const pair = (c.reconcile.result.dateDrifted || []).find((p) => p.seriesShiftable);
        if (pair) c.reconcile._shiftSeries(pair);
        return pair ? 1 : 0;
      },
      "fix an amount": (c) => {
        c.reconcile._run([
          { date: ds(Y, M, 7), postedDate: ds(Y, M, 7), signed: -70.0, description: "PUBLIX #123", pending: false, matched: false },
        ]);
        const pair = (c.reconcile.result.reviewPairs || [])[0];
        if (pair) c.reconcile._fixAmount(pair);
        return pair ? 1 : 0;
      },
      "add a missing bank row": (c) => {
        c.reconcile._run([
          { date: ds(Y, M, 15), postedDate: ds(Y, M, 15), signed: -31.99, description: "WAWA 4412", pending: false, matched: false },
        ]);
        const row = (c.reconcile.result.missingFromApp || [])[0];
        if (row) c.reconcile._addBankRow(row, true);
        return row ? 1 : 0;
      },
    };

    Object.entries(ACTIONS).forEach(([label, run]) => {
      const c = makeContext();
      const bucketBefore = bucketRemaining(c.store);
      const drawnBefore = drawnTotal(c.store);
      const drawersBefore = drawerCount(c.store);

      // Count what the report's own re-run (every action ends in
    // _afterMutation -> _run) finds to re-stamp. An action has to leave each
    // entry as the statement describes it: a re-stamp means it dropped a bank
    // status the first run had set, and the re-run only papered over it — and
    // only because this statement still matches the entry.
    let restamps = 0;
    let firstRunDone = false;
    const realRun = c.reconcile._run.bind(c.reconcile);
    const realStamp = c.reconcile._stampBankStatuses.bind(c.reconcile);
    c.reconcile._run = (rows) => {
      const result = realRun(rows);
      firstRunDone = true;
      return result;
    };
    c.reconcile._stampBankStatuses = (...args) => {
      const wrote = realStamp(...args);
      if (firstRunDone && wrote) restamps++;
      return wrote;
    };
    const applied = run(c);
      // A scenario that produces no pair proves nothing — fail loudly rather than
      // reporting a pass for a path that never ran.
      if (!applied) {
        throw new Error(`"${label}" produced no actionable pair; the path was never exercised`);
      }
      c.render();

      const bucketAfter = bucketRemaining(c.store);
      const drawnAfter = drawnTotal(c.store);
      if (
        bucketAfter !== null &&
        Math.abs(bucketAfter + drawnAfter - (bucketBefore + drawnBefore)) > 0.005
      ) {
        throw new Error(
          `"${label}": the allocation reserve was not conserved — ` +
            `${bucketBefore}+${drawnBefore} became ${bucketAfter}+${drawnAfter}`
        );
      }
      // None of these actions changes what was SPENT, so the bucket must not move
      // and no row may quietly stop being billed against it.
      if (bucketAfter !== null && Math.abs(bucketAfter - bucketBefore) > 0.005) {
        throw new Error(`"${label}": the bucket's remaining moved ${bucketBefore} -> ${bucketAfter}`);
      }
      const drawersAfter = drawerCount(c.store);
      if (drawersAfter < drawersBefore) {
        throw new Error(
          `"${label}": a row stopped drawing from its bucket (${drawersBefore} -> ${drawersAfter})`
        );
      }

      if (restamps > 0) {
      throw new Error(
        `"${label}": the report's re-run had to re-stamp ${restamps} time(s) — ` +
          `the action dropped a bank status the statement had set`
      );
    }
    if (c.bankViewBefore !== undefined) {
        const after = bankView(c);
        if (after !== c.bankViewBefore) {
          throw new Error(
            `"${label}": the bank view moved — a re-dated entry lost its bank status\n` +
              `    before ${c.bankViewBefore}\n    after  ${after}`
          );
        }
      }

      const ids = persistedIds(c.store);
      if (ids.some((id) => !id)) {
        throw new Error(`"${label}": a persisted row lost its id — _mergeById would drop it on sync`);
      }
      const duplicates = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
      if (duplicates.length) {
        throw new Error(`"${label}": the same id lives at two dates: ${duplicates.join(", ")}`);
      }

      const live = monthBalances(c.calc);
      if (live.some((v) => !Number.isFinite(v))) {
        throw new Error(`"${label}": produced a non-finite balance`);
      }
      c.render();
      if (!sameBalances(live, monthBalances(c.calc))) {
        throw new Error(`"${label}": a repeat render changed the balances`);
      }

      c.store.saveData(true);
      const reloaded = new TransactionStore();
      const reloadedManager = new RecurringTransactionManager(reloaded);
      const reloadedCalc = new CalculationService(reloaded, reloadedManager);
      reloadedManager.applyRecurringTransactions(Y, M);
      reloadedCalc.updateMonthlyBalances(new Date(Y, M, 1, 12, 0, 0));
      const afterReload = monthBalances(reloadedCalc);
      if (!sameBalances(live, afterReload)) {
        const i = live.findIndex((v, j) => Math.abs(v - afterReload[j]) >= 0.005);
        throw new Error(
          `"${label}": a reload changed the balance on day ${i + 1}: ${live[i]} -> ${afterReload[i]}`
        );
      }
      c.store.cancelPendingSave();
      reloaded.cancelPendingSave();
    });

    console.log(
      `✅ ${Object.keys(ACTIONS).length} reconcile actions conserve reserves, ids, balances, reloads and the bank view`
    );
  } finally {
    global.Date = RealDate;
  }
}

// TEST 95: an edit made at ANY await boundary of a sync must survive it.
//
// TEST 67 pins one such moment (during the merge GET). This walks EVERY await
// in both saveToCloud and loadFromCloud and injects the user's next keystroke
// there. That matters because the failure is not "the push is wrong" — it is
// "the edit is destroyed in memory AND on disk", silently, because the merged
// result is imported over the live map. Auto-sync pushes ten seconds after
// every change, so this window is open constantly. Validated by moving the
// local snapshot back before the round trip (the shape this bug had), which
// lights up boundaries 2 and 3 with "lost from memory; lost from localStorage".
async function runAwaitBoundaryRaceTest() {
  console.log("TEST 95: An Edit At Any Sync Await Boundary Survives");

  const MARK = "TYPED MID-FLIGHT";
  const EDIT_DATE = "2026-08-20";
  const hasEdit = (map) =>
    !!map &&
    Array.isArray(map[EDIT_DATE]) &&
    map[EDIT_DATE].some((t) => t.description === MARK);

  const remoteData = () => ({
    transactions: {
      "2026-07-01": [
        { id: "r1", amount: 5, type: "expense", description: "Remote only",
          _lastModified: "2026-07-01T00:00:00Z" },
      ],
    },
    monthlyBalances: {}, recurringTransactions: [], skippedTransactions: {},
    movedTransactions: {}, debts: [], cashInfusions: [], monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
    _deletedItems: { transactions: [], recurringTransactions: [], debts: [], cashInfusions: [], skips: [] },
    lastUpdated: "2026-07-01T00:00:00Z",
  });

  const prevFetch = global.fetch;
  const prevDoc = global.document;
  const prevShow = Utils.showLoading;
  const prevHide = Utils.hideLoading;
  Utils.showLoading = () => {};
  Utils.hideLoading = () => {};
  global.document = {
    addEventListener: () => {}, removeEventListener: () => {},
    querySelector: () => null, getElementById: () => null, querySelectorAll: () => [],
    createElement: () => ({
      style: {}, setAttribute() {}, addEventListener() {},
      textContent: "", title: "", remove() {}, appendChild() {},
      classList: { add() {}, remove() {} },
    }),
    body: { appendChild() {}, classList: { contains: () => false } },
  };

  const runScenario = async (operation, injectAtStep) => {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    store.cancelPendingSave();
    store.addTransaction("2026-08-01", { amount: 10, type: "expense", description: "Before" });
    store.flushPendingSave();

    const sync = new CloudSync(store, () => {});
    if (operation === "load") {
      // loadFromCloud only merges when it believes local has moved on.
      sync._lastSyncTime = new Date(Date.now() - 60000);
      // ...and a merge schedules a push-back 500ms later. That timer would fire
      // long after this test restored the fetch/document stubs, so the process
      // would die on a stray saveToCloud with nothing left to talk to.
      sync.autoSyncEnabled = false;
    }

    let step = 0;
    let injected = false;
    let patchBody = null;
    const injectEdit = () => {
      if (injected) return;
      injected = true;
      store.addTransaction(EDIT_DATE, { amount: 77.77, type: "expense", description: MARK });
      store.flushPendingSave();
    };
    const boundary = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      step++;
      if (step === injectAtStep) injectEdit();
    };

    sync.getCloudCredentialsAsync = async () => {
      await boundary();
      return { token: "tok", gistId: "gid" };
    };

    const etagHeaders = { get: () => '"etag-x"' };
    global.fetch = async (url, opts) => {
      if (opts && opts.method === "PATCH") {
        await boundary();
        patchBody = JSON.parse(opts.body);
        return { ok: true, status: 200, headers: etagHeaders };
      }
      await boundary();
      return {
        ok: true, status: 200, headers: etagHeaders,
        json: async () => {
          await boundary();
          return {
            files: { "cashflow_data.json": { content: JSON.stringify(remoteData()), truncated: false } },
          };
        },
      };
    };

    if (operation === "save") await sync.saveToCloud(true);
    else await sync.loadFromCloud(true);

    sync.cancelPendingCloudSave();
    sync.stopHeartbeat();
    return { store, injected, patchBody };
  };

  try {
    let exercised = 0;
    for (const operation of ["save", "load"]) {
      for (let at = 1; at <= 8; at++) {
        const result = await runScenario(operation, at);
        // Past the last await of this operation — nothing to test there.
        if (!result.injected) continue;
        exercised++;
        const label = `${operation} @ await #${at}`;

        if (!hasEdit(result.store.getTransactions())) {
          throw new Error(`${label}: the edit was destroyed in memory`);
        }
        const stored = JSON.parse(localStorage.getItem("transactions") || "{}");
        if (!hasEdit(stored)) {
          throw new Error(`${label}: the edit was destroyed on disk`);
        }
        if (operation === "save") {
          const pushed = result.patchBody
            ? JSON.parse(result.patchBody.files["cashflow_data.json"].content).transactions
            : null;
          // A push that already happened cannot carry a later edit — but then
          // the edit must still be pending, so the next sync takes it.
          const queued =
            !!result.store.lastUpdated && new Date(result.store.lastUpdated).getTime() > 0;
          if (!hasEdit(pushed) && !queued) {
            throw new Error(`${label}: the edit reached neither the cloud copy nor the queue`);
          }
        }
        // ...and the merge itself must not be lost to the race.
        if (!(result.store.getTransactions()["2026-07-01"] || []).some((t) => t.id === "r1")) {
          throw new Error(`${label}: the remote-only row was lost`);
        }
        result.store.cancelPendingSave();
      }
    }
    if (exercised < 6) {
      throw new Error(`Setup: only ${exercised} await boundaries were exercised`);
    }
    console.log(`✅ ${exercised} sync await boundaries keep a concurrent edit in memory, on disk and in flight`);
  } finally {
    global.fetch = prevFetch;
    global.document = prevDoc;
    Utils.showLoading = prevShow;
    Utils.hideLoading = prevHide;
  }
}

// TEST 96: a SKIPPED occurrence ENDS the period before it and holds nothing.
//
// "Which period of a rolling allocation series is current?" and "does that
// period hold money?" are different questions, and six readers have to answer
// both the same way: getAllocations (the drawable list), _reservedTotalIndex
// (what the anchors hold back), closeOutExpiredAllocations and
// _collapseSupersededRollingAllocations (the sweeps that retire old periods),
// addRecurringTransactionToDate (which refuses to re-materialize a retired
// one), and the Allocated modal's own scan.
//
// The rule used to be "the latest UNSKIPPED occurrence on/before today", which
// answered both questions at once and got the first one wrong: skipping this
// week handed the role back to LAST week's bucket, so a skip quietly EXTENDED
// the previous period's reserve instead of releasing it — the money stayed
// committed against every projected balance for another period, with the
// skipped row on screen implying the opposite. Skipping that bucket in turn
// promoted the one before it, at its full definition amount, and so on back to
// the series' start date.
//
// Now the newest occurrence on/before today wins whether or not it is skipped;
// a skipped winner simply offers nothing. What was already drawn from the
// bucket it retires stays a real expense, exactly as on an ordinary turnover.
console.log("TEST 96: A Skipped Occurrence Ends The Period Before It");
{
  const now = new Date();
  const dayMs = 86400000;
  const ds = (offset) => Utils.formatDateString(new Date(now.getTime() + offset * dayMs));
  const todayStr = ds(0);
  const lastPeriod = ds(-7);

  // Explicit rows rather than expansion, so the two periods under test are
  // pinned to known dates regardless of what day the suite runs on.
  const setup = ({ drawn = false, skipToday = false, noRender = false } = {}) => {
    localStorage.clear();
    const stamp = new Date().toISOString();
    const store = new TransactionStore();
    store.resetData();
    store.importData({
      transactions: {
        [ds(-30)]: [
          { id: "anchor", amount: 2000, type: "balance", description: "Ending Balance", _lastModified: stamp },
        ],
        [lastPeriod]: [
          { id: "b1", amount: 200, type: "expense", description: "Grocery Bucket",
            recurringId: "rb", allocated: true, settled: true,
            modifiedInstance: true, _lastModified: stamp },
        ],
        [todayStr]: [
          { id: "b2", amount: 200, type: "expense", description: "Grocery Bucket",
            recurringId: "rb", allocated: true, settled: true,
            modifiedInstance: true, _lastModified: stamp },
        ],
      },
      monthlyBalances: {},
      recurringTransactions: [
        { id: "rb", amount: 200, type: "expense", description: "Grocery Bucket",
          recurrence: "weekly", startDate: ds(-30),
          allocated: true, settled: true, _lastModified: stamp },
      ],
      debts: [], cashInfusions: [],
      skippedTransactions: {}, movedTransactions: {}, monthlyNotes: {},
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
      lastUpdated: stamp,
    });
    const manager = new RecurringTransactionManager(store);
    const calc = new CalculationService(store, manager);
    if (drawn) {
      // Spend $50 of LAST period's bucket, billed against it.
      store.addTransaction(ds(-6), {
        amount: 50, type: "expense", description: "Groceries",
        settled: true, drawsFromAllocationId: "b1",
      });
    }
    // Skipped BEFORE the first render, which is how it happens in the app: the
    // occurrence is already on screen when the user skips it. Skipping after a
    // render would test nothing, because the ordinary turnover would already
    // have retired last period's bucket.
    if (skipToday) {
      manager.toggleSkipTransaction(todayStr, "rb");
    }
    const render = () => {
      store.closeOutExpiredAllocations();
      store.rollForwardAllocations();
      calc.invalidateCache();
      calc.updateMonthlyBalances(new Date());
    };
    if (!noRender) render();
    return { store, manager, calc, render };
  };
  const bucketOf = (store, id = "rb") => store.getAllocations().find((a) => a.recurringId === id);
  // Transcribed from js/app.js showAllocatedTransactions — the modal elects the
  // live rolling bucket itself, so it has to be checked, not assumed.
  const modalListsDate = (store, id = "rb") => {
    const transactions = store.getTransactions();
    const live = new Map();
    Object.keys(transactions).forEach((date) => {
      if (date > todayStr) return;
      transactions[date].forEach((t) => {
        if (t.hidden === true || t.allocated !== true) return;
        if (t.autoCloseout === true || !t.recurringId) return;
        const cur = live.get(t.recurringId);
        if (!cur || date > cur) live.set(t.recurringId, date);
      });
    });
    const liveDate = live.get(id);
    if (!liveDate) return null;
    return store.isTransactionSkipped(liveDate, id) ? null : liveDate;
  };

  // (a) Skipping this period releases what LAST period had left, even when it
  //     had been drawn from — and the draw survives as an ordinary expense.
  {
    // Baseline, same data without the skip: the ordinary turnover. Today's
    // bucket is live at its own $200, last period's $150 remainder was
    // released when today arrived, and the $50 spent stays spent.
    {
      const plain = setup({ drawn: true });
      const live = bucketOf(plain.store);
      if (!live || live.date !== todayStr || Math.abs(live.remaining - 200) > 0.005) {
        throw new Error(`baseline: today's bucket should be live at 200, got ${JSON.stringify(live)}`);
      }
      if (Math.abs(plain.calc.getReservedTotalOnOrBefore(todayStr) - 200) > 0.005) {
        throw new Error("baseline: today's bucket should reserve 200");
      }
      // 2000 anchored - 50 spent - 200 reserved by the live bucket.
      if (Math.abs(plain.calc.getRunningBalanceForDate(todayStr) - 1750) > 0.005) {
        throw new Error(`baseline balance was ${plain.calc.getRunningBalanceForDate(todayStr)}, expected 1750`);
      }
      plain.store.cancelPendingSave();
    }

    const { store, calc, render } = setup({ drawn: true, skipToday: true });
    render();

    if (bucketOf(store)) {
      throw new Error(`a skipped period must offer no bucket, got ${JSON.stringify(bucketOf(store))}`);
    }
    if (modalListsDate(store) !== null) {
      throw new Error(`the Allocated modal still lists ${modalListsDate(store)}`);
    }
    const reserved = calc.getReservedTotalOnOrBefore(todayStr);
    if (Math.abs(reserved) > 0.005) {
      throw new Error(`a skipped period must reserve nothing, held ${reserved}`);
    }
    // Last period's $150 remainder returns to the balance: 2000 anchored
    // - 50 spent, with nothing reserved. Under the old rule the skip handed
    // the role back to that bucket and the $150 stayed committed (1800).
    const balanceAfter = calc.getRunningBalanceForDate(todayStr);
    if (Math.abs(balanceAfter - 1950) > 0.005) {
      throw new Error(`skipping should release the retired bucket: balance ${balanceAfter}, expected 1950`);
    }
    // ...while the $50 already spent stays spent.
    const spend = (store.getTransactions()[ds(-6)] || []).find((t) => t.description === "Groceries");
    if (!spend || Math.abs(spend.amount - 50) > 0.005) {
      throw new Error("the draw must survive its bucket being retired");
    }
    // The retired bucket was persisted, so every device must follow.
    if (store.findTransactionById("b1")) {
      throw new Error("the retired bucket row is still in the map");
    }
    if (!(store._deletedItems.transactions || []).some((e) => e && e.id === "b1")) {
      throw new Error("retiring a persisted bucket must tombstone it for sync");
    }
    store.cancelPendingSave();
  }

  // (b) The retired period must not come BACK — not on a later render, not
  //     through expansion, and not by skipping it too (which used to walk the
  //     live bucket backwards one period at a time, forever). What this half
  //     observes is the SWEEP: with the sweep correct, a row the expansion
  //     guard or the collapse pass wrongly re-created is deleted again before
  //     anything reads it, so reverting either of those two alone does not
  //     move a figure here. They are kept in step with the same rule anyway —
  //     the cost of disagreeing is churn now and a wrong reserve the moment a
  //     cached month is replayed without a sweep in between (see TEST 87).
  {
    const { store, manager, calc, render } = setup({ skipToday: true });
    render();
    manager.applyRecurringTransactions(now.getFullYear(), now.getMonth());
    render();
    render();
    if (bucketOf(store)) {
      throw new Error(`expansion resurrected a retired period: ${JSON.stringify(bucketOf(store))}`);
    }
    if (Math.abs(calc.getReservedTotalOnOrBefore(todayStr)) > 0.005) {
      throw new Error("a resurrected period is reserving money");
    }
    const stillThere = Object.keys(store.getTransactions())
      .filter((d) => d < todayStr)
      .filter((d) => store.getTransactions()[d].some((t) => t.recurringId === "rb"));
    if (stillThere.length > 0) {
      throw new Error(`retired periods left in the map: ${stillThere.join(",")}`);
    }
    store.cancelPendingSave();
  }

  // (c) Unskipping puts THIS period's bucket back — its own, not the retired
  //     one's leftovers.
  {
    const { store, manager, calc, render } = setup({ skipToday: true });
    render();
    manager.toggleSkipTransaction(todayStr, "rb");
    render();
    const back = bucketOf(store);
    if (!back || back.date !== todayStr || Math.abs(back.remaining - 200) > 0.005) {
      throw new Error(`unskipping must restore this period's bucket: ${JSON.stringify(back)}`);
    }
    if (Math.abs(calc.getReservedTotalOnOrBefore(todayStr) - 200) > 0.005) {
      throw new Error("the reserve index disagrees with the restored bucket");
    }
    if (modalListsDate(store) !== todayStr) {
      throw new Error("the Allocated modal disagrees with the restored bucket");
    }
    store.cancelPendingSave();
  }

  // (d) A "this and future" split hands the live period to the new series
  //     intact. The split ends the old series before today, and an ended
  //     series has no live bucket, so a drawn bucket left on the old id was
  //     forfeited (its drawer left dangling) while the new series expanded a
  //     fresh, full-price bucket for the same period. The split migrates the
  //     persisted bucket instead, and all the readers name it: the drawable
  //     list, the reserve index, the Allocated modal and the sweeps.
  {
    const { store, manager, calc, render } = setup({ noRender: true });
    store.addTransaction(todayStr, {
      amount: 50, type: "expense", description: "Groceries",
      settled: true, drawsFromAllocationId: "b2",
    });
    const idx = store.getTransactions()[lastPeriod].findIndex((t) => t.id === "b1");
    manager.editTransaction(lastPeriod, idx,
      { amount: 200, type: "expense", description: "Food Bucket" }, "future");
    const newDef = store.getRecurringTransactions().find((rt) => rt.id !== "rb");
    if (!newDef) throw new Error("(d) the split created no new series");
    render();
    render();
    const live = bucketOf(store, newDef.id);
    if (!live || live.id !== "b2" || live.date !== todayStr || Math.abs(live.remaining - 150) > 0.005) {
      throw new Error(`(d) the drawn bucket must stay live under the new series at 150, got ${JSON.stringify(live)}`);
    }
    if (bucketOf(store, "rb")) {
      throw new Error("(d) the ended series still offers a bucket");
    }
    if (Math.abs(calc.getReservedTotalOnOrBefore(todayStr) - 150) > 0.005) {
      throw new Error(`(d) the reserve index holds ${calc.getReservedTotalOnOrBefore(todayStr)}, expected 150`);
    }
    if (modalListsDate(store, newDef.id) !== todayStr || modalListsDate(store, "rb") !== null) {
      throw new Error("(d) the Allocated modal disagrees with the live bucket");
    }
    const liveRows = Object.keys(store.getTransactions())
      .filter((d) => d <= todayStr)
      .flatMap((d) => store.getTransactions()[d])
      .filter((t) => t.allocated === true && (t.recurringId === "rb" || t.recurringId === newDef.id));
    if (liveRows.length !== 1 || liveRows[0].id !== "b2" || liveRows[0].description !== "Food Bucket") {
      throw new Error(`(d) exactly the migrated bucket may remain, got ${JSON.stringify(liveRows)}`);
    }
    // 2000 anchored - 50 spent - 150 still reserved.
    const bal = calc.getRunningBalanceForDate(todayStr);
    if (Math.abs(bal - 1800) > 0.005) {
      throw new Error(`(d) balance ${bal}, expected 1800`);
    }
    store.cancelPendingSave();
  }

  // (e) A period re-dated from the day detail. The copy is a one-time row, so
  //     before it was pinned to its period it rolled forward forever and the
  //     readers split at the next turnover: the drawable list, the reserve
  //     index and the Allocated modal all carried two Groceries buckets while
  //     the series' own sweeps saw one. The skipped original keeps marking the
  //     period as current (holding nothing), and the pinned copy retires the
  //     day the next period lands, so every reader names exactly one bucket
  //     at every date. Clock pinned: the turnover has to be crossed.
  {
    const RealDate = Date;
    let FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
    class FrozenDate extends RealDate {
      constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
      static now() { return FIXED.getTime(); }
    }
    global.Date = FrozenDate;
    let store = null;
    try {
      localStorage.clear();
      store = new TransactionStore();
      store.resetData();
      const manager = new RecurringTransactionManager(store);
      const calc = new CalculationService(store, manager);
      store.addTransaction("2026-09-20", { amount: 1000, type: "balance", description: "Ending Balance" });
      store.addRecurringTransaction({ id: "wk", startDate: "2026-09-07", amount: 100, type: "expense",
        description: "Groceries", recurrence: "weekly", allocated: true, settled: true });
      const render = () => {
        store.closeOutExpiredAllocations();
        store.rollForwardAllocations();
        const n = new Date();
        manager.applyRecurringTransactions(n.getFullYear(), n.getMonth());
        manager.applyRecurringTransactions(n.getFullYear(), n.getMonth() + 1);
        manager._collapseSupersededRollingAllocations();
        store.closeOutExpiredAllocations();
        calc.invalidateCache();
        calc.updateMonthlyBalances(n);
      };
      render();
      // The real day-detail date edit: this period's bucket, 9/28 -> 9/29.
      const ui = Object.create(TransactionUI.prototype);
      Object.assign(ui, { store, recurringManager: manager, calculationService: calc,
        onUpdate() {}, cloudSync: null, showTransactionDetails() {} });
      const D = "2026-09-28";
      const idx = store.getTransactions()[D].findIndex((t) => t.recurringId === "wk");
      const prevFields = global.__domFields;
      global.__domFields = {
        [`edit-amount-${D}-${idx}`]: "100", [`edit-type-${D}-${idx}`]: "expense",
        [`edit-description-${D}-${idx}`]: "Groceries", [`edit-date-${D}-${idx}`]: "2026-09-29",
        [`edit-recurrence-${D}-${idx}`]: "this",
      };
      try {
        ui.saveEdit(D, idx, store.getTransactions()[D][idx].id);
      } finally {
        global.__domFields = prevFields;
      }
      if (!(store.getTransactions()["2026-09-29"] || []).some((t) => t.originalRecurringId === "wk")) {
        throw new Error("(e) setup: the period did not move");
      }

      const readers = () => {
        const today = Utils.formatDateString(new Date());
        const tx = store.getTransactions();
        const isGroceries = (t) => t.recurringId === "wk" || t.originalRecurringId === "wk";
        // Rows actually holding money (what the anchors hold back).
        const held = [];
        // The Allocated modal: the live rolling bucket (unless skipped), plus
        // the entered buckets on/before today (transcribed from app.js).
        const liveRolling = new Map();
        Object.keys(tx).forEach((d) => {
          if (d > today) return;
          tx[d].forEach((t) => {
            if (t.allocated !== true || !isGroceries(t)) return;
            if (!(t.recurringId && store.isTransactionSkipped(d, t.recurringId))) {
              held.push(`${d}:${t.amount}`);
            }
            if (t.autoCloseout === true || !t.recurringId) return;
            const cur = liveRolling.get(t.recurringId);
            if (!cur || d > cur) liveRolling.set(t.recurringId, d);
          });
        });
        const modal = [];
        Object.keys(tx).forEach((d) => {
          if (d > today) return;
          tx[d].forEach((t) => {
            if (t.allocated !== true || !isGroceries(t)) return;
            const liveDate = t.recurringId && t.autoCloseout !== true ? liveRolling.get(t.recurringId) : undefined;
            if (liveDate) {
              if (d === liveDate && !store.isTransactionSkipped(d, t.recurringId)) modal.push(`${d}:${t.amount}`);
              return;
            }
            if (t._lastModified) modal.push(`${d}:${t.amount}`);
          });
        });
        return {
          drawable: store.getAllocations(today).map((a) => `${a.date}:${a.remaining}`).sort(),
          held: held.sort(),
          modal: modal.sort(),
          reserved: calc.getReservedTotalOnOrBefore(today),
        };
      };
      for (const [m, d] of [[8, 29], [9, 4], [9, 5], [9, 6], [9, 12]]) {
        FIXED = new RealDate(2026, m, d, 12, 0, 0);
        render();
        render();
        const r = readers();
        const on = Utils.formatDateString(new Date());
        if (r.drawable.length !== 1) {
          throw new Error(`(e) on ${on} ${r.drawable.length} Groceries buckets are drawable: ${JSON.stringify(r)}`);
        }
        if (JSON.stringify(r.held) !== JSON.stringify(r.drawable) ||
            JSON.stringify(r.modal) !== JSON.stringify(r.drawable)) {
          throw new Error(`(e) on ${on} the readers disagree: ${JSON.stringify(r)}`);
        }
        if (Math.abs(r.reserved - 100) > 0.005) {
          throw new Error(`(e) on ${on} the reserve index holds ${r.reserved}, expected one period (100)`);
        }
      }
    } finally {
      global.Date = RealDate;
      if (store) store.cancelPendingSave();
    }
  }

  console.log("✅ A skipped period retires the one before it, holds nothing, and never walks backwards");
}

// TEST 97: the snowball's daily floor is normalized wherever it arrives from.
//
// The settings form has always rejected a negative floor. Nothing else did:
// loadData, importData and setDebtSnowballSettings each coerced it with
// _finiteNumber, which happily keeps a negative. That is not cosmetic — the
// projection asks whether `forwardMinChecking - dailyFloor` covers a payoff, so
// a negative floor lets it schedule payoffs that drive the projected balance
// BELOW zero and then reports a payoff date that cannot happen. One choke point
// now (_normalizeDailyFloor), used by all three.
console.log("TEST 97: The Daily Floor Is Normalized Everywhere It Arrives");
{
  const CASES = [
    [-50, 0], [-0.01, 0], [0, 0], [75, 75], [12.5, 12.5],
    ["-1e999", 0], ["1e999", 0], ["abc", 0], [null, 0], [undefined, 0],
    [NaN, 0], [-Infinity, 0], [-0, 0],
  ];

  const base = {
    transactions: {}, monthlyBalances: {}, recurringTransactions: [], debts: [],
    cashInfusions: [], skippedTransactions: {},
    movedTransactions: {}, monthlyNotes: {}, lastUpdated: new Date().toISOString(),
  };

  CASES.forEach(([input, expected]) => {
    // (a) through importData
    localStorage.clear();
    const imported = new TransactionStore();
    imported.resetData();
    imported.importData({
      ...base,
      debtSnowballSettings: { dailyFloor: input, extraPaymentStartMonth: "", autoGenerate: false },
    });
    const viaImport = imported.getDebtSnowballSettings().dailyFloor;
    if (viaImport !== expected || Object.is(viaImport, -0)) {
      throw new Error(
        `importData kept dailyFloor ${JSON.stringify(input)} as ${viaImport}, expected ${expected}`
      );
    }

    // (b) through the setter
    imported.setDebtSnowballSettings({
      dailyFloor: input, extraPaymentStartMonth: "", autoGenerate: false,
    });
    const viaSetter = imported.getDebtSnowballSettings().dailyFloor;
    if (viaSetter !== expected || Object.is(viaSetter, -0)) {
      throw new Error(
        `setDebtSnowballSettings kept dailyFloor ${JSON.stringify(input)} as ${viaSetter}, expected ${expected}`
      );
    }

    // (c) through a reload (loadData reads the value it just wrote, but a blob
    //     written by an older build can still carry a negative)
    imported.saveData(false);
    localStorage.setItem(
      "debtSnowballSettings",
      JSON.stringify({ dailyFloor: input, extraPaymentStartMonth: "", autoGenerate: false })
    );
    const reloaded = new TransactionStore();
    const viaLoad = reloaded.getDebtSnowballSettings().dailyFloor;
    if (viaLoad !== expected || Object.is(viaLoad, -0)) {
      throw new Error(
        `loadData kept dailyFloor ${JSON.stringify(input)} as ${viaLoad}, expected ${expected}`
      );
    }
    imported.cancelPendingSave();
    reloaded.cancelPendingSave();
  });

  console.log(`✅ ${CASES.length} daily-floor inputs normalize identically through load, import and the setter`);
}

// TEST 98: two long-standing latent hazards — a null-coerced date comparison,
// and comparators that never return 0.
//
// (a) `Utils.parseDateString(x) <= Utils.parseDateString(y)` looks like a date
// comparison and is not: `null <= aDate` coerces null to 0 and the date to its
// timestamp, so it is ALWAYS true. That exact shape blanked the calendar once
// already (the startDate gate in applyRecurringTransactions). One more site had
// it — importData's pre-2.0 `isRecurring` binding — where a series with an
// unparseable startDate matched every legacy row and bound it to the wrong
// series.
//
// (b) `a < b ? -1 : 1` never returns 0, so it tells the engine that two EQUAL
// keys are each greater than the other. That is an inconsistent comparator: the
// engine may order them however it likes, and equal keys can come back in a
// different order than they went in. Three sorts had it. This is a source
// guard, because the comparators are inline arrow functions with no seam to
// call — and because the point is to stop the pattern coming back.
console.log("TEST 98: No Null-Coerced Date Comparisons Or Two-Way Comparators");
{
  const jsFiles = fs
    .readdirSync(jsDir)
    .filter((f) => f.endsWith(".js"))
    .map((f) => ({ file: f, src: fs.readFileSync(path.join(jsDir, f), "utf8") }));

  // (a) A parseDateString result compared with <, <=, > or >= against another
  //     parseDateString result, on one line, with no null guard between them.
  // Comments are stripped before both scans: the fixes explain each pattern by
  // quoting it, and a guard that trips on its own explanation is useless.
  const codeOf = (line) => line.replace(/\/\/.*$/, "");
  const coerced = [];
  jsFiles.forEach(({ file, src: source }) => {
    source.split("\n").forEach((line, i) => {
      const code = codeOf(line);
      if (!/parseDateString\([^)]*\)\s*(<=|>=|<|>)\s*(Utils\.)?parseDateString\(/.test(code)) {
        return;
      }
      coerced.push(`${file}:${i + 1}  ${line.trim()}`);
    });
  });
  if (coerced.length) {
    throw new Error(
      "parseDateString results compared directly — `null <= aDate` is `0 <= ms`, " +
        "which is always true:\n  " + coerced.join("\n  ")
    );
  }

  // (b) Two-way comparators.
  const twoWay = [];
  jsFiles.forEach(({ file, src: source }) => {
    source.split("\n").forEach((line, i) => {
      const code = codeOf(line);
      if (!/\?\s*-1\s*:\s*1\b/.test(code)) return;
      twoWay.push(`${file}:${i + 1}  ${line.trim()}`);
    });
  });
  if (twoWay.length) {
    throw new Error(
      "comparator(s) that never return 0 — equal keys claim to be greater than " +
        "each other, so their order is implementation-defined:\n  " + twoWay.join("\n  ")
    );
  }

  // Vacuity guard: both scans must actually be looking at the sources.
  const totalLines = jsFiles.reduce((n, f) => n + f.src.split("\n").length, 0);
  if (jsFiles.length < 20 || totalLines < 15000) {
    throw new Error(
      `only ${jsFiles.length} files / ${totalLines} lines scanned; the sweep is not reading the sources`
    );
  }

  // And the behaviour behind (a): a series whose startDate cannot be read must
  // not claim every legacy row.
  {
    localStorage.clear();
    const store = new TransactionStore();
    store.resetData();
    store.importData({
      transactions: {
        "2026-08-10": [
          // A pre-2.0 row: no recurringId, just the isRecurring flag.
          { amount: 50, type: "expense", description: "Gym", isRecurring: true },
        ],
      },
      monthlyBalances: {},
      recurringTransactions: [
        { id: "broken", amount: 50, type: "expense", description: "Gym",
          recurrence: "monthly", startDate: "not-a-date" },
      ],
      debts: [], cashInfusions: [], skippedTransactions: {},
      movedTransactions: {}, monthlyNotes: {},
      debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
      lastUpdated: new Date().toISOString(),
    });
    const rows = store.getTransactions()["2026-08-10"] || [];
    const bound = rows.find((t) => t.recurringId === "broken");
    if (bound) {
      throw new Error(
        "a legacy row was bound to a series whose startDate cannot be read"
      );
    }
    store.cancelPendingSave();
  }

  console.log(
    `✅ ${jsFiles.length} source files carry no null-coerced date comparison and no two-way comparator`
  );
}

// TEST 99: An expense can be SPLIT across several allocation buckets, so every
// piece of the draw machinery that used to handle exactly one bucket now has to
// handle a list: the debit, the refund, the clamp when the expense shrinks under
// its own split, the re-point when a bucket is relocated, and the copy made
// whenever a row is relocated by delete + re-add. The single-bucket shape has to
// keep behaving EXACTLY as it did — a row with no figure of its own means "this
// whole expense", which is why an amount edit still flows through to the bucket.
console.log("TEST 99: One Expense Split Across Several Allocation Buckets");
{
  const T99_now = new Date();
  const T99_day = (offset) =>
    Utils.formatDateString(
      new Date(T99_now.getFullYear(), T99_now.getMonth(), T99_now.getDate() + offset, 12, 0, 0)
    );
  const build = () => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const a = s.addTransaction(T99_day(-5), {
      amount: 150, type: "expense", description: "Groceries Bucket",
      allocated: true, settled: true,
    });
    const b = s.addTransaction(T99_day(-5), {
      amount: 100, type: "expense", description: "Household Bucket",
      allocated: true, settled: true,
    });
    return { s, a, b };
  };
  const remainingOf = (s, id) => {
    const found = s.findTransactionById(id);
    return found ? s._roundCents(found.transaction.amount) : null;
  };

  // (a) Each row debits its OWN bucket by its own share.
  {
    const { s, a, b } = build();
    s.addTransaction(T99_day(-1), {
      amount: 200, type: "expense", description: "Costco", settled: true,
      allocationDraws: [
        { allocationId: a, amount: 130 },
        { allocationId: b, amount: 70 },
      ],
    });
    if (remainingOf(s, a) !== 20 || remainingOf(s, b) !== 30) {
      throw new Error(
        `Split debited wrong: A=${remainingOf(s, a)} (want 20), B=${remainingOf(s, b)} (want 30)`
      );
    }
    const spend = s.getTransactions()[T99_day(-1)][0];
    const rows = s.getAllocationDraws(spend);
    if (rows.length !== 2 || rows[0].drawn !== 130 || rows[1].drawn !== 70) {
      throw new Error(`Rows did not record what they drew: ${JSON.stringify(rows)}`);
    }
    // The legacy single-draw fields mirror the primary row, so an older build —
    // and any reader that only asks "which bucket is this billed against?" —
    // still sees the split's main bucket instead of nothing at all.
    if (spend.drawsFromAllocationId !== a || spend.drawAmount !== 130) {
      throw new Error("Legacy mirrors do not describe the primary row");
    }
    s.cancelPendingSave();
  }

  // (b) Under-coverage is ordinary spending — the same thing an over-large
  //     single draw has always produced.
  {
    const { s, a, b } = build();
    s.addTransaction(T99_day(-1), {
      amount: 200, type: "expense", description: "Costco", settled: true,
      allocationDraws: [{ allocationId: a, amount: 40 }, { allocationId: b, amount: 25 }],
    });
    if (remainingOf(s, a) !== 110 || remainingOf(s, b) !== 75) {
      throw new Error("Partial split debited more than its rows asked for");
    }
    s.cancelPendingSave();
  }

  // (c) Shrinking the expense under its own split clamps the later rows rather
  //     than drawing more than the expense is worth.
  {
    const { s, a, b } = build();
    s.addTransaction(T99_day(-1), {
      amount: 200, type: "expense", description: "Costco", settled: true,
      allocationDraws: [{ allocationId: a, amount: 130 }, { allocationId: b, amount: 70 }],
    });
    s.updateTransaction(T99_day(-1), 0, { amount: 150 });
    if (remainingOf(s, a) !== 20 || remainingOf(s, b) !== 80) {
      throw new Error(
        `Shrunk expense did not clamp its split: A=${remainingOf(s, a)} (want 20), B=${remainingOf(s, b)} (want 80)`
      );
    }
    const drawnTotal = s.getAllocationDrawnTotal(s.getTransactions()[T99_day(-1)][0]);
    if (drawnTotal !== 150) {
      throw new Error(`Buckets cover ${drawnTotal} of a 150 expense`);
    }
    // And deleting it hands every cent back.
    s.deleteTransaction(T99_day(-1), 0);
    if (remainingOf(s, a) !== 150 || remainingOf(s, b) !== 100) {
      throw new Error("Deleting a split expense did not refund every bucket");
    }
    s.cancelPendingSave();
  }

  // (d) Clearing the split (an empty list is authoritative) refunds everything
  //     and leaves no mirror behind to resurrect the draw.
  {
    const { s, a, b } = build();
    s.addTransaction(T99_day(-1), {
      amount: 200, type: "expense", description: "Costco", settled: true,
      allocationDraws: [{ allocationId: a, amount: 130 }, { allocationId: b, amount: 70 }],
    });
    s.updateTransaction(T99_day(-1), 0, { allocationDraws: [] });
    if (remainingOf(s, a) !== 150 || remainingOf(s, b) !== 100) {
      throw new Error("Clearing the split did not refund the buckets");
    }
    const cleared = s.getTransactions()[T99_day(-1)][0];
    if (cleared.drawsFromAllocationId || cleared.allocationDraws || cleared.drawAmount) {
      throw new Error(`Cleared split left draw fields behind: ${JSON.stringify(cleared)}`);
    }
    s.cancelPendingSave();
  }

  // (e) A row with NO figure of its own is the pre-split shape: it covers the
  //     whole expense, so an amount edit still flows straight through to the
  //     bucket. A row WITH a figure holds that figure.
  {
    const { s, a } = build();
    s.addTransaction(T99_day(-1), {
      amount: 40, type: "expense", description: "Full cover", settled: true,
      allocationDraws: [{ allocationId: a, amount: null }],
    });
    if (remainingOf(s, a) !== 110) throw new Error("Full-cover row did not draw the expense");
    s.updateTransaction(T99_day(-1), 0, { amount: 60 });
    if (remainingOf(s, a) !== 90) {
      throw new Error(`Full-cover row did not follow the amount edit: ${remainingOf(s, a)}`);
    }
    s.deleteTransaction(T99_day(-1), 0);

    s.addTransaction(T99_day(-1), {
      amount: 40, type: "expense", description: "Pinned", settled: true,
      allocationDraws: [{ allocationId: a, amount: 40 }],
    });
    s.updateTransaction(T99_day(-1), 0, { amount: 60 });
    if (remainingOf(s, a) !== 110) {
      throw new Error(
        `A pinned row must not grow with the expense: ${remainingOf(s, a)} (want 110)`
      );
    }
    s.cancelPendingSave();
  }

  // (f) Two rows naming the same bucket are one row, not a double debit.
  {
    const { s, a } = build();
    s.addTransaction(T99_day(-1), {
      amount: 100, type: "expense", description: "Doubled", settled: true,
      allocationDraws: [{ allocationId: a, amount: 50 }, { allocationId: a, amount: 50 }],
    });
    if (remainingOf(s, a) !== 100) {
      throw new Error(`Duplicate rows double-debited the bucket: ${remainingOf(s, a)}`);
    }
    s.cancelPendingSave();
  }

  // (g) Junk rows — nothing coerces `allocationDraws` on the way in from an
  //     import or a cloud merge, so every field is guarded by the reader.
  {
    const { s, a, b } = build();
    const junk = [
      42,
      null,
      {},
      { allocationId: 42, amount: 10 },
      { allocationId: a, amount: "abc" },
      { allocationId: b, amount: -5 },
      { allocationId: [b], amount: {} },
    ];
    s.addTransaction(T99_day(-1), {
      amount: 90, type: "expense", description: "Junk", settled: true,
      allocationDraws: junk,
    });
    // The one readable full-cover row (amount "abc" → no figure) takes the
    // expense; the -5 row is not a usable figure either, so it takes what is
    // left, which is nothing.
    if (remainingOf(s, a) !== 60 || remainingOf(s, b) !== 100) {
      throw new Error(
        `Junk rows corrupted the buckets: A=${remainingOf(s, a)}, B=${remainingOf(s, b)}`
      );
    }
    ["allocationDraws", 7, "x", {}].forEach((shape) => {
      const probe = { amount: 10, type: "expense", allocationDraws: shape };
      if (s.getAllocationDraws(probe).length !== 0) {
        throw new Error(`A non-array allocationDraws (${JSON.stringify(shape)}) produced rows`);
      }
    });
    s.cancelPendingSave();
  }

  // (h) Re-pointing a relocated bucket must move only ITS row and leave the
  //     other bucket's row untouched.
  {
    const { s, a, b } = build();
    s.addTransaction(T99_day(-1), {
      amount: 200, type: "expense", description: "Costco", settled: true,
      allocationDraws: [{ allocationId: a, amount: 130 }, { allocationId: b, amount: 70 }],
    });
    const loc = s.findTransactionById(a);
    const movedAmount = s.getTransactions()[loc.date][loc.index].amount;
    s.deleteTransaction(loc.date, loc.index);
    const newA = s.addTransaction(T99_day(-4), {
      amount: movedAmount, type: "expense", description: "Groceries Bucket",
      allocated: true, settled: true,
    });
    if (s.repointAllocationDraws(a, newA) !== 1) {
      throw new Error("Re-point did not find the split's row");
    }
    const rows = s.getAllocationDraws(s.getTransactions()[T99_day(-1)][0]);
    if (rows.length !== 2 || rows[0].allocationId !== newA || rows[1].allocationId !== b) {
      throw new Error(`Re-point mangled the split: ${JSON.stringify(rows)}`);
    }
    // The reserve still absorbs a later edit of the drawing expense.
    s.updateTransaction(T99_day(-1), 0, { amount: 190 });
    if (remainingOf(s, newA) !== 20 || remainingOf(s, b) !== 40) {
      throw new Error(
        `Re-pointed split stopped absorbing edits: A=${remainingOf(s, newA)}, B=${remainingOf(s, b)}`
      );
    }
    s.cancelPendingSave();
  }

  // (i) Relocating the SPENDING row (settle, move, bank-reconcile "fix date")
  //     goes through delete + re-add, and the copy has to carry the whole split
  //     or the spend stands while every bucket is quietly credited back.
  {
    const { s, a, b } = build();
    s.addTransaction(T99_day(-1), {
      amount: 200, type: "expense", description: "Costco", settled: true,
      allocationDraws: [{ allocationId: a, amount: 130 }, { allocationId: b, amount: 70 }],
    });
    const original = s.getTransactions()[T99_day(-1)][0];
    const copy = { amount: original.amount, type: "expense", description: "Costco", settled: true };
    s.carryAllocationDraws(original, copy);
    if (copy.allocationDraws.some((r) => r.drawn !== undefined)) {
      throw new Error("The carried rows must not bring the old draw with them");
    }
    s.deleteTransaction(T99_day(-1), 0);
    s.addTransaction(T99_day(0), copy);
    if (remainingOf(s, a) !== 20 || remainingOf(s, b) !== 30) {
      throw new Error(
        `Relocating a split expense lost its draws: A=${remainingOf(s, a)}, B=${remainingOf(s, b)}`
      );
    }
    s.cancelPendingSave();
  }

  // (j) An allocation bucket can never draw from another bucket, whatever an
  //     import hands us.
  {
    const { s, a, b } = build();
    s.addTransaction(T99_day(-1), {
      amount: 50, type: "expense", description: "Bucket that draws", allocated: true,
      settled: true, allocationDraws: [{ allocationId: a, amount: 50 }],
    });
    if (remainingOf(s, a) !== 150 || remainingOf(s, b) !== 100) {
      throw new Error("An allocation bucket drew from another bucket");
    }
    s.cancelPendingSave();
  }

  console.log("✅ Splits debit, clamp, refund, re-point and relocate per bucket");
}

// TEST 100: what a split records as DEMAND for each series' floor suggestions.
// The rule has to hold at both ends: a single row still books the WHOLE expense
// (that is the whole point of the suggester — a bucket too small to cover its
// spending must still show the demand that would right-size it, which `drawn`
// hides), while a real split books each bucket's own share. Whatever the split
// leaves uncovered lands on the last row, so the expense is always attributed
// exactly once.
console.log("TEST 100: A Split Books Each Bucket's Own Share As Demand");
{
  const T100_now = new Date();
  const Y = T100_now.getFullYear();
  const M = T100_now.getMonth();
  const ds = (y, m, d) => Utils.formatDateString(new Date(y, m, d, 12, 0, 0));
  const stamp = new Date().toISOString();

  // Two recurring allocation series, four periods each: three complete ones
  // (the suggester needs three) plus the live one dated the 1st of this month.
  const periods = [ds(Y, M - 3, 1), ds(Y, M - 2, 1), ds(Y, M - 1, 1), ds(Y, M, 1)];
  const transactions = {};
  const bucketId = (series, i) => `${series}-bucket-${i}`;
  periods.forEach((date, i) => {
    transactions[date] = [
      { id: bucketId("r1", i), amount: 100, type: "expense", description: "Groceries",
        allocated: true, settled: true, recurringId: "r1", modifiedInstance: true,
        _lastModified: stamp },
      { id: bucketId("r2", i), amount: 100, type: "expense", description: "Household",
        allocated: true, settled: true, recurringId: "r2", modifiedInstance: true,
        _lastModified: stamp },
    ];
  });
  // One $200 spend per complete period, split 60 / 140 across the two series.
  periods.slice(0, 3).forEach((date, i) => {
    const spendDate = ds(Y, M - 3 + i, 10);
    transactions[spendDate] = [
      { id: `spend-${i}`, amount: 200, type: "expense", description: "Costco", settled: true,
        allocationDraws: [
          { allocationId: bucketId("r1", i), amount: 60, drawn: 60, recurringId: "r1", periodDate: date },
          { allocationId: bucketId("r2", i), amount: 140, drawn: 100, recurringId: "r2", periodDate: date },
        ],
        _lastModified: stamp },
    ];
  });
  const seriesDef = (id, description) => ({
    id, amount: 100, type: "expense", description, recurrence: "monthly",
    startDate: ds(Y, M - 3, 1), allocated: true, settled: true,
    autoAdjustFloor: true, floorAmount: 20, _lastModified: stamp,
  });

  localStorage.clear();
  const s = new TransactionStore();
  s.resetData();
  s.importData({
    transactions,
    monthlyBalances: {},
    recurringTransactions: [seriesDef("r1", "Groceries"), seriesDef("r2", "Household")],
    debts: [], cashInfusions: [], skippedTransactions: {},
    movedTransactions: {}, monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
    lastUpdated: stamp,
  });

  // r1 sees 60/period: median 60 → 60 * 1.10 = 66 (under the 1.5x step cap of
  // 150) → rounded to $5 = 65. Attributing the whole 200 to it would land on
  // the step cap, 150; attributing what it actually DREW would be the same 60
  // here, which is why r2 below is the row that separates those two.
  const r1 = s.getAllocationFloorSuggestion("r1");
  if (!r1 || r1.suggested !== 65) {
    throw new Error(`r1 suggestion should be 65, got ${JSON.stringify(r1)}`);
  }
  // r2 asked for 140/period but its bucket could only pay 100. The suggestion
  // has to be built on the 140 — the demand — not the 100 it managed to cover:
  // median 140 → 154, capped by the 1.5x step to 150.
  const r2 = s.getAllocationFloorSuggestion("r2");
  if (!r2 || r2.suggested !== 150) {
    throw new Error(`r2 suggestion should be 150, got ${JSON.stringify(r2)}`);
  }
  // Every period must be counted once, at its own share.
  if (r1.periods.length !== 3 || r1.periods.some((p) => p.demand !== 60)) {
    throw new Error(`r1 demand history is wrong: ${JSON.stringify(r1.periods)}`);
  }

  // The single-row case is the legacy rule, unchanged: one bucket, no figure of
  // its own, books the whole expense even though it could only cover part.
  const legacy = {};
  periods.forEach((date, i) => {
    legacy[date] = [
      { id: bucketId("r1", i), amount: 100, type: "expense", description: "Groceries",
        allocated: true, settled: true, recurringId: "r1", modifiedInstance: true,
        _lastModified: stamp },
    ];
  });
  periods.slice(0, 3).forEach((date, i) => {
    legacy[ds(Y, M - 3 + i, 10)] = [
      { id: `legacy-${i}`, amount: 200, type: "expense", description: "Costco", settled: true,
        drawsFromAllocationId: bucketId("r1", i), drawAmount: 100,
        drawsFromRecurringId: "r1", drawsFromPeriodDate: date, _lastModified: stamp },
    ];
  });
  localStorage.clear();
  const s2 = new TransactionStore();
  s2.resetData();
  s2.importData({
    transactions: legacy,
    monthlyBalances: {},
    recurringTransactions: [seriesDef("r1", "Groceries")],
    debts: [], cashInfusions: [], skippedTransactions: {},
    movedTransactions: {}, monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
    lastUpdated: stamp,
  });
  const legacySuggestion = s2.getAllocationFloorSuggestion("r1");
  if (!legacySuggestion || legacySuggestion.suggested !== 150) {
    throw new Error(
      `A legacy single draw must still book the whole expense: ${JSON.stringify(legacySuggestion)}`
    );
  }

  // And the same expense entered TODAY: the form caps a row at what its bucket
  // can pay, so a $200 spend against a $100 bucket is stored as an explicit $60
  // row (whatever the box allowed) with the rest uncovered. That uncovered rest
  // is still demand on this series — it is the whole signal that the bucket is
  // too small — so it lands on the last row rather than evaporating.
  const capped = {};
  periods.forEach((date, i) => {
    capped[date] = [
      { id: bucketId("r1", i), amount: 100, type: "expense", description: "Groceries",
        allocated: true, settled: true, recurringId: "r1", modifiedInstance: true,
        _lastModified: stamp },
    ];
  });
  periods.slice(0, 3).forEach((date, i) => {
    capped[ds(Y, M - 3 + i, 10)] = [
      { id: `capped-${i}`, amount: 200, type: "expense", description: "Costco", settled: true,
        allocationDraws: [
          { allocationId: bucketId("r1", i), amount: 60, drawn: 60, recurringId: "r1", periodDate: date },
        ],
        _lastModified: stamp },
    ];
  });
  localStorage.clear();
  const s3 = new TransactionStore();
  s3.resetData();
  s3.importData({
    transactions: capped,
    monthlyBalances: {},
    recurringTransactions: [seriesDef("r1", "Groceries")],
    debts: [], cashInfusions: [], skippedTransactions: {},
    movedTransactions: {}, monthlyNotes: {},
    debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
    lastUpdated: stamp,
  });
  const cappedSuggestion = s3.getAllocationFloorSuggestion("r1");
  if (!cappedSuggestion || cappedSuggestion.suggested !== 150) {
    throw new Error(
      `The uncovered rest of a capped row is still demand: ${JSON.stringify(cappedSuggestion)}`
    );
  }
  if (cappedSuggestion.periods.some((p) => p.demand !== 200)) {
    throw new Error(
      `Each period should book the whole 200: ${JSON.stringify(cappedSuggestion.periods)}`
    );
  }
  s.cancelPendingSave();
  s2.cancelPendingSave();
  s3.cancelPendingSave();
  console.log("✅ Demand follows each row's share; the whole expense is booked once");
}

// TEST 101: the editor's own contract. The store clamps defensively, but it is
// the form that has to REFUSE a split the user did not mean — an amount larger
// than the bucket can pay, or rows adding up to more than the expense — because
// silently clamping either one would hand back a different split than the one
// on screen, with no way to tell.
console.log("TEST 101: The Draw Editor Refuses A Split It Cannot Honor");
{
  const ui = {
    _drawCents: TransactionUI.prototype._drawCents,
    readAllocationDrawRows: TransactionUI.prototype.readAllocationDrawRows,
    collectAllocationDraws: TransactionUI.prototype.collectAllocationDraws,
  };
  const editor = (rows, available, display) => ({
    style: { display: display === undefined ? "" : display },
    _drawEditorConfig: {
      available: new Map(Object.entries(available || { A: 150, B: 100 })),
      labels: new Map([["A", "Groceries"], ["B", "Household"]]),
    },
    querySelectorAll: () =>
      rows.map((r) => ({
        querySelector: (sel) =>
          sel === "[data-draw-bucket]"
            ? { value: r[0] }
            : { value: r[1], getAttribute: () => (r[2] ? "1" : null) },
      })),
  });

  const ok = ui.collectAllocationDraws(editor([["A", "130"], ["B", "70"]]), 200);
  if (ok.error || ok.rows.length !== 2 || ok.rows[0].amount !== 130 || ok.rows[1].amount !== 70) {
    throw new Error(`A valid split was rejected: ${JSON.stringify(ok)}`);
  }

  const overBucket = ui.collectAllocationDraws(editor([["A", "160"]]), 200);
  if (!overBucket.error || !/Groceries only has/.test(overBucket.error)) {
    throw new Error(`Drawing more than a bucket holds must be refused: ${JSON.stringify(overBucket)}`);
  }

  const overExpense = ui.collectAllocationDraws(editor([["A", "130"], ["B", "90"]]), 200);
  if (!overExpense.error || !/more than the/.test(overExpense.error)) {
    throw new Error(`Rows over the expense total must be refused: ${JSON.stringify(overExpense)}`);
  }
  if (overExpense.rows.length !== 0) {
    throw new Error("A rejected split must not hand back rows to save");
  }

  [["A", ""], ["A", "0"], ["A", "-10"], ["A", "abc"]].forEach((row) => {
    const bad = ui.collectAllocationDraws(editor([row]), 200);
    if (!bad.error) {
      throw new Error(`A bucket with amount "${row[1]}" should be refused`);
    }
  });

  // A row with no bucket chosen is simply not part of the split.
  const partial = ui.collectAllocationDraws(editor([["A", "50"], ["", ""]]), 200);
  if (partial.error || partial.rows.length !== 1) {
    throw new Error(`An unfilled row must be ignored, not rejected: ${JSON.stringify(partial)}`);
  }

  // A lone bucket covering the whole expense is stored WITHOUT a figure, so
  // later amount edits keep flowing through to it (TEST 99e).
  const whole = ui.collectAllocationDraws(editor([["A", "150"]]), 150);
  if (whole.error || whole.rows.length !== 1 || whole.rows[0].amount !== null) {
    throw new Error(`A full-cover row must be stored as "the whole expense": ${JSON.stringify(whole)}`);
  }
  // Spending a bucket to the last cent must not fail on a float hair.
  const exact = ui.collectAllocationDraws(editor([["A", "0.3"]], { A: 0.1 + 0.2 }), 10);
  if (exact.error) {
    throw new Error(`Draining a bucket exactly was refused: ${exact.error}`);
  }
  // Hidden editor (the type is not a plain one-time expense): nothing to save.
  const hidden = ui.collectAllocationDraws(editor([["A", "50"]], null, "none"), 200);
  if (hidden.error || hidden.rows.length !== 0) {
    throw new Error("A hidden editor must contribute no draws");
  }
  const clamped = editor([["A", "100"], ["B", "0"]]);
  clamped._drawEditorConfig.expenseAmount = 100;
  clamped._drawEditorConfig.existing = [
    { allocationId: "A", amount: 130, drawn: 100, share: 100 },
    { allocationId: "B", amount: 70, drawn: 0, share: 0 },
  ];
  const unchanged = ui.collectAllocationDraws(clamped, 100);
  if (unchanged.error || unchanged.rows[0].amount !== 130 || unchanged.rows[1].amount !== 70) {
    throw new Error(`An untouched clamped split must preserve its instructions: ${JSON.stringify(unchanged)}`);
  }
  // Actually changing the expense still requires the displayed split to be
  // valid, just like a new split: the unchanged-edit exception must be narrow.
  if (!ui.collectAllocationDraws(clamped, 90).error) {
    throw new Error("Changing the expense bypassed draw validation");
  }
  console.log("✅ The editor refuses over-drawn buckets and over-committed splits");
}

// TEST 102: Amount edits must not erase the user's allocation instructions.
console.log("TEST 102: Allocation Splits Survive Shrinking Through Zero");
{
  for (const reduced of [100, 0]) {
    localStorage.clear();
    const s = new TransactionStore();
    const day = Utils.formatDateString(new Date());
    const a = s.addTransaction(day, { amount: 150, type: "expense", allocated: true });
    const b = s.addTransaction(day, { amount: 100, type: "expense", allocated: true });
    const spendId = s.addTransaction(day, {
      amount: 200, type: "expense", description: "Costco", settled: true,
      allocationDraws: [{ allocationId: a, amount: 130 }, { allocationId: b, amount: 70 }],
    });
    s.updateTransaction(day, 2, { amount: reduced });
    s.saveData();
    s.cancelPendingSave();
    const reloaded = new TransactionStore();
    const spend = reloaded.findTransactionById(spendId);
    reloaded.updateTransaction(spend.date, spend.index, { amount: 200 });
    const remaining = (id) => reloaded.findTransactionById(id).transaction.amount;
    if (remaining(a) !== 20 || remaining(b) !== 30) {
      throw new Error(`Split lost after 200 -> ${reduced} -> reload -> 200: ${remaining(a)}, ${remaining(b)}`);
    }
    reloaded.deleteTransaction(spend.date, spend.index);
    if (remaining(a) !== 150 || remaining(b) !== 100) {
      throw new Error("Restored split did not refund every bucket on deletion");
    }
    reloaded.cancelPendingSave();
  }
  console.log("✅ Amount edits and reloads preserve zero-share allocation rows");
}

// TEST 103: A poorer candidate earlier in the CSV must not claim the entry
// whose real partner appears later. Exercise both amount-review passes.
console.log("TEST 103: Review Matches Prefer Fit Across The Whole Statement");
{
  const cases = [
    { description: "Walmart", app: 16.57, bank: [13.49, 16.67], expected: 16.67, viaName: false },
    { description: "Yaimaras Salon", app: 100, bank: [150, 125], expected: 125, viaName: true },
  ];
  for (const scenario of cases) {
    for (const reversed of [false, true]) {
      localStorage.clear();
      const s = new TransactionStore();
      const day = Utils.formatDateString(new Date());
      s.addTransaction(day, { amount: scenario.app, type: "expense", description: scenario.description, settled: true });
      const br = new BankReconcileUI(s, new RecurringTransactionManager(s), () => {}, () => {});
      const amounts = reversed ? [...scenario.bank].reverse() : scenario.bank;
      const bank = amounts.map((amount) => ({
        date: day, postedDate: day, signed: -amount, description: scenario.description, pending: false,
      }));
      br._run(bank);
      const pairs = br.result.reviewPairs;
      if (pairs.length !== 1 || pairs[0].bank.signed !== -scenario.expected ||
          !!pairs[0].viaName !== scenario.viaName) {
        throw new Error(`Wrong review partner for ${scenario.description} (${amounts}): ${JSON.stringify(pairs)}`);
      }
      if (br.result.missingFromApp.length !== 1 || br.result.appOnlyUnmatched.length !== 0) {
        throw new Error("Review pairing hid an unmatched bank line or reported its app entry twice");
      }
      // The actionable correction must use the chosen amount and converge to
      // an exact match when reconciliation runs again.
      br._fixAmount(pairs[0]);
      br._run(bank);
      if (s.transactions[day][0].amount !== scenario.expected || br.result.reviewPairs.length !== 0) {
        throw new Error("Fix amount applied the wrong candidate or failed to converge");
      }
      s.cancelPendingSave();
    }
  }
  // Competing candidates must each remain available until a pair is assigned.
  // Sorting only each bank line's first choice would strand the second pair.
  for (const reverseBank of [false, true]) {
    for (const reverseApp of [false, true]) {
      localStorage.clear();
      const s = new TransactionStore();
      const day = Utils.formatDateString(new Date());
      const amounts = reverseApp ? [12, 10] : [10, 12];
      amounts.forEach((amount) => s.addTransaction(day, {
        amount, type: "expense", description: "Walmart", settled: true,
      }));
      const br = new BankReconcileUI(s, new RecurringTransactionManager(s), () => {}, () => {});
      const bank = (reverseBank ? [11, 10.5] : [10.5, 11]).map((amount) => ({
        date: day, postedDate: day, signed: -amount, description: "Walmart", pending: false,
      }));
      br._run(bank);
      const pairs = br.result.reviewPairs.map((p) => `${-p.bank.signed}:${p.app.amount}`).sort();
      if (pairs.join(",") !== "10.5:10,11:12") {
        throw new Error(`Competing review candidates lost or reused an entry: ${pairs}`);
      }
      s.cancelPendingSave();
    }
  }

  // Review ranking must not consume an entry before its exact bank match.
  localStorage.clear();
  const s = new TransactionStore();
  const day = Utils.formatDateString(new Date());
  s.addTransaction(day, { amount: 10, type: "expense", description: "Walmart", settled: true });
  const br = new BankReconcileUI(s, new RecurringTransactionManager(s), () => {}, () => {});
  const bank = [9.9, 10].map((amount) => ({
    date: day, postedDate: day, signed: -amount, description: "Walmart", pending: false,
  }));
  br._run(bank);
  if (!bank[1]._match || bank[0].matched || br.result.reviewPairs.length) {
    throw new Error("A near amount displaced an exact match");
  }
  s.cancelPendingSave();
  console.log("✅ Near-amount and name-assisted reviews choose the best pair regardless of CSV order");
}

// TEST 104: An allocation series that has ENDED holds no bucket. "Delete all
// future occurrences" ends the series the day before the deleted occurrence,
// which un-supersedes the PREVIOUS period — and expansion used to
// re-materialize that period at its full definition amount. The resurrected
// bucket was drawable, listed in the Allocated Transactions modal, and
// reserved its money against every projected balance forever, because nothing
// would ever arrive to supersede it. Deleting it walked the resurrection back
// another period, and it came back at full price even when the user had
// already spent most of it before it closed out. The rule is pinned on every
// reader of "which bucket is live": the store's drawable list, the reserve
// index behind the anchors, and the Allocated modal's own liveness scan.
console.log("TEST 104: An Ended Allocation Series Leaves No Live Bucket");
{
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 13, 12, 0, 0); // Sunday 2026-09-13
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    // Transcribed from js/app.js showAllocatedTransactions: the modal picks the
    // live rolling bucket itself rather than asking getAllocations, so a fix
    // that only satisfied the store would still leave the bucket on screen.
    const modalLiveDates = (s) => {
      const transactions = s.getTransactions();
      const todayStr = "2026-09-13";
      const live = new Map();
      Object.keys(transactions).forEach((date) => {
        if (date > todayStr) return;
        transactions[date].forEach((t) => {
          if (t.hidden === true || t.allocated !== true) return;
          if (t.autoCloseout === true || !t.recurringId) return;
          if (s.isTransactionSkipped(date, t.recurringId)) return;
          const cur = live.get(t.recurringId);
          if (!cur || date > cur) live.set(t.recurringId, date);
        });
      });
      return Array.from(live.values());
    };

    const build = () => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      s.addRecurringTransaction({
        startDate: "2026-08-03", amount: 200, type: "expense",
        description: "Weekly spending", recurrence: "weekly",
        allocated: true, settled: true,
      });
      const render = () => {
        s.closeOutExpiredAllocations();
        s.rollForwardAllocations();
        cs.invalidateCache();
        [6, 7, 8, 9].forEach((m) => rm.applyRecurringTransactions(2026, m));
        cs.updateMonthlyBalances(new FrozenDate());
      };
      render();
      return { s, rm, cs, render };
    };

    // Baseline: the live bucket is this week's (Mon 2026-09-07), reserving $200.
    const base = build();
    if (base.s.getAllocations().length !== 1 || base.s.getAllocations()[0].date !== "2026-09-07") {
      throw new Error(`Expected the 09-07 bucket live, got ${JSON.stringify(base.s.getAllocations())}`);
    }

    // Spend $160 of this week's bucket, then delete all future occurrences.
    const bucket = base.s.getAllocations()[0];
    base.s.addTransaction("2026-09-09", {
      amount: 160, type: "expense", description: "Shop",
      settled: true, drawsFromAllocationId: bucket.id,
    });
    base.render();
    const live = base.s.getTransactions()["2026-09-07"];
    base.rm.deleteTransaction("2026-09-07", live.findIndex((t) => t.allocated === true), true);
    // Renders are frequent, and the resurrection took one expansion pass to
    // appear — a single render would have let the old bug through.
    base.render();
    base.render();

    if (base.s.getRecurringTransactions()[0].endDate !== "2026-09-06") {
      throw new Error("Delete-all-future must end the series the day before the occurrence");
    }
    if (base.s.getAllocations().length !== 0) {
      throw new Error(`An ended series must offer no bucket: ${JSON.stringify(base.s.getAllocations())}`);
    }
    if (modalLiveDates(base.s).length !== 0) {
      throw new Error(`Allocated modal still lists a bucket: ${JSON.stringify(modalLiveDates(base.s))}`);
    }
    if (base.cs.getReservedTotalOnOrBefore("2026-09-13") !== 0) {
      throw new Error(
        `An ended series must reserve nothing, held ${base.cs.getReservedTotalOnOrBefore("2026-09-13")}`
      );
    }
    // The $160 already spent stays a real expense; only the bucket retires.
    const spend = (base.s.getTransactions()["2026-09-09"] || []).find((t) => t.description === "Shop");
    if (!spend || base.s._roundCents(spend.amount) !== 160) {
      throw new Error("Forfeiting a bucket must not disturb what was drawn from it");
    }
    // And it must not come back on a fresh load, where nothing is cached.
    base.s.saveData(true);
    const reloaded = new TransactionStore();
    reloaded.loadData();
    const rrm = new RecurringTransactionManager(reloaded);
    const rcs = new CalculationService(reloaded, rrm);
    reloaded.closeOutExpiredAllocations();
    [6, 7, 8, 9].forEach((m) => rrm.applyRecurringTransactions(2026, m));
    rcs.updateMonthlyBalances(new FrozenDate());
    if (reloaded.getAllocations().length !== 0 || modalLiveDates(reloaded).length !== 0) {
      throw new Error("An ended series' bucket came back on reload");
    }
    console.log("✅ Delete-all-future retires the series' bucket instead of resurrecting the last one");

    // A bucket already RESURRECTED by an older build is sitting in everyone's
    // stored data — refusing to re-create it does nothing for them. The sweep
    // has to retire what is already in the map, and tombstone it so the other
    // devices follow instead of merging it back.
    const stale = build();
    const staleLive = stale.s.getTransactions()["2026-09-07"];
    stale.rm.deleteTransaction("2026-09-07", staleLive.findIndex((t) => t.allocated === true), true);
    stale.render();
    stale.s.getTransactions()["2026-08-31"] = [
      {
        id: "resurrected-bucket",
        amount: 200,
        type: "expense",
        description: "Weekly spending",
        allocated: true,
        settled: true,
        recurringId: stale.s.getRecurringTransactions()[0].id,
        modifiedInstance: true,
        _lastModified: new Date().toISOString(),
      },
    ];
    stale.rm.invalidateCache();
    stale.render();
    if (stale.s.getAllocations().length !== 0 || modalLiveDates(stale.s).length !== 0) {
      throw new Error(
        `A stored bucket of an ended series must be swept: ${JSON.stringify(stale.s.getAllocations())}`
      );
    }
    if (stale.cs.getReservedTotalOnOrBefore("2026-09-13") !== 0) {
      throw new Error("A swept bucket must stop reserving");
    }
    const tombstoned = (stale.s._deletedItems.transactions || []).some(
      (e) => e && e.id === "resurrected-bucket"
    );
    if (!tombstoned) {
      throw new Error("Forfeiting a persisted bucket must tombstone it for sync");
    }
    console.log("✅ A bucket left behind by an older build is swept and tombstoned");

    // The narrow half: ending the series in the FUTURE (deleting an occurrence
    // that has not happened yet) must leave the CURRENT period alone. A guard
    // that keyed off "has an endDate" rather than "ended before today" would
    // forfeit a bucket the user is still spending out of this week.
    const ahead = build();
    const future = ahead.s.getTransactions()["2026-09-21"];
    ahead.rm.deleteTransaction("2026-09-21", future.findIndex((t) => t.allocated === true), true);
    ahead.render();
    ahead.render();
    const stillLive = ahead.s.getAllocations();
    if (stillLive.length !== 1 || stillLive[0].date !== "2026-09-07" || stillLive[0].remaining !== 200) {
      throw new Error(`Ending a series ahead of today must keep this period live: ${JSON.stringify(stillLive)}`);
    }
    if (ahead.cs.getReservedTotalOnOrBefore("2026-09-13") !== 200) {
      throw new Error("A still-running series must keep reserving its live bucket");
    }
    // endDate ON today is the boundary: the last period is live through it.
    const boundary = build();
    boundary.s.updateRecurringTransaction(boundary.s.getRecurringTransactions()[0].id, {
      endDate: "2026-09-13",
    });
    boundary.rm.invalidateCache();
    boundary.render();
    boundary.render();
    if (boundary.s.getAllocations().length !== 1) {
      throw new Error("A series ending today keeps its bucket through today");
    }
    console.log("✅ A series ending today or later keeps its live bucket");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 112: The First Render After A Cold Start Retires A Turned-Over Bucket");
{
  // Pure recurring expansions are never persisted, so a cold start (or a sync
  // that imports a merged copy) hands updateUI a map without them. Its sweeps
  // elect on "a later occurrence on/before today", and that later occurrence
  // is exactly such an expansion — so they used to run blind, and a drawn
  // rolling bucket whose period had turned over was reserved alongside its
  // supersedor for the whole first render. Found against a real export: the
  // first render's 30-day Minimum was the bucket's remainder too low.
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 23, 12, 0, 0); // Wednesday 2026-09-23
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    if (typeof CashflowApp === "undefined") {
      vm.runInThisContext(fs.readFileSync(path.join(jsDir, "app.js"), "utf8"));
    }
    localStorage.clear();
    const seed = new TransactionStore();
    seed.resetData();
    seed.addTransaction("2026-09-01", { amount: 1000, type: "income", description: "Pay" });
    // Weekly Saturday grocery bucket; 09-12 was drawn from, so it is stored.
    seed.addRecurringTransaction({
      id: "grocery", startDate: "2026-08-15", amount: 200, type: "expense",
      description: "Grocery", recurrence: "weekly", allocated: true, settled: true,
    });
    seed.transactions["2026-09-12"] = [{
      amount: 176.84, type: "expense", description: "Grocery", recurringId: "grocery",
      settled: true, allocated: true, id: "grocery-0912", modifiedInstance: true,
    }];
    seed.addTransaction("2026-09-13", {
      amount: 23.16, type: "expense", description: "Walmart", settled: true,
      allocationDraws: [{ allocationId: "grocery-0912", amount: null, drawn: 23.16,
        recurringId: "grocery", periodDate: "2026-09-12" }],
      drawsFromAllocationId: "grocery-0912", drawAmount: 23.16,
      drawsFromRecurringId: "grocery", drawsFromPeriodDate: "2026-09-12",
    });
    // Weekly Sunday bill left unsettled on 09-13; 09-20 has since arrived.
    seed.addRecurringTransaction({
      id: "pounce", startDate: "2026-07-19", amount: 75, type: "expense",
      description: "Pounce", recurrence: "weekly", settled: true,
    });
    seed.transactions["2026-09-13"].push({
      amount: 75, type: "expense", description: "Pounce", recurringId: "pounce",
      settled: false, id: "pounce-0913", modifiedInstance: true,
    });
    seed.saveData(false);
    seed.cancelPendingSave();

    const s = new TransactionStore(); // cold start: no expansions in the map
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const renders = [];
    const app = {
      _operationLock: false, store: s, recurringManager: rm, calculationService: cs,
      calendarUI: {
        // What generateCalendar does to the store: expand the viewed month,
        // then walk every month (which expands the rest of the range).
        generateCalendar() {
          rm.applyRecurringTransactions(2026, 8);
          cs.updateMonthlyBalances(new FrozenDate());
          renders.push({
            balance: cs.getRunningBalanceForDate("2026-09-23"),
            reserved: cs.getReservedTotalOnOrBefore("2026-09-23"),
          });
        },
      },
    };
    CashflowApp.prototype.updateUI.call(app);
    const shown = renders[renders.length - 1];
    const stored0912 = (s.getTransactions()["2026-09-12"] || []).filter((t) => t.allocated === true);
    if (stored0912.length !== 0) {
      throw new Error("The superseded 09-12 bucket survived the first render");
    }
    // Live bucket is 09-19's, at the full $200. Nothing else reserved.
    if (shown.reserved !== 200) {
      throw new Error(`First render reserves ${shown.reserved}, expected only the live 200`);
    }
    const pounce = s.getTransactions()["2026-09-13"].find((t) => t.id === "pounce-0913");
    if (!pounce || pounce.settled !== true) {
      throw new Error("The 09-13 bill with a later occurrence stayed unsettled after the first render");
    }
    renders.length = 0;
    CashflowApp.prototype.updateUI.call(app);
    if (renders.length !== 1) {
      throw new Error(`A steady-state updateUI rendered ${renders.length} times, expected once`);
    }
    if (renders[0].balance !== shown.balance || renders[0].reserved !== shown.reserved) {
      throw new Error(`Second render moved the balance: ${JSON.stringify(shown)} -> ${JSON.stringify(renders[0])}`);
    }
    s.cancelPendingSave();
    console.log("✅ The first render after a cold start matches every render after it");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 113: The Balance Table's Month Range Does Not Grow Per Render");
{
  // updateMonthlyBalances expands one month past the latest date it sees. When
  // that date came from ANY map key, the expansions it had just written were
  // the next call's latest date: one more month expanded, walked and persisted
  // into monthlyBalances per render, for the life of the session.
  localStorage.clear();
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const cs = new CalculationService(s, rm);
  s.addTransaction("2026-09-01", { amount: 500, type: "income", description: "Pay" });
  s.addRecurringTransaction({ id: "rent", startDate: "2026-09-05", amount: 100,
    type: "expense", description: "Rent", recurrence: "monthly" });
  const viewed = new Date(2026, 8, 15, 12);
  cs.updateMonthlyBalances(viewed);
  const first = Object.keys(s.getMonthlyBalances()).sort();
  for (let i = 0; i < 5; i++) cs.updateMonthlyBalances(viewed);
  const later = Object.keys(s.getMonthlyBalances()).sort();
  if (JSON.stringify(first) !== JSON.stringify(later)) {
    throw new Error(`Month range grew across renders: ${first[first.length - 1]} -> ${later[later.length - 1]}`);
  }
  // viewed + 6 months, plus the one-month tail.
  if (later[later.length - 1] !== "2027-04") {
    throw new Error(`Expected the range to end at 2027-04, got ${later[later.length - 1]}`);
  }
  s.cancelPendingSave();
  console.log("✅ Repeated renders keep the same month range");
}

console.log("TEST 114: The Snowball Projection Pays Exactly The Debt Payments The Calendar Pays");
{
  // The projection schedules minimums from each debt's template and used to
  // drop EVERY debt-linked row from the day's cashflow, on the theory that it
  // injects them all itself. It did not: a skipped minimum was still injected
  // (the template expansion never sees the skip list), while a moved minimum's
  // copy, a carried-forward settled copy and a force-generated payoff with
  // auto-generate off were never paid by anyone. The payoff that fell out of
  // that drove the minimum series' endDate, so the calendar then either lost
  // a real final payment or kept phantom ones after the debt was cleared.
  const RealDate = Date;
  let FIXED = new RealDate(2026, 8, 23, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const setup = (debtFields) => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, cs);
    ui.renderPlan = () => {};
    const id = s.addDebt({ name: "Card", balance: 1000, minPayment: 100, dueDay: 15,
      recurrence: "monthly", interestRate: 0, dueStartDate: "2026-10-15", ...debtFields });
    ui.ensureMinimumPaymentRecurring(s.getDebts()[0]);
    return { s, rm, cs, ui, id, debt: s.getDebts()[0] };
  };
  const visibleDebtRows = (s) => Object.keys(s.getTransactions()).sort().flatMap((d) =>
    s.getTransactions()[d]
      .filter((t) => t.debtId && t.hidden !== true && Number(t.amount) > 0 &&
        !(t.recurringId && s.isTransactionSkipped(d, t.recurringId)))
      .map((t) => `${d} ${t.amount}`));
  try {
    // (a) A skipped future minimum is not paid.
    {
      const { s, rm, ui, id, debt } = setup();
      s.addRecurringTransaction({ startDate: "2026-09-01", amount: 3000, type: "income",
        description: "Pay", recurrence: "monthly" });
      s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      rm.toggleSkipTransaction("2026-11-15", debt.minRecurringId);
      const proj = ui.calculateSnowballProjection(2026, 10, false);
      const snap = ui.getDebtSummaries(new Date(2026, 11, 1))[0].remaining;
      if (proj.viewBalances[id] !== 900 || snap !== 900) {
        throw new Error(`Skipped minimum: projection ${proj.viewBalances[id]}, snapshot ${snap}, expected 900 both`);
      }
      // Ten real payments from Oct 15 with November skipped: the last is Aug 15.
      const p = proj.payoffByDebtId[id];
      if (p.year !== 2027 || p.month !== 7) {
        throw new Error(`Skipped minimum: payoff ${p.year}-${p.month + 1}, expected 2027-08`);
      }
      s.cancelPendingSave();
    }
    // (b) A MOVED future minimum is paid on its new date, once.
    {
      const { s, rm, ui, id, debt } = setup();
      s.addRecurringTransaction({ startDate: "2026-09-01", amount: 3000, type: "income",
        description: "Pay", recurrence: "monthly" });
      s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      rm.toggleSkipTransaction("2026-10-15", debt.minRecurringId);
      s.moveTransaction(debt.minRecurringId, "2026-10-15", "2026-10-20");
      s.addTransaction("2026-10-20", { amount: 100, type: "expense", description: "Debt Payment: Card",
        settled: true, movedFrom: "2026-10-15", originalRecurringId: debt.minRecurringId,
        debtId: id, debtRole: "minimum", debtName: "Card" });
      const proj = ui.calculateSnowballProjection(2026, 9, false);
      if (proj.viewBalances[id] !== 900) {
        throw new Error(`Moved minimum: end-October balance ${proj.viewBalances[id]}, expected 900`);
      }
      const p = proj.payoffByDebtId[id];
      if (p.year !== 2027 || p.month !== 6) {
        throw new Error(`Moved minimum: payoff ${p.year}-${p.month + 1}, expected 2027-07`);
      }
      s.cancelPendingSave();
    }
    // (c) A force-generated payoff with auto-generate OFF clears the debt, and
    // no minimum survives it.
    {
      FIXED = new RealDate(2026, 8, 10, 12, 0, 0);
      const { s, rm, ui, id } = setup({ dueStartDate: "2026-09-15" });
      s.addTransaction("2026-09-01", { amount: 5000, type: "income", description: "Pay" });
      s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      rm.applyRecurringTransactions(2026, 8);
      ui.ensureSnowballPaymentForMonth(2026, 8, true);
      ui.ensureSnowballPaymentsForHorizon(2026, 8);
      for (let m = 8; m < 21; m++) rm.applyRecurringTransactions(2026 + Math.floor(m / 12), m % 12);
      const rows = visibleDebtRows(s);
      if (rows.length !== 1 || rows[0] !== "2026-09-11 1000") {
        throw new Error(`Forced payoff with auto-generate off left debt spending: ${JSON.stringify(rows)}`);
      }
      const p = ui.calculateSnowballProjection(2026, 8, false).payoffByDebtId[id];
      if (!p || p.year !== 2026 || p.month !== 8 || p.day !== 11) {
        throw new Error(`Forced payoff not seen by the projection: ${JSON.stringify(p)}`);
      }
      s.cancelPendingSave();
      FIXED = new RealDate(2026, 8, 23, 12, 0, 0);
    }
    // (d) Semi-monthly with one payment skipped: the other, real payment is
    // kept at full amount rather than zeroed to match the month's target.
    {
      const { s, rm, ui, debt } = setup({ recurrence: "semi-monthly", semiMonthlyDays: [1, 15],
        dueStartDate: "2026-10-01", balance: 5000 });
      s.addRecurringTransaction({ startDate: "2026-09-01", amount: 3000, type: "income",
        description: "Pay", recurrence: "monthly" });
      s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      rm.toggleSkipTransaction("2026-11-01", debt.minRecurringId);
      ui.ensureSnowballPaymentsForHorizon(2026, 8);
      rm.applyRecurringTransactions(2026, 10);
      const nov = visibleDebtRows(s).filter((r) => r.startsWith("2026-11"));
      if (nov.length !== 1 || nov[0] !== "2026-11-15 100") {
        throw new Error(`Semi-monthly skip zeroed the real payment: ${JSON.stringify(nov)}`);
      }
      s.cancelPendingSave();
    }
    console.log("✅ Skipped, moved and force-generated debt payments reach the projection exactly once");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 115: A \"This And Future\" Edit On A Month-End Clamp Keeps The Due Day");
{
  // A monthly bill due the 29th-31st lands on the last day of each shorter
  // month. Splitting the series on that clamped occurrence used to anchor the
  // new series there, so a bill due the 29th became "monthly on the 28th"
  // after a February edit — every later payment a day early.
  const split = (rt, clickDate) => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    s.addRecurringTransaction(rt);
    const [cy, cm] = clickDate.split("-").map(Number);
    rm.applyRecurringTransactions(cy, cm - 1);
    const idx = s.getTransactions()[clickDate].findIndex((t) => t.recurringId === rt.id);
    rm.editTransaction(clickDate, idx, { amount: 75, type: "expense", description: "Bill" }, "future");
    rm.invalidateCache();
    for (let m = 0; m < 7; m++) rm.applyRecurringTransactions(2026, m);
    const rows = [];
    Object.keys(s.getTransactions()).sort().forEach((d) =>
      s.getTransactions()[d].forEach((t) => rows.push(`${d}:${t.amount}`)));
    s.cancelPendingSave();
    return { rows: rows.join(" "), series: s.getRecurringTransactions().length };
  };
  const a = split({ id: "a", startDate: "2026-01-29", amount: 50, type: "expense",
    description: "Bill", recurrence: "monthly" }, "2026-02-28");
  const aWant = "2026-01-29:50 2026-02-28:75 2026-03-29:75 2026-04-29:75 2026-05-29:75 2026-06-29:75 2026-07-29:75";
  if (a.rows !== aWant) throw new Error(`Day-29 split drifted: ${a.rows}`);
  // Business-day adjusted: May 31 2026 is a Sunday and lands on Fri May 29 —
  // exactly once, from the new series.
  const b = split({ id: "b", startDate: "2026-01-31", amount: 50, type: "expense",
    description: "Bill", recurrence: "monthly", businessDayAdjustment: "previous" }, "2026-04-30");
  const bWant = "2026-01-30:50 2026-02-27:50 2026-03-31:50 2026-04-30:75 2026-05-29:75 2026-06-30:75 2026-07-31:75";
  if (b.rows !== bWant) throw new Error(`Adjusted day-31 split wrong: ${b.rows}`);
  // The edited occurrence was the last one the cap allows: no empty successor.
  const c = split({ id: "c", startDate: "2026-01-31", amount: 50, type: "expense",
    description: "Bill", recurrence: "monthly", maxOccurrences: 4 }, "2026-04-30");
  if (c.rows !== "2026-01-31:50 2026-02-28:50 2026-03-31:50 2026-04-30:75" || c.series !== 1) {
    throw new Error(`Capped split wrong: ${c.rows} (${c.series} series)`);
  }
  // countOccurrencesBefore sizes the new series' cap. A "last day of every
  // month" series started Jun 30 has paid only Jun 30 before Jul 31.
  const rmCount = new RecurringTransactionManager(new TransactionStore());
  const lastDay = { startDate: "2026-06-30", recurrence: "monthly", lastDayOfMonth: true };
  const counted = rmCount.countOccurrencesBefore(lastDay, new Date(2026, 6, 31, 12));
  if (counted !== 1) throw new Error(`Last-day series counted ${counted} occurrences before Jul 31, expected 1`);
  if (rmCount.countOccurrencesBefore(lastDay, new Date(2026, 7, 1, 12)) !== 2) {
    throw new Error("Last-day series must count Jun 30 and Jul 31 before Aug 1");
  }
  console.log("✅ A split on a clamped month-end occurrence keeps the series' due day");
}

console.log("TEST 116: A Monthly Series Keeps Its Day Across A Reload");
{
  // loadData stamps lastDayOfMonth on a monthly series whose flag is ABSENT
  // and whose start is a month's last day — the legacy inference. Writers only
  // ever set the flag when true, so a bill started Sep 30 with the box
  // unchecked ran on the 30th until the next reload and on the 31st after it.
  const octoberDay = (s, id) => {
    const rm = new RecurringTransactionManager(s);
    rm.applyRecurringTransactions(2026, 9);
    return Object.keys(s.getTransactions()).find((d) =>
      s.getTransactions()[d].some((t) => t.recurringId === id));
  };
  localStorage.clear();
  const s = new TransactionStore();
  s.resetData();
  s.addRecurringTransaction({ id: "rent", startDate: "2026-09-30", amount: 900,
    type: "expense", description: "Rent", recurrence: "monthly" });
  // A series moved onto a month-end start (bank reconcile's "Move series").
  s.addRecurringTransaction({ id: "gym", startDate: "2026-09-29", amount: 30,
    type: "expense", description: "Gym", recurrence: "monthly" });
  delete s.getRecurringTransactions().find((r) => r.id === "gym").lastDayOfMonth;
  s.updateRecurringTransaction("gym", { startDate: "2026-09-30" });
  if (octoberDay(s, "rent") !== "2026-10-30") throw new Error("Rent not on the 30th in-session");
  s.saveData(false);
  s.cancelPendingSave();
  const reloaded = new TransactionStore();
  const rentDay = octoberDay(reloaded, "rent");
  if (rentDay !== "2026-10-30") throw new Error(`Rent moved to ${rentDay} after a reload`);
  const gymDay = octoberDay(reloaded, "gym");
  if (gymDay !== "2026-10-30") throw new Error(`Moved series landed on ${gymDay} after a reload`);
  reloaded.cancelPendingSave();
  // A "this and future" split landing on a 30th: the new series is created
  // through the store, so it is pinned too.
  localStorage.clear();
  const s2 = new TransactionStore();
  s2.resetData();
  const rm2 = new RecurringTransactionManager(s2);
  s2.addRecurringTransaction({ id: "bill", startDate: "2026-08-30", amount: 40,
    type: "expense", description: "Bill", recurrence: "monthly" });
  rm2.applyRecurringTransactions(2026, 8);
  const idx = s2.getTransactions()["2026-09-30"].findIndex((t) => t.recurringId === "bill");
  rm2.editTransaction("2026-09-30", idx, { amount: 45, type: "expense", description: "Bill" }, "future");
  const successor = s2.getRecurringTransactions().find((r) => r.id !== "bill");
  s2.saveData(false);
  s2.cancelPendingSave();
  const s2r = new TransactionStore();
  const splitDay = octoberDay(s2r, successor.id);
  if (splitDay !== "2026-10-30") throw new Error(`Split series landed on ${splitDay} after a reload`);
  s2r.cancelPendingSave();
  // Genuine legacy data still migrates — on import too, so the in-session
  // schedule matches the one after the next reload.
  localStorage.clear();
  const s3 = new TransactionStore();
  s3.resetData();
  s3.importData({ transactions: {}, monthlyBalances: {}, recurringTransactions: [{ id: "legacy",
    startDate: "2026-06-30", amount: 10, type: "expense", description: "Old",
    recurrence: "monthly" }] });
  const legacyDay = octoberDay(s3, "legacy");
  if (legacyDay !== "2026-10-31") throw new Error(`Imported legacy last-day series ran on ${legacyDay}`);
  s3.cancelPendingSave();
  console.log("✅ Monthly series keep their day across reloads; legacy last-day series still migrate");
}

console.log("TEST 117: Concurrent Draws On Two Devices Both Reach The Bucket");
{
  // A bucket's amount is its remainder, debited in place, and the merge keeps
  // the newer copy of each row — so a draw made on one device between syncs
  // was lost from the bucket while its expense survived: spend counted twice.
  // For a recurring bucket the first draw of a period also MINTS its id, so
  // two devices each minted one and the merge kept both: the period reserved
  // twice over.
  const RealDate = Date;
  let T = new RealDate(2026, 8, 23, 12, 0, 0).getTime();
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(T); else super(...a); }
    static now() { return T; }
  }
  global.Date = FrozenDate;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const device = (data) => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    if (data) s.importData(clone(data));
    return s;
  };
  const rows = (data) => Object.keys(data.transactions).flatMap((d) => data.transactions[d]);
  try {
    // (a) One-time bucket, $20 on device A and $30 on device B.
    const base = device();
    base.addTransaction("2026-09-20", { amount: 200, type: "expense", allocated: true,
      settled: true, description: "Groceries" });
    const bucketId = base.getTransactions()["2026-09-20"][0].id;
    const baseData = clone(base.exportData());
    base.cancelPendingSave();
    const draw = (s, id, amount, desc) => s.addTransaction("2026-09-23", { amount,
      type: "expense", description: desc, allocationDraws: [{ allocationId: id, amount: null }] });
    T += 60000;
    const A = device(baseData);
    draw(A, bucketId, 20, "A");
    const aData = clone(A.exportData());
    A.cancelPendingSave();
    T += 60000;
    const B = device(baseData);
    draw(B, bucketId, 30, "B");
    const bData = clone(B.exportData());
    const sync = new CloudSync(B, () => {});
    for (const [l, r] of [[bData, aData], [aData, bData]]) {
      const m = sync._mergeData(clone(l), clone(r));
      const bucket = rows(m).find((t) => t.id === bucketId);
      if (bucket.amount !== 150) throw new Error(`Merged one-time bucket holds ${bucket.amount}, expected 150`);
    }
    // A merge with a copy of itself changes nothing.
    const self = sync._mergeData(clone(bData), clone(bData));
    if (rows(self).find((t) => t.id === bucketId).amount !== 170) {
      throw new Error("A self-merge moved the bucket");
    }
    B.cancelPendingSave();

    // (b) Recurring bucket: both devices make the period's FIRST draw.
    const rbase = device();
    rbase.addRecurringTransaction({ id: "groc", startDate: "2026-09-19", amount: 200,
      type: "expense", allocated: true, settled: true, description: "Groceries",
      recurrence: "weekly" });
    const rbaseData = clone(rbase.exportData());
    rbase.cancelPendingSave();
    const drawPeriod = (s, amount, desc) => {
      new RecurringTransactionManager(s).applyRecurringTransactions(2026, 8);
      const live = s.getAllocations("2026-09-23").find((a) => a.recurringId === "groc");
      draw(s, live.id, amount, desc);
    };
    T += 60000;
    const RA = device(rbaseData);
    drawPeriod(RA, 20, "A");
    const raData = clone(RA.exportData());
    T += 60000;
    const RB = device(rbaseData);
    drawPeriod(RB, 30, "B");
    const rbData = clone(RB.exportData());
    const rsync = new CloudSync(RB, () => {});
    const m = rsync._mergeData(clone(rbData), clone(raData));
    const periodBuckets = (m.transactions["2026-09-19"] || []).filter((t) => t.allocated === true);
    if (periodBuckets.length !== 1 || periodBuckets[0].amount !== 150) {
      throw new Error(`Merged period buckets: ${JSON.stringify(periodBuckets.map((t) => t.amount))}, expected one of 150`);
    }
    const keeperId = periodBuckets[0].id;
    const loserId = [raData, rbData].map((d) => d.transactions["2026-09-19"][0].id)
      .find((id) => id !== keeperId);
    if (!m._deletedItems.transactions.some((d) => d.id === loserId)) {
      throw new Error("The collapsed duplicate bucket was not tombstoned");
    }
    if (rows(m).some((t) => t.drawsFromAllocationId && t.drawsFromAllocationId !== keeperId)) {
      throw new Error("A draw still points at the collapsed duplicate");
    }
    // The losing device drew $10 more from its own copy before pulling; the
    // pull converges on the same single bucket.
    T += 60000;
    const lost = device(loserId === raData.transactions["2026-09-19"][0].id ? raData : rbData);
    draw(lost, loserId, 10, "late");
    const lostData = clone(lost.exportData());
    const pulled = rsync._mergeData(lostData, clone(m));
    const after = (pulled.transactions["2026-09-19"] || []).filter((t) => t.allocated === true);
    if (after.length !== 1 || after[0].id !== keeperId || after[0].amount !== 140) {
      throw new Error(`After the pull: ${JSON.stringify(after.map((t) => `${t.id}:${t.amount}`))}, expected ${keeperId}:140`);
    }
    const C = device(pulled);
    const cs = new CalculationService(C, new RecurringTransactionManager(C));
    if (cs.getReservedTotalOnOrBefore("2026-09-23") !== 140) {
      throw new Error(`Converged data reserves ${cs.getReservedTotalOnOrBefore("2026-09-23")}, expected 140`);
    }
    [RA, RB, lost, C].forEach((s) => s.cancelPendingSave());
    console.log("✅ Concurrent draws reach the bucket; duplicate period buckets collapse and converge");
  } finally {
    global.Date = RealDate;
  }
}

console.log('TEST 109: Fresh Monthly Totals And Invalidated Reserve Lookups');
{
  localStorage.clear();
  const s = new TransactionStore();
  const rm = new RecurringTransactionManager(s);
  const cs = new CalculationService(s, rm);
  const assert = require('assert');
  s.addRecurringTransaction({ id: 'monthly-income', type: 'income', amount: 100,
    startDate: '2026-09-01', recurrence: 'monthly' });
  assert.strictEqual(cs.calculateMonthlySummary(2026, 8).income, 100);
  assert.strictEqual(cs.getReservedTotalOnOrBefore('2026-09-20'), 0);
  s.addTransaction('2026-09-20', { type: 'expense', allocated: true, amount: 25 });
  cs.invalidateReservedIndex();
  assert.strictEqual(cs.getReservedTotalOnOrBefore('2026-09-20'), 25);
  s.cancelPendingSave();
}

console.log('TEST 108: Recurring Auto-Close-Out Buckets Respect The Expense Date');
{
  localStorage.clear();
  const s = new TransactionStore();
  const assert = require('assert');
  s.transactions = { '2026-09-20': [{ id: 'daily-bucket', recurringId: 'daily-series',
    type: 'expense', amount: 50, allocated: true, autoCloseout: true }] };
  assert.strictEqual(s.getAllocations('2026-09-20').length, 1);
  assert.strictEqual(s.getAllocations('2026-09-21').length, 0);
  s.transactions['2026-09-20'][0].closeoutDate = '2026-09-22';
  assert.strictEqual(s.getAllocations('2026-09-22').length, 1);
  assert.strictEqual(s.getAllocations('2026-09-23').length, 0);
}

console.log('TEST 106: Invalid Weekdays And Short-Month Recurrences');
{
  localStorage.clear();
  const s = new TransactionStore();
  const rm = new RecurringTransactionManager(s);
  const assert = require('assert');
  // A VM timeout makes a regression fail instead of hanging the test runner.
  const context = vm.createContext({ rm });
  for (const weekday of [-1, 7, 1.5, '1']) {
    context.weekday = weekday;
    assert.strictEqual(vm.runInContext('rm.getNthDayOfMonth(2026, 1, weekday, 1)', context, { timeout: 500 }), null);
  }
  assert.strictEqual(rm.getNthDayOfMonth(2026, 1, 1, 1).getDate(), 2);
  s.addRecurringTransaction({ id: 'twice-monthly', startDate: '2026-01-15', amount: 10,
    type: 'expense', recurrence: 'semi-monthly', semiMonthlyDays: [15, 30] });
  rm.applyRecurringTransactions(2026, 1);
  assert.deepStrictEqual(Object.keys(s.getTransactions()).sort(), ['2026-02-15', '2026-02-28']);
  s.addRecurringTransaction({ id: 'limited-month-end', startDate: '2026-01-30', amount: 10,
    type: 'expense', recurrence: 'semi-monthly', semiMonthlyDays: [30, 31], maxOccurrences: 2 });
  rm.invalidateCache();
  rm.applyRecurringTransactions(2026, 1);
  assert.strictEqual(Object.values(s.getTransactions()).flat()
    .filter(t => t.recurringId === 'limited-month-end').length, 0);
}

console.log('TEST 105: Reconciliation Dates And Stale Row Identity');
{
  localStorage.clear();
  const s = new TransactionStore();
  const rm = new RecurringTransactionManager(s);
  const ui = new BankReconcileUI(s, rm);
  ui._afterMutation = () => {};
  const assert = require('assert');
  for (const date of ['2/29/2025', '2/31/2026', '4/31/2026']) {
    assert.strictEqual(ui._toIsoDate(date), null, date);
  }
  assert.strictEqual(ui._toIsoDate('2/29/2024'), '2024-02-29');
  s.addTransaction('2026-09-02', { type: 'balance', amount: 100 });
  ui._addBankRow({ date: '2026-09-01', postedDate: '2026-09-03', signed: -10, description: 'Coffee' }, true);
  assert.strictEqual(s.getTransactions()['2026-09-03'][0].amount, 10);
  const cs = new CalculationService(s, rm);
  cs.updateMonthlyBalances(new Date(2026, 8, 3));
  assert.strictEqual(cs.getRunningBalanceForDate('2026-09-03'), 90);
  const entry = s.getTransactions()['2026-09-03'][0];
  const snapshot = { ...entry, date: '2026-09-03', recurringId: null };
  assert.strictEqual(ui._currentIndex(snapshot), 0);
  s.deleteTransaction('2026-09-03', 0);
  s.addTransaction('2026-09-03', { type: 'expense', amount: 10, description: 'Coffee' });
  assert.strictEqual(ui._currentIndex(snapshot), -1);
  ui._addBankRow({ date: '2026-09-04', postedDate: '2026-09-05', signed: -12, description: 'Pending' }, false);
  assert.strictEqual(s.getTransactions()['2026-09-04'][0].settled, false);
}

// TEST 118: A user-set payoff priority reorders the snowball — and every site
// that decides "which debt next" agrees on it. Four places sort debts for the
// snowball (the lump-sum sweep, the monthly target, the projection's infusion
// redistribution, the historical snapshot); each used to hand-roll
// smallest-first. (A fifth, the infusion breakdown's own simulation, is gone:
// the breakdown now reads the projection and the snapshot — TEST 142.) Pinned here: prioritized debts clear first, lowest number
// first, and strictly (a smaller auto debt waits even when it would fit);
// equal priorities fall back to smallest-first; an untargeted infusion lands
// on the priority head identically in the projection, the snapshot and the
// infusion breakdown; bad stored values normalize to "auto"; and clearing the
// priorities restores the exact smallest-first baseline.
console.log("TEST 118: Payoff Priority Orders The Snowball");
{
  const T118_RealDate = Date;
  const T118_TODAY = new T118_RealDate(2026, 5, 15, 12, 0, 0); // 2026-06-15
  class T118_FrozenDate extends T118_RealDate {
    constructor(...args) {
      if (args.length === 0) { super(T118_TODAY.getTime()); } else { super(...args); }
    }
    static now() { return T118_TODAY.getTime(); }
  }
  // Each built store has debounced saves pending; cancelled in `finally`
  // so they cannot fire into the async sync tests (see TEST 121).
  const built = [];
  global.Date = T118_FrozenDate;
  try {
    const assert = require("assert");
    // Eight zero-interest, zero-minimum debts ($100 … $800), so only lump sums
    // and infusions ever clear one and the clearance order IS the payoff order.
    const build = ({ income, infusion }) => {
      localStorage.clear();
      const s = new TransactionStore();
      built.push(s);
      s.resetData();
      const rm = new RecurringTransactionManager(s);
      const calc = new CalculationService(s, rm);
      const ui = Object.create(DebtSnowballUI.prototype);
      ui.store = s;
      ui.recurringManager = rm;
      ui.calculationService = calc;
      ui.daySpecificOptions = [];
      if (income) {
        s.addRecurringTransaction({
          startDate: "2026-06-01", amount: income, type: "income",
          description: "Salary", recurrence: "monthly",
        });
      }
      const ids = {};
      for (let n = 1; n <= 8; n++) {
        ids[`D${n}`] = s.addDebt({
          name: `D${n}`, balance: n * 100, minPayment: 0, dueDay: 28,
          recurrence: "monthly", interestRate: 0, dueStartDate: "2026-06-28",
        });
      }
      if (infusion) {
        s.addCashInfusion({ name: "Bonus", amount: infusion, date: "2026-07-01", targetDebtId: null });
      }
      s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true });
      const setPriorities = (map) => {
        Object.keys(ids).forEach((key) => {
          s.updateDebt(ids[key], { payoffPriority: key in map ? map[key] : null });
        });
      };
      const project = () => {
        rm.invalidateCache();
        rm.applyRecurringTransactions(2026, 5);
        return ui.calculateSnowballProjection(2026, 5, true);
      };
      const clearanceOrder = (projection) =>
        Object.keys(ids)
          .filter((key) => projection.payoffByDebtId[ids[key]])
          .sort((a, b) =>
            projection.payoffByDebtId[ids[a]].seq - projection.payoffByDebtId[ids[b]].seq);
      const payoffDay = (projection, key) => {
        const p = projection.payoffByDebtId[ids[key]];
        return p ? `${p.year}-${p.month}-${p.day}` : null;
      };
      return { s, ui, ids, setPriorities, project, clearanceOrder, payoffDay };
    };

    // (a) Baseline, then two LARGER debts prioritized.
    {
      const t = build({ income: 1000 });
      const baseline = t.project();
      const baseOrder = t.clearanceOrder(baseline);
      assert.deepStrictEqual(baseOrder, ["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"],
        "no priorities → smallest balance first");
      const baseDays = Object.keys(t.ids).map((k) => t.payoffDay(baseline, k));

      t.setPriorities({ D7: 1, D8: 2 });
      const prioritized = t.project();
      const order = t.clearanceOrder(prioritized);
      assert.deepStrictEqual(order.slice(0, 2), ["D7", "D8"],
        `prioritized debts clear first, in priority order (got ${order.join(",")})`);
      assert.deepStrictEqual(order.slice(2), ["D1", "D2", "D3", "D4", "D5", "D6"],
        "unranked debts follow, smallest first");
      // Strict: $1000 on hand pays D7 ($700) on the first projected day, and the
      // $300 left over would clear D1 — but D1 must wait for D8.
      const seqOf = (key) => prioritized.payoffByDebtId[t.ids[key]].seq;
      assert.ok(seqOf("D1") > seqOf("D8"), "a smaller unranked debt never jumps a prioritized one");
      assert.strictEqual(t.payoffDay(prioritized, "D7"), t.payoffDay(baseline, "D1"),
        "D7 is paid on the first projected day — the day D1 used to be");
      assert.strictEqual(t.payoffDay(prioritized, "D1") === t.payoffDay(baseline, "D1"), false,
        "the priority actually moved D1's payoff");

      // The month's snowball target (what the calendar's snowball row is
      // written against) follows the priority too: at June's end D7 is paid,
      // so the target is D8 — not D1, the smallest still open.
      assert.strictEqual(baseline.monthTargets["2026-06"].targetDebtId, t.ids.D5);
      assert.strictEqual(prioritized.monthTargets["2026-06"].targetDebtId, t.ids.D8,
        "the monthly target is the priority head");

      // (b) Equal priority → smallest of the tied group first.
      t.setPriorities({ D2: 1, D8: 1 });
      const tied = t.clearanceOrder(t.project());
      assert.deepStrictEqual(tied.slice(0, 2), ["D2", "D8"], "equal priorities fall back to smallest-first");

      // (c) Clearing every priority restores the baseline exactly.
      t.setPriorities({});
      const restored = t.project();
      assert.deepStrictEqual(t.clearanceOrder(restored), baseOrder);
      assert.deepStrictEqual(Object.keys(t.ids).map((k) => t.payoffDay(restored, k)), baseDays,
        "clearing priorities restores every payoff day");
    }

    // (d) An untargeted infusion lands on the priority head — identically in
    // the projection, the historical snapshot and the infusion breakdown.
    {
      const t = build({ infusion: 850 });
      t.setPriorities({ D8: 1, D7: 2 });
      const projection = t.project();
      const infId = t.s.getCashInfusions()[0].id;
      const split = t.ui.calculateInfusionAllocations(projection)[infId] || {};
      assert.strictEqual(split[t.ids.D8], 800, "infusion clears the priority-1 debt");
      assert.strictEqual(split[t.ids.D7], 50, "the rest goes to priority 2");
      assert.strictEqual(Object.keys(split).length, 2, "nothing reaches the unranked debts");
      assert.ok(projection.payoffByDebtId[t.ids.D8], "the projection clears D8 with the infusion");
      assert.ok(!projection.payoffByDebtId[t.ids.D1], "the projection does not spend it on D1");
      const snap = t.ui.getHistoricalDebtSnapshot(new T118_RealDate(2026, 7, 1));
      assert.strictEqual(snap.remainingByDebtId[t.ids.D8], 0, "snapshot agrees: D8 cleared");
      assert.strictEqual(snap.remainingByDebtId[t.ids.D7], 650, "snapshot agrees: $50 on D7");
      assert.strictEqual(snap.remainingByDebtId[t.ids.D1], 100, "snapshot agrees: D1 untouched");

      // Same data without priorities spends it smallest-first (the old rule).
      t.setPriorities({});
      const base = t.ui.calculateInfusionAllocations(t.project())[infId] || {};
      assert.strictEqual(base[t.ids.D1], 100);
      assert.strictEqual(base[t.ids.D4], 250);
    }

    // (e) Stored values normalize; only a whole 1–99 is a rank.
    {
      const t = build({});
      const cases = [["abc", null], [-1, null], [0, null], [1.5, null], [Infinity, null],
        [null, null], [100, null], [{}, null], [true, null], ["2", 2], [99, 99], [1, 1]];
      cases.forEach(([input, expected]) => {
        t.s.updateDebt(t.ids.D1, { payoffPriority: input });
        const stored = t.s.getDebts().find((d) => d.id === t.ids.D1).payoffPriority;
        assert.strictEqual(stored, expected, `payoffPriority ${String(input)} → ${expected}`);
      });
      // A wrong shape that bypassed the store still sorts as unranked.
      assert.strictEqual(t.ui._debtPayoffRank({ payoffPriority: "1" }), UNRANKED_PAYOFF);
      assert.strictEqual(t.ui._debtPayoffRank(null), UNRANKED_PAYOFF);
    }
    console.log("✅ Payoff priority orders the snowball; every sort site agrees");
  } finally {
    built.forEach((s) => s.cancelPendingSave());
    global.Date = T118_RealDate;
  }
}

console.log("TEST 119: An Nth-Weekday Series Caps Occurrences, Not Months");
{
  // The form lets the start date be any day and the pattern any Nth weekday,
  // so the start month often has no occurrence (start Jan 20, "1st Monday").
  // The cap counted MONTHS since the start, so that empty month spent one of
  // the user's N payments and the series stopped after N−1. The sibling
  // countOccurrencesBefore (which sizes a "this and future" split's new cap)
  // compared getNthDayOfMonth's local MIDNIGHT against noon dates, so an
  // occurrence ON the start date was missed and one ON the boundary counted.
  const assert = require("assert");
  const occurrences = (s, ids) => Object.keys(s.getTransactions()).sort().flatMap((d) =>
    s.getTransactions()[d].filter((t) => ids.includes(t.recurringId)).map(() => d));
  // (a) Expansion honors the cap exactly.
  {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    s.addRecurringTransaction({ id: "nth", startDate: "2027-01-20", amount: 10, type: "expense",
      description: "Club", recurrence: "monthly", daySpecific: true, daySpecificData: "1-1",
      maxOccurrences: 3 });
    for (let m = 0; m < 8; m++) rm.applyRecurringTransactions(2027, m);
    assert.deepStrictEqual(occurrences(s, ["nth"]), ["2027-02-01", "2027-03-01", "2027-04-05"],
      "three payments, the first in the month after the start");
    s.cancelPendingSave();
  }
  // (b) countOccurrencesBefore compares calendar dates.
  {
    const rm = new RecurringTransactionManager(new TransactionStore());
    const onStart = { startDate: "2027-02-01", recurrence: "monthly", daySpecific: true, daySpecificData: "1-1" };
    const offStart = { ...onStart, startDate: "2027-01-20" };
    const at = (str) => Utils.parseDateString(str);
    assert.strictEqual(rm.countOccurrencesBefore(onStart, at("2027-03-01")), 1, "Feb 1 only; Mar 1 is not before itself");
    assert.strictEqual(rm.countOccurrencesBefore(onStart, at("2027-03-02")), 2, "the start date's own occurrence counts");
    assert.strictEqual(rm.countOccurrencesBefore(offStart, at("2027-03-01")), 1);
  }
  // (c) A "this and future" split keeps the total at the cap.
  {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    s.addRecurringTransaction({ id: "nth", startDate: "2027-01-20", amount: 10, type: "expense",
      description: "Club", recurrence: "monthly", daySpecific: true, daySpecificData: "1-1",
      maxOccurrences: 4 });
    for (let m = 0; m < 5; m++) rm.applyRecurringTransactions(2027, m);
    const idx = s.getTransactions()["2027-04-05"].findIndex((t) => t.recurringId === "nth");
    rm.editTransaction("2027-04-05", idx, { amount: 20, type: "expense", description: "Club" }, "future");
    for (let m = 0; m < 10; m++) rm.applyRecurringTransactions(2027, m);
    const ids = s.getRecurringTransactions().map((r) => r.id);
    assert.deepStrictEqual(occurrences(s, ids), ["2027-02-01", "2027-03-01", "2027-04-05", "2027-05-03"],
      "four payments in all across the split");
    s.cancelPendingSave();
  }
  console.log("✅ Nth-weekday caps count real occurrences on both paths");
}

console.log("TEST 120: A Released Debt Minimum Survives The Expansion Cache");
{
  // adjustMinimumPaymentTransactions hides a minimum the projection no longer
  // needs (modifiedInstance, amount 0) and releases it when the target rises
  // again. The released row is a plain expansion, so the next expansion clears
  // it — and on a cold start the month's cache never captured it (it was a
  // modified instance at capture time), so replaying the cache dropped the
  // payment outright: a real minimum missing for the rest of the session.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 23, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    localStorage.clear();
    const s1 = new TransactionStore();
    s1.resetData();
    const rm1 = new RecurringTransactionManager(s1);
    const ui1 = new DebtSnowballUI(s1, rm1, () => {}, new CalculationService(s1, rm1));
    s1.addRecurringTransaction({ id: "min", startDate: "2026-11-10", amount: 50, type: "expense",
      description: "Debt Payment: Card", recurrence: "monthly", debtId: "d1", debtRole: "minimum" });
    rm1.applyRecurringTransactions(2026, 10);
    ui1.adjustMinimumPaymentTransactions(2026, 10, { d1: 0 });
    s1.saveData(false);
    s1.cancelPendingSave();

    // Cold start: the hidden row is persisted, so the cache is built without it.
    const s = new TransactionStore();
    const rm = new RecurringTransactionManager(s);
    const ui = new DebtSnowballUI(s, rm, () => {}, new CalculationService(s, rm));
    rm.applyRecurringTransactions(2026, 10);
    assert.strictEqual(s.getTransactions()["2026-11-10"][0].hidden, true, "setup: hidden after reload");
    ui.adjustMinimumPaymentTransactions(2026, 10, { d1: 50 });
    rm.applyRecurringTransactions(2026, 10);
    const rows = (s.getTransactions()["2026-11-10"] || []).filter((t) => t.recurringId === "min");
    assert.strictEqual(rows.length, 1, "the released minimum is still on the calendar");
    assert.strictEqual(rows[0].amount, 50, "at its definition amount");
    assert.notStrictEqual(rows[0].hidden, true);
    s.cancelPendingSave();
    console.log("✅ Releasing a hidden minimum brings it back instead of dropping it");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 121: A Debt Due On The 30th Is Not A Last-Day Debt");
{
  // buildDebtRecurringTransaction inferred "last day of every month" from the
  // start date, which cannot tell a due day of 31 from a due day of 30 whose
  // first due month has 30 days (or the 28th with a February start) — those
  // paid on the 31st of every long month. saveDebt now records the typed due
  // day's intent as dueLastDay; debts saved before the flag keep the old
  // inference.
  const assert = require("assert");
  // Every store here saved a debt, so each has a debounced save pending; left
  // alone, those timers fire during the async sync tests that run after the
  // synchronous ones and overwrite their localStorage (TEST 95 flaked on it).
  const stores = [];
  const save = (dueDay, startDate) => {
    localStorage.clear();
    const s = new TransactionStore();
    stores.push(s);
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const ui = Object.create(DebtSnowballUI.prototype);
    ui.store = s;
    ui.recurringManager = rm;
    ui.editingDebtId = null;
    ui.convertingFromRecurringId = null;
    ui.debtNameInput = { value: "Card" };
    ui.debtBalanceInput = { value: "1000" };
    ui.debtMinPaymentInput = { value: "50" };
    ui.debtRecurrenceInput = { value: "monthly" };
    ui.debtStartDateInput = { value: startDate };
    ui.debtDueDayInput = { value: String(dueDay) };
    ui.debtDueDayPatternInput = { value: "" };
    ui.debtInterestInput = { value: "0" };
    ui.hideDebtForm = () => {};
    ui.refresh = () => {};
    ui.onUpdate = () => {};
    ui.saveDebt();
    const debt = s.getDebts()[0];
    const julyDay = (year, month) => {
      rm.applyRecurringTransactions(year, month);
      const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
      return Object.keys(s.getTransactions()).find((d) => d.startsWith(prefix) &&
        s.getTransactions()[d].some((t) => t.recurringId === debt.minRecurringId));
    };
    const out = { debt, day: julyDay };
    return out;
  };
  {
    const { debt, day } = save(30, "2026-06-10");
    assert.strictEqual(debt.dueLastDay, false);
    assert.strictEqual(day(2026, 6), "2026-07-30", "due the 30th pays on the 30th of July");
    assert.strictEqual(day(2027, 1), "2027-02-28", "clamped in February");
  }
  {
    const { debt, day } = save(31, "2026-06-10");
    assert.strictEqual(debt.dueLastDay, true);
    assert.strictEqual(day(2026, 6), "2026-07-31", "due the 31st pays on the last day");
  }
  {
    const { debt, day } = save(28, "2026-02-05");
    assert.strictEqual(debt.dueLastDay, false);
    assert.strictEqual(day(2026, 2), "2026-03-28", "a Feb 28 start due the 28th stays on the 28th");
  }
  {
    // Clamped in the first month: the last day is the closest the recurrence
    // can come to "the 30th" (February has none).
    const { debt } = save(30, "2026-02-05");
    assert.strictEqual(debt.dueLastDay, true);
  }
  {
    // Debts saved before the flag keep inferring it from the start date.
    const s = new TransactionStore();
    const ui = Object.create(DebtSnowballUI.prototype);
    const legacy = s._normalizeDebt({ name: "Old", balance: 1, minPayment: 1, dueDay: 30,
      recurrence: "monthly", dueStartDate: "2026-06-30" });
    assert.strictEqual(legacy.dueLastDay, null);
    assert.strictEqual(ui.buildDebtRecurringTransaction(legacy).lastDayOfMonth, true);
    assert.strictEqual(s._normalizeDebt({ ...legacy, dueLastDay: "yes" }).dueLastDay, null);
  }
  stores.forEach((s) => s.cancelPendingSave());
  console.log("✅ A debt's last-day schedule follows the due day the user typed");
}

console.log("TEST 122: A Drifted Minimum Series Is Put Back On Its Debt's Schedule");
{
  // The projection schedules minimums from the DEBT, the calendar from the
  // stored series. Older builds' bank-reconcile "Move series" shifted a debt's
  // series start without touching the debt, so the calendar paid on the 2nd
  // and the plan on the 3rd — every month, for the life of the debt, and the
  // floor check read checking on the wrong side of the payment. The render
  // now adopts a drifted start into the debt (keeping the day the calendar
  // pays on) and rewrites any other drifted schedule field from the debt.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 23, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, cs);
    ui.renderPlan = () => {};
    s.addRecurringTransaction({ startDate: "2026-09-01", amount: 3000, type: "income",
      description: "Pay", recurrence: "monthly" });
    const id = s.addDebt({ name: "Loan", balance: 5000, minPayment: 262.21, dueDay: 3,
      recurrence: "monthly", interestRate: 0, dueStartDate: "2026-07-03" });
    ui.ensureMinimumPaymentRecurring(s.getDebts()[0]);
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
    // The legacy drift: the series moved a day earlier, the debt did not.
    const series = s.getRecurringTransactions().find((r) => r.debtId === id);
    series.startDate = "2026-07-02";
    // A second drift in a field the debt owns outright.
    series.businessDayAdjustment = "next";

    ui.ensureSnowballPaymentsForHorizon(2026, 8);
    const debt = s.getDebts().find((d) => d.id === id);
    assert.strictEqual(debt.dueStartDate, "2026-07-02", "the debt adopts the day the calendar pays on");
    assert.strictEqual(debt.dueDay, 2);
    assert.strictEqual(series.startDate, "2026-07-02", "the series start never moves");
    assert.strictEqual(series.businessDayAdjustment, "none", "other drift is rewritten from the debt");

    // And the projection now pays on the same day: the Oct 2 minimum is in
    // checking by the end of Oct 2 on both paths.
    const proj = ui.calculateSnowballProjection(2026, 9, false);
    const template = ui.buildDebtRecurringTransaction(debt);
    const occ = ui.getRecurringOccurrencesForMonth({ ...template, id: series.id }, 2026, 9);
    assert.deepStrictEqual(occ.map((o) => o.dateString), ["2026-10-02"]);
    assert.strictEqual(proj.monthTargets["2026-10"].minPaidByDebtId[id], 262.21);
    assert.strictEqual(ui.reconcileMinimumSeriesSchedules(), false, "idempotent");
    s.cancelPendingSave();
    console.log("✅ A drifted minimum series and its debt agree on the payment day");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 123: The Day Detail Shows What The Bank Shows");
{
  // The day-detail figures are the app's projection: they already count
  // today's scheduled bills, so nothing on screen matched the bank app's
  // posted/available balances. getBankView answers the bank's figures from
  // one rule (store.getBankStatus): the latest Ending Balance plus every
  // CLEARED row after it is posted; PENDING rows come off that for available;
  // everything else is EXPECTED and itemized. Fixture = the real 2026-09-28.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 28, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const add = (d, t) => s.addTransaction(d, t);
    add("2026-09-23", { amount: 366.76, type: "balance", description: "Ending Balance" });
    add("2026-09-24", { amount: 10.11, type: "expense", description: "Walmart", settled: true });
    add("2026-09-27", { amount: 17.22, type: "expense", description: "Chevron", settled: true });
    add("2026-09-27", { amount: 180.93, type: "balance", description: "Ending Balance" });
    add("2026-09-28", { amount: 14.3, type: "expense", description: "Walmart", settled: true });
    add("2026-09-28", { amount: 18.12, type: "expense", description: "Publix", settled: true });
    add("2026-09-28", { amount: 212, type: "income", description: "Suncoast ATM" });
    add("2026-09-28", { amount: 25, type: "expense", description: "TALKIAT", settled: false });
    add("2026-09-28", { amount: 101.11, type: "expense", description: "Extra Space Storage", settled: false });
    // A scheduled occurrence moved off the anchor day: the bank hasn't taken it.
    add("2026-09-28", { amount: 75, type: "expense", description: "Pounce", settled: true,
      movedFrom: "2026-09-27", originalRecurringId: "gone" });
    // Never reach the bank: a bucket, a hidden zeroed minimum, a skipped bill.
    add("2026-09-28", { amount: 60, type: "expense", description: "Horseback", allocated: true, settled: true });
    add("2026-09-28", { amount: 0, type: "expense", description: "Zeroed", hidden: true, settled: true });
    s.addRecurringTransaction({ startDate: "2026-07-28", amount: 79.51, type: "expense",
      description: "Debt Payment: Best Egg", recurrence: "monthly" });
    s.addRecurringTransaction({ startDate: "2026-08-28", amount: 2.99, type: "expense",
      description: "Apple Storage", recurrence: "monthly" });
    const skippedId = s.addRecurringTransaction({ startDate: "2026-08-28", amount: 40, type: "expense",
      description: "Gym", recurrence: "monthly" });
    rm.applyRecurringTransactions(2026, 8);
    const gymId = typeof skippedId === "string" ? skippedId
      : s.getRecurringTransactions().find((r) => r.description === "Gym").id;
    rm.toggleSkipTransaction("2026-09-28", gymId);
    cs.invalidateCache();

    let v = cs.getBankView("2026-09-28");
    assert.strictEqual(v.anchorDate, "2026-09-27");
    assert.strictEqual(v.posted, 360.51, "anchor + one-time rows the user entered");
    assert.strictEqual(v.available, 234.4, "unsettled expenses are the holds");
    assert.deepStrictEqual(v.expected.map((x) => x.description).sort(),
      ["Apple Storage", "Debt Payment: Best Egg", "Pounce"]);
    assert.strictEqual(v.expectedNet, -157.5);
    // The two views reconcile: everything the app counts = bank + not-yet.
    cs.updateMonthlyBalances(new Date(2026, 8, 28, 12, 0, 0));
    const b = cs.getDayBalanceBreakdown("2026-09-28");
    assert.strictEqual(cs.roundToCents(v.available + v.expectedNet), b.balanceExcludingAllocations);

    // Statement reconcile stamps each exact match: the Apple charge is a hold
    // at the bank, so it moves from "not in bank" to pending.
    const br = new BankReconcileUI(s, rm, () => {}, () => {});
    br._renderReport = () => {};
    const bank = (signed, description, pending) => ({ date: "2026-09-28", postedDate: "2026-09-28",
      signed, description, pending, matched: false });
    const rows = [
      bank(-14.3, "WM SUPERCENTER #778", false), bank(-18.12, "PUBLIX #266", false),
      bank(212, "Deposit at ATM SUNCOAST CREDIT UNION", false),
      bank(-2.99, "APPLE.COM/BILL", true), bank(-25, "WWW.TALKIAT* TAL", true),
      bank(-101.11, "EXTRA SPACE 0260", true),
    ];
    br._run(rows);
    const apple = s.getTransactions()["2026-09-28"].find((t) => t.description === "Apple Storage");
    assert.strictEqual(apple.bankStatus, "pending");
    assert.ok(apple.modifiedInstance === true && apple.id, "a stamped occurrence persists and syncs");
    cs.invalidateCache();
    v = cs.getBankView("2026-09-28");
    assert.strictEqual(v.posted, 360.51);
    assert.strictEqual(v.available, 231.41, "the bank app's available balance");
    assert.strictEqual(v.expectedNet, -154.51);
    // A defaulted row that already agrees is not rewritten, so a re-run is a no-op.
    assert.strictEqual(s.getTransactions()["2026-09-28"].find((t) => t.description === "Walmart").bankStatus, undefined);
    assert.strictEqual(br._stampBankStatuses(rows), false);

    // The chip's setter on a pure expansion, and the stamp, survive a reload.
    const day = s.getTransactions()["2026-09-28"];
    s.setTransactionBankStatus("2026-09-28", day.findIndex((t) => t.description === "Debt Payment: Best Egg"), "cleared");
    s.saveData();
    s.cancelPendingSave();
    const s2 = new TransactionStore();
    const rm2 = new RecurringTransactionManager(s2);
    const cs2 = new CalculationService(s2, rm2);
    rm2.applyRecurringTransactions(2026, 8);
    v = cs2.getBankView("2026-09-28");
    assert.strictEqual(v.posted, 281, "Best Egg cleared after a reload");
    assert.strictEqual(v.available, 151.9);
    assert.deepStrictEqual(v.expected.map((x) => x.description), ["Pounce"]);

    // Only the open window answers: not a day an earlier anchor closed, not
    // the future. The anchor day itself is the anchor.
    assert.strictEqual(cs2.getBankView("2026-09-25"), null);
    assert.strictEqual(cs2.getBankView("2026-09-29"), null);
    assert.deepStrictEqual([cs2.getBankView("2026-09-27").posted, cs2.getBankView("2026-09-27").expected.length], [180.93, 0]);

    // A wrong-typed stored status falls back to the default, never throws.
    ["cleared!", 42, {}, null].forEach((bad) => {
      assert.strictEqual(s2.getBankStatus({ type: "expense", settled: true, bankStatus: bad }), "cleared");
      assert.strictEqual(s2.getBankStatus({ type: "expense", recurringId: "r", bankStatus: bad }), "expected");
    });
    s2.cancelPendingSave();
    console.log("✅ Posted/available match the bank, and reconcile stamps what it matched");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 124: An Older Posted Line Can't Take A Newer Hold's Entry");
{
  // Pass 1 used to assign bank lines one at a time in date order, so the
  // earliest line with a shared payee word claimed the entry even when a later
  // line fit it exactly. The real 2026-09-28 statement: a posted 9/21
  // "RVT*Sallie Jones" $75 (the user's one-time "Pounce" entry) took the
  // unsettled 9/28 "RVT*SALLIE JONES" entry through the 7-day same-name window,
  // the 9/28 hold went unmatched, and the stamp marked a pending hold cleared,
  // so the day detail's posted figure came out $75 low.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 28, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const br = new BankReconcileUI(s, rm, () => {}, () => {});
    br._renderReport = () => {};
    s.addTransaction("2026-09-21", { amount: 75, type: "expense", description: "Pounce", settled: true });
    s.addTransaction("2026-09-27", { amount: 180.93, type: "balance", description: "Ending Balance" });
    s.addTransaction("2026-09-28", { amount: 75, type: "expense", description: "RVT*SALLIE JONES", settled: false });
    const csv =
      "Posted Date,Transaction Date,Description,Deposit,Withdrawal,Balance\n" +
      "9/28/2026,9/28/2026,RVT*SALLIE JONES,$75.00,,$0.00\n" +
      "9/21/2026,9/21/2026,Withdrawal Debit Card RVT*Sallie Jones Elemen 941-5755440 FL Card 2565,,($75.00),$955.14\n";
    const parsed = br._parseSuncoastCsv(csv);
    if (parsed.error) throw new Error("Parse error: " + parsed.error);
    br._run(parsed.rows);

    const hold = parsed.rows.find((b) => b.pending);
    const posted = parsed.rows.find((b) => !b.pending);
    assert.strictEqual(hold._match && hold._match.date, "2026-09-28", "the hold pairs with its own entry");
    assert.strictEqual(posted._match && posted._match.date, "2026-09-21", "the posted line keeps its same-day entry");
    assert.strictEqual(br.result.missingPending.length, 0);
    const entry = s.getTransactions()["2026-09-28"].find((t) => t.description === "RVT*SALLIE JONES");
    assert.strictEqual(s.getBankStatus(entry), "pending");
    cs.invalidateCache();
    const v = cs.getBankView("2026-09-28");
    assert.strictEqual(v.posted, 180.93);
    assert.strictEqual(v.available, 105.93);
    s.cancelPendingSave();
    console.log("✅ Exact matches are ranked across the statement, not claimed in date order");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 125: Bank Status Decides What Carries Forward");
{
  // Cleared = posted on the statement, and it lives on the day it cleared.
  // Pending (a hold) and Not in bank (nothing on the statement) are both
  // money that hasn't left yet, so both carry forward until it clears. The
  // chip, the carried-forward Settle and reconcile all write through
  // setTransactionBankStatus, which keeps an expense's `settled` in step.
  // Before, only Pending unsettled a row, reconcile never marked an entry the
  // statement lacked, and a typed-in entry the bank never saw read "✓ Cleared".
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 28, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);

    // The setter's pairing.
    s.addTransaction("2026-10-05", { amount: 9, type: "expense", description: "Plain", settled: true });
    s.addTransaction("2026-10-05", { amount: 9, type: "income", description: "Pay" });
    s.addTransaction("2026-10-05", { amount: 9, type: "expense", description: "Bucket", allocated: true, settled: true });
    const at = (d, desc) => s.getTransactions()[d].findIndex((t) => t.description === desc);
    const row = (d, desc) => s.getTransactions()[d].find((t) => t.description === desc);
    [["expected", false], ["pending", false], ["cleared", true]].forEach(([status, settled]) => {
      s.setTransactionBankStatus("2026-10-05", at("2026-10-05", "Plain"), status);
      assert.strictEqual(row("2026-10-05", "Plain").settled, settled, `${status} → settled ${settled}`);
    });
    s.setTransactionBankStatus("2026-10-05", at("2026-10-05", "Pay"), "pending");
    assert.strictEqual(row("2026-10-05", "Pay").settled, undefined, "income has no settled state");
    s.setTransactionBankStatus("2026-10-05", at("2026-10-05", "Bucket"), "expected");
    assert.strictEqual(row("2026-10-05", "Bucket").settled, true, "an allocation is always settled");
    delete s.getTransactions()["2026-10-05"];

    // Reconcile. Statement covers 9/26–9/27; the latest Ending Balance is 9/25.
    const add = (d, t) => s.addTransaction(d, t);
    add("2026-09-20", { amount: 11, type: "expense", description: "Before anchor", settled: true });
    add("2026-09-25", { amount: 500, type: "balance", description: "Ending Balance" });
    add("2026-09-26", { amount: 5, type: "expense", description: "Coffee", settled: true });
    add("2026-09-26", { amount: 8, type: "income", description: "Refund" });
    add("2026-09-26", { amount: 40, type: "expense", description: "Groceries", settled: false });
    add("2026-09-27", { amount: 20, type: "expense", description: "Gas", settled: true });
    add("2026-09-28", { amount: 12, type: "expense", description: "Lunch", settled: true });
    s.addRecurringTransaction({ startDate: "2026-08-26", amount: 60, type: "expense",
      description: "Internet", recurrence: "monthly", settled: false });
    rm.applyRecurringTransactions(2026, 8);
    let changes = 0;
    const br = new BankReconcileUI(s, rm, () => { changes++; }, () => {});
    br._renderReport = () => {};
    const bank = (date, signed, description, pending) =>
      ({ date, postedDate: date, signed, description, pending, matched: false });
    const rows = [
      bank("2026-09-26", -3.33, "UNRELATED MERCHANT", false),
      bank("2026-09-27", -40, "GROCERIES", false),
      bank("2026-09-27", -20, "GAS", true),
      bank("2026-09-27", -60, "INTERNET", false),
    ];
    br._run(rows);

    // Nothing on the statement: Not in bank, and an expense carries forward.
    assert.strictEqual(row("2026-09-26", "Coffee").bankStatus, "expected");
    assert.strictEqual(row("2026-09-26", "Coffee").settled, false);
    assert.strictEqual(row("2026-09-26", "Refund").bankStatus, "expected");
    assert.strictEqual(row("2026-09-26", "Refund").settled, undefined);
    // A hold: Pending, carried forward.
    assert.strictEqual(row("2026-09-27", "Gas").bankStatus, "pending");
    assert.strictEqual(row("2026-09-27", "Gas").settled, false);
    assert.deepStrictEqual(
      cs.getCarriedUnsettledList("2026-09-28").map((u) => u.transaction.description).sort(),
      ["Coffee", "Gas", "Groceries", "Internet"]
    );
    // Outside the open window, or past the statement's end: untouched.
    assert.strictEqual(row("2026-09-20", "Before anchor").bankStatus, undefined);
    assert.strictEqual(row("2026-09-28", "Lunch").bankStatus, undefined);
    assert.strictEqual(row("2026-09-28", "Lunch").settled, true);
    // The report was re-run on the stamped entries, so it names them as they
    // now are, and a further run writes nothing.
    assert.ok(br.result.appOnlyExpected.some((a) => a.description === "Coffee"));
    assert.ok(br.result.appPendingAtBank.some((a) => a.description === "Gas"));
    const before = changes;
    br._run(rows);
    assert.strictEqual(changes, before, "a re-run is a no-op");

    // Posted, but the entry is unsettled: not cleared in place. "Mark settled"
    // moves it to the day it cleared, as Cleared.
    assert.strictEqual(row("2026-09-26", "Groceries").settled, false);
    assert.notStrictEqual(row("2026-09-26", "Groceries").bankStatus, "cleared");
    const pair = br.result.clearedUnsettled.find((p) => p.app.description === "Groceries");
    assert.ok(pair, "offered under Cleared at bank — still unsettled");
    br._settle(pair);
    assert.strictEqual(row("2026-09-26", "Groceries"), undefined);
    const moved = row("2026-09-27", "Groceries");
    assert.strictEqual(moved.settled, true);
    assert.strictEqual(s.getBankStatus(moved), "cleared");
    // A recurring occurrence moves as a copy with movedFrom, which would
    // otherwise read "Not in bank" on the very day it cleared.
    br._settle(br.result.clearedUnsettled.find((p) => p.app.description === "Internet"));
    const movedOcc = row("2026-09-27", "Internet");
    assert.ok(movedOcc && movedOcc.movedFrom === "2026-09-26");
    assert.strictEqual(movedOcc.settled, true);
    assert.strictEqual(s.getBankStatus(movedOcc), "cleared");
    s.cancelPendingSave();
    console.log("✅ Pending and Not in bank carry forward; Cleared settles on the day it cleared");
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 126: The Recurrence Window Is Judged On The Landing Date Everywhere");
{
  // SWEEP. An occurrence is inside [startDate, endDate] iff its SCHEDULED date
  // is on/after startDate and its LANDING date is on/before endDate — the rule
  // every endDate writer (debt payoff sync, "delete all future", the split)
  // writes by, and the one _outsideRecurrenceWindow judges by. The expansion's
  // loops and month gates stepped through SCHEDULED dates, so an occurrence
  // adjusted BACKWARD onto/before endDate (due Sun Nov 1, "previous business
  // day" → Fri Oct 30, endDate Oct 30) was never generated: a debt's final
  // payment vanished from the calendar while the projection paid it, and the
  // debt stayed owing forever. The gates now allow END_GATE_SLACK_DAYS and the
  // landing check decides. Extend the shapes when a new recurrence shape or
  // business-day rule is added.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2025, 11, 1, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  try {
    const outsideWindow = DebtSnowballUI.prototype._outsideRecurrenceWindow;
    const shapes = [];
    for (const startDate of ["2026-01-31", "2026-01-15", "2026-02-01", "2026-08-01"]) {
      for (const businessDayAdjustment of ["none", "previous", "next", "nearest"]) {
        const b = { startDate, businessDayAdjustment };
        shapes.push({ ...b, recurrence: "monthly", lastDayOfMonth: false });
        shapes.push({ ...b, recurrence: "monthly", lastDayOfMonth: true });
        shapes.push({ ...b, recurrence: "weekly" });
        shapes.push({ ...b, recurrence: "bi-weekly" });
        shapes.push({ ...b, recurrence: "quarterly" });
        shapes.push({ ...b, recurrence: "semi-monthly", semiMonthlyDays: [1, 15] });
        shapes.push({ ...b, recurrence: "semi-monthly", semiMonthlyDays: [15, 31], semiMonthlyLastDay: true });
        shapes.push({ ...b, recurrence: "custom", customInterval: { value: 2, unit: "months" } });
        shapes.push({ ...b, recurrence: "custom", customInterval: { value: 10, unit: "days" } });
        shapes.push({ ...b, recurrence: "monthly", daySpecific: true, daySpecificData: "1-1" });
        // First Saturday: on the 1st, "previous" lands it in the month BEFORE,
        // which only the nth-weekday month gate can let through.
        shapes.push({ ...b, recurrence: "monthly", daySpecific: true, daySpecificData: "1-6" });
        shapes.push({ ...b, recurrence: "daily" });
      }
    }
    const stores = [];
    // Expands the month before the series starts .. `through` (month index
    // from Jan 2026), in order, as paging forward would.
    const expand = (rm, through) => {
      rm.invalidateCache();
      const start = rm.store.getRecurringTransactions()[0].startDate;
      const from = (Number(start.slice(0, 4)) - 2026) * 12 + Number(start.slice(5, 7)) - 2;
      for (let k = from; k <= through; k++) {
        rm.applyRecurringTransactions(2026 + Math.floor(k / 12), ((k % 12) + 12) % 12);
      }
    };
    const make = (extra, through = 13) => {
      localStorage.clear();
      const s = new TransactionStore();
      stores.push(s);
      s.resetData();
      const rm = new RecurringTransactionManager(s);
      s.addRecurringTransaction({ id: "S", amount: 1, type: "expense", description: "x", ...extra });
      expand(rm, through);
      return { s, rm };
    };
    const occurrences = (s, before) => {
      const tx = s.getTransactions();
      const out = [];
      Object.keys(tx).sort().forEach((d) => {
        if (before && d >= before) return;
        tx[d].forEach((t) => {
          if (t.recurringId === "S" && !s.isTransactionSkipped(d, "S")) out.push(d);
        });
      });
      return out;
    };
    let cases = 0;
    const failures = [];
    for (const shape of shapes) {
      const base = occurrences(make(shape).s);
      const upTo = Math.min(8, base.filter((d) => d < "2027-01-01").length - 1);
      for (let k = 1; k <= upTo; k++) {
        cases++;
        const label = `${JSON.stringify(shape)} k=${k} (${base[k]})`;
        // A leak shows first as occurrence k+1, so expanding through the month
        // after it is enough (and keeps the sweep fast).
        const next = base[k + 1] || "2027-01-01";
        const through = Math.min(13,
          (Number(next.slice(0, 4)) - 2026) * 12 + Number(next.slice(5, 7)) - 1 + 1);
        // endDate = landing(k) keeps exactly the occurrences landing on/before
        // it (0..k, plus any that share k's landing day) …
        const ended = make({ ...shape, endDate: base[k] }, through);
        const kept = occurrences(ended.s);
        if (kept.join() !== base.filter((d) => d <= base[k]).join()) {
          failures.push(`${label} endDate=landing kept ${kept.join(",")}`);
        }
        // … and cleanup agrees with the expansion about every row it made.
        const rt = ended.s.getRecurringTransactions()[0];
        const tx = ended.s.getTransactions();
        Object.keys(tx).forEach((d) => tx[d].forEach((t) => {
          if (t.recurringId === "S" && outsideWindow.call(null, rt, t.originalDate || d, d) !== false) {
            failures.push(`${label} cleanup would delete the expansion's ${d}`);
          }
        }));
        // "Delete all future" at k leaves exactly the occurrences landing
        // before k's day (0..k-1, less any that share k's landing day).
        const del = make(shape, through);
        const idx = del.s.getTransactions()[base[k]].findIndex((t) => t.recurringId === "S");
        del.rm.deleteTransaction(base[k], idx, true);
        expand(del.rm, through);
        const left = occurrences(del.s, "2027-02-01");
        if (left.join() !== base.filter((d) => d < base[k]).join()) {
          failures.push(`${label} deleteFuture left ${left.join(",")}`);
        }
      }
    }
    stores.forEach((s) => s.cancelPendingSave());
    assert.ok(cases > 1000, `sweep ran ${cases} cases`);
    assert.strictEqual(failures.length, 0,
      `${failures.length} window disagreements, e.g.\n  ${failures.slice(0, 5).join("\n  ")}`);
    console.log(`✅ Expansion, cleanup and "delete all future" agree on the landing-date window (${cases} cases)`);
  } finally {
    global.Date = RealDate;
  }
}

console.log("TEST 127: A Debt's Final Payment Neither Flickers Nor Outlives Its Payoff");
{
  // Three endDate writers disagreed with the landing-date rule TEST 126 pins:
  //  (a) getLatestPaidMinimumOccurrence returned the SCHEDULED date, so the
  //      forward-adjusted payment that cleared a debt (due Sat Sep 5, landed
  //      Tue Sep 8) fell outside its own window; cleanup deleted it, the debt
  //      read unpaid, the next render paid it again — flipping every render.
  //  (b) the expansion gates dropped a final payment adjusted BACKWARD across
  //      the month (due Sun Nov 1 → Fri Oct 30) although endDate was Oct 30.
  //  (c) with no minimum landing in the payoff month, endDate became NEXT
  //      month's occurrence, which the prune deleted and the expansion re-made
  //      at full price: a phantom minimum after the payoff.
  const assert = require("assert");
  const RealDate = Date;
  let FIXED = null;
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  const stores = [];
  const setup = (y, m0, d) => {
    FIXED = new RealDate(y, m0, d, 12, 0, 0);
    localStorage.clear();
    const s = new TransactionStore();
    stores.push(s);
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, cs);
    return { s, rm, cs, ui };
  };
  const addDebt = (ctx, fields) => {
    const id = ctx.s.addDebt({ recurrence: "monthly", interestRate: 0, dueLastDay: false, ...fields });
    ctx.ui.ensureMinimumPaymentRecurring(ctx.s.getDebts().find((d) => d.id === id));
    return id;
  };
  // The calendar render: expansion, snowball horizon, balances.
  const render = (ctx, y, m0) => {
    ctx.rm.applyRecurringTransactions(y, m0);
    ctx.ui.ensureSnowballPaymentsForHorizon(y, m0);
    ctx.cs.updateMonthlyBalances(new Date(y, m0, 1));
  };
  const balances = (ctx, from, to) => {
    ctx.cs.invalidateCache();
    const [y, m] = from.split("-").map(Number);
    const seed = ctx.cs.calculateMonthlySummary(y, m - 1).startingBalance;
    const out = {};
    ctx.cs.walkDays(`${from.slice(0, 7)}-01`, to, {
      seedBalance: seed,
      ensureRecurringExpansion: true,
      onDay: (day) => { if (day.dateString >= from) out[day.dateString] = day.balance; },
    });
    return out;
  };
  const paid = (ctx, debtId, after) => {
    const tx = ctx.s.getTransactions();
    const out = [];
    Object.keys(tx).sort().forEach((d) => tx[d].forEach((t) => {
      if (t.debtId !== debtId || !(Number(t.amount) > 0) || t.hidden === true) return;
      if (t.recurringId && ctx.s.isTransactionSkipped(d, t.recurringId)) return;
      if (after && d <= after) return;
      out.push({ d, t });
    }));
    return out;
  };
  global.Date = FrozenDate;
  try {
    {
      // (a) Paid by a forward-adjusted payment: identical on every render.
      const ctx = setup(2026, 8, 29);
      ctx.s.addTransaction("2026-09-01", { amount: 3000, type: "balance", description: "Ending Balance" });
      ctx.s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      const D = addDebt(ctx, { name: "Card", balance: 700, minPayment: 200, dueDay: 5,
        dueStartDate: "2026-06-05", businessDayAdjustment: "next" });
      const seen = [];
      for (let r = 0; r < 4; r++) {
        render(ctx, 2026, 8);
        ctx.cs.invalidateCache();
        const rows = paid(ctx, D).map(({ d }) => d);
        seen.push({
          endDate: ctx.s.getRecurringTransactions().find((rt) => rt.debtId === D).endDate,
          today: ctx.cs.getRunningBalanceForDate("2026-09-29"),
          remaining: ctx.ui.getDebtSummaries(new Date(2026, 8, 30))[0].remaining,
          rows: rows.join(","),
        });
      }
      seen.forEach((r, i) => assert.deepStrictEqual(r, seen[0], `(a) render ${i + 1} matches render 1`));
      assert.strictEqual(seen[0].endDate, "2026-09-08", "(a) endDate is the clearing payment's landing date");
      assert.ok(seen[0].rows.includes("2026-09-08"), "(a) the clearing payment stays on the calendar");
      assert.ok(!seen[0].rows.includes("2026-10-05"), "(a) no payment after the debt is paid");
      assert.strictEqual(seen[0].remaining, 0);
      assert.strictEqual(seen[0].today, 2800);
    }
    {
      // (b) The final payment adjusted backward across the month end.
      const ctx = setup(2026, 8, 29);
      ctx.s.addTransaction("2026-09-29", { amount: 3000, type: "balance", description: "Ending Balance" });
      ctx.s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      const D = addDebt(ctx, { name: "Loan", balance: 300, minPayment: 150, dueDay: 1,
        dueStartDate: "2026-10-01", businessDayAdjustment: "previous" });
      for (let r = 0; r < 3; r++) render(ctx, 2026, 8);
      assert.strictEqual(ctx.s.getRecurringTransactions().find((rt) => rt.debtId === D).endDate, "2026-10-30");
      const final = paid(ctx, D).find(({ d }) => d === "2026-10-30");
      assert.ok(final, "(b) the Oct 30 final payment is on the calendar");
      assert.strictEqual(final.t.originalDate, "2026-11-01");
      assert.strictEqual(final.t.amount, 150);
      assert.strictEqual(
        ctx.ui.getHistoricalDebtSnapshot(new Date(2026, 10, 1)).remainingByDebtId[D], 0,
        "(b) the snapshot sees the debt paid, as the projection does"
      );
      const w = balances(ctx, "2026-10-29", "2026-10-31");
      assert.strictEqual(w["2026-10-29"] - w["2026-10-30"], 150, "(b) the calendar pays it on Oct 30");
    }
    // (c) Cleared in a month where no minimum lands: endDate = that month's end.
    const phantom = (label, today, debtFields, infusion, payoffDay, endDate) => {
      const ctx = setup(...today);
      const todayStr = Utils.formatDateString(new Date(...today));
      ctx.s.addTransaction(todayStr, { amount: 2000, type: "balance", description: "Ending Balance" });
      ctx.s.setDebtSnowballSettings({ dailyFloor: 1e9, extraPaymentStartMonth: "", autoGenerate: false });
      const D = addDebt(ctx, { name: "Card", ...debtFields });
      addDebt(ctx, { name: "Other", balance: 9000, minPayment: 50, dueDay: 10, dueStartDate: "2026-09-10" });
      ctx.s.addCashInfusion({ name: "Windfall", amount: infusion.amount, date: infusion.date, targetDebtId: D });
      for (let r = 0; r < 3; r++) render(ctx, today[0], today[1]);
      const p = ctx.ui.calculateSnowballProjection(today[0], today[1], false).payoffByDebtId[D];
      assert.strictEqual(Utils.formatDateString(new Date(p.year, p.month, p.day)), payoffDay, `${label} payoff day`);
      assert.strictEqual(ctx.s.getRecurringTransactions().find((rt) => rt.debtId === D).endDate, endDate,
        `${label} endDate is the payoff month's last day`);
      const after = paid(ctx, D, payoffDay);
      assert.deepStrictEqual(after.map(({ d }) => d), [], `${label} no minimum after the payoff`);
    };
    phantom("(c1) first due next month:", [2026, 8, 20],
      { balance: 400, minPayment: 60, dueDay: 5, dueStartDate: "2026-10-05" },
      { amount: 400, date: "2026-09-25" }, "2026-09-25", "2026-09-30");
    phantom("(c2) payoff month's due date pushed into the next month:", [2026, 11, 20],
      { balance: 400, minPayment: 60, dueDay: 30, dueLastDay: true, dueStartDate: "2026-09-30",
        businessDayAdjustment: "next" },
      { amount: 1000, date: "2027-01-05" }, "2027-01-05", "2027-01-31");
    {
      // (c3) A lump sum clears a debt whose first due date is next month.
      const ctx = setup(2026, 8, 20);
      ctx.s.addTransaction("2026-09-20", { amount: 5000, type: "balance", description: "Ending Balance" });
      ctx.s.addRecurringTransaction({ startDate: "2026-10-01", amount: 2000, type: "income",
        description: "Pay", recurrence: "monthly", lastDayOfMonth: false });
      ctx.s.setDebtSnowballSettings({ dailyFloor: 500, extraPaymentStartMonth: "", autoGenerate: true });
      const D = addDebt(ctx, { name: "Card", balance: 400, minPayment: 60, dueDay: 5, dueStartDate: "2026-10-05" });
      for (let r = 0; r < 3; r++) render(ctx, 2026, 8);
      assert.strictEqual(ctx.s.getRecurringTransactions().find((rt) => rt.debtId === D).endDate, "2026-09-30");
      assert.deepStrictEqual(paid(ctx, D).map(({ d, t }) => `${d} ${t.amount} ${t.debtRole}`),
        ["2026-09-21 400 snowball"], "(c3) only the payoff, no minimum after it");
      const w = balances(ctx, "2026-10-04", "2026-10-06");
      assert.strictEqual(w["2026-10-05"], w["2026-10-04"], "(c3) nothing leaves checking on Oct 5");
    }
    stores.forEach((s) => s.cancelPendingSave());
    console.log("✅ A debt's final payment stays put on every render and nothing follows it");
  } finally {
    global.Date = RealDate;
    stores.forEach((s) => s.cancelPendingSave());
  }
}

// TransactionUI lives in companion files that only TEST 36 loads into this
// context; the P2 tests below drive its real saveEdit. Load it here if a
// reordering ever moves them ahead of TEST 36.
if (typeof TransactionUI === "undefined") {
  [
    "transaction-ui.js",
    "transaction-ui-forms.js",
    "transaction-ui-daydetail.js",
    "transaction-ui-edit.js",
    "transaction-ui-add.js",
  ].forEach((f) => vm.runInThisContext(fs.readFileSync(path.join(jsDir, f), "utf8")));
}
// A headless TransactionUI whose saveEdit reads its form from __domFields
// (the id convention is `edit-<field>-${date}-${index}`).
const P2_editUI = (s, rm, cs) => {
  const ui = Object.create(TransactionUI.prototype);
  ui.store = s;
  ui.recurringManager = rm;
  ui.calculationService = cs;
  ui.onUpdate = () => {};
  ui.cloudSync = null;
  ui.showTransactionDetails = () => {};
  return ui;
};
const P2_saveEdit = (ui, date, idx, fields) => {
  const prev = global.__domFields;
  global.__domFields = {
    [`edit-amount-${date}-${idx}`]: String(fields.amount),
    [`edit-type-${date}-${idx}`]: fields.type || "expense",
    [`edit-description-${date}-${idx}`]: fields.description,
    [`edit-date-${date}-${idx}`]: fields.date || date,
    [`edit-recurrence-${date}-${idx}`]: fields.scope || "this",
  };
  try {
    ui.saveEdit(date, idx, ui.store.getTransactions()[date][idx].id);
  } finally {
    global.__domFields = prev;
  }
};

// TEST 128: a "this and future" split carries every later occurrence's state.
//
// The split ends the old series the day before its cutoff and starts a new one
// under a new id, so everything the OLD id had recorded about the occurrences
// from the cutoff on stopped describing anything. A hand-edited later
// occurrence (a modified instance) stayed on the old id while the new series
// expanded the same occurrence again: two rows, counted twice. Later skips
// were deleted instead of carried, so a skipped occurrence came back; a move
// record was left under the old id, so the moved occurrence was paid on its
// original date AND on the date it moved to. The split now migrates all four
// kinds of state (persisted rows, skips as events, move records, moved
// copies), and each migrated row adopts the new values field by field: a
// field still equal to the old definition's takes the split's value, a hand
// edit is kept, and a posted (cleared) row keeps everything.
console.log("TEST 128: A This-And-Future Split Carries Every Later Occurrence's State");
{
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  try {
    const make = () => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      return { s, rm, cs };
    };
    // Months 0..N from July 2026.
    const monthOf = (k) => new Date(2026, 6 + k, 1, 12);
    const occ = (k) => Utils.formatDateString(new Date(2026, 6 + k, 15, 12));
    const expandAll = (rm, n) => {
      rm.invalidateCache();
      for (let k = 0; k <= n; k++) {
        const d = monthOf(k);
        rm.applyRecurringTransactions(d.getFullYear(), d.getMonth());
      }
    };
    // Every row standing in for an occurrence of either series in month k:
    // expansions and persisted rows not skipped on their date, plus moved
    // copies.
    const rowsIn = (s, rm, k, ids) => {
      const d = monthOf(k);
      const prefix = Utils.formatDateString(d).slice(0, 7);
      const out = [];
      Object.keys(s.getTransactions()).sort().forEach((date) => {
        if (!date.startsWith(prefix)) return;
        s.getTransactions()[date].forEach((t) => {
          if (ids.includes(t.recurringId) && !rm.isTransactionSkipped(date, t.recurringId)) {
            out.push({ date, t });
          } else if (ids.includes(t.originalRecurringId)) {
            out.push({ date, t });
          }
        });
      });
      return out;
    };
    const idxOf = (s, date, id) => s.getTransactions()[date].findIndex((t) => t.recurringId === id);

    // --- The scenario ---
    const { s, rm, cs } = make();
    s.addTransaction("2026-06-30", { amount: 5000, type: "balance", description: "Ending Balance" });
    s.addRecurringTransaction({ id: "gym", startDate: "2026-07-15", amount: 100, type: "expense",
      description: "Gym", recurrence: "monthly", settled: true });
    expandAll(rm, 11);
    // December was $120 this once.
    rm.editTransaction(occ(5), idxOf(s, occ(5), "gym"), { amount: 120, type: "expense", description: "Gym" }, "this");
    // January is a hold at the bank.
    s.setTransactionBankStatus(occ(6), idxOf(s, occ(6), "gym"), "pending");
    // February is skipped.
    rm.toggleSkipTransaction(occ(7), "gym");
    // March moved to the 20th — the same store calls saveEdit makes.
    rm.toggleSkipTransaction(occ(8), "gym");
    s.moveTransaction("gym", occ(8), "2027-03-20");
    s.addTransaction("2027-03-20", { amount: 100, type: "expense", description: "Gym",
      movedFrom: occ(8), originalRecurringId: "gym", settled: true });
    // April already shows as posted: a fact about what the bank did, which a
    // later price change must not rewrite.
    s.setTransactionBankStatus(occ(9), idxOf(s, occ(9), "gym"), "cleared");

    // The price goes up from November on.
    rm.editTransaction(occ(4), idxOf(s, occ(4), "gym"), { amount: 150, type: "expense", description: "Gym" }, "future");
    const newDef = s.getRecurringTransactions().find((rt) => rt.id !== "gym");
    assert.ok(newDef, "the split created a new series");
    const newId = newDef.id;
    expandAll(rm, 11);

    const ids = ["gym", newId];
    const expected = [100, 100, 100, 100, 150, 120, 150, null, 150, 100, 150, 150];
    expected.forEach((amount, k) => {
      const rows = rowsIn(s, rm, k, ids);
      if (amount === null) {
        assert.strictEqual(rows.length, 0,
          `month ${k} was skipped and must stay skipped, got ${JSON.stringify(rows)}`);
        return;
      }
      assert.strictEqual(rows.length, 1,
        `month ${k} must hold exactly one occurrence, got ${JSON.stringify(rows.map((r) => [r.date, r.t.amount, r.t.recurringId || r.t.originalRecurringId]))}`);
      assert.strictEqual(rows[0].t.amount, amount, `month ${k} amount`);
      assert.strictEqual(rows[0].t.recurringId || rows[0].t.originalRecurringId,
        k >= 4 ? newId : "gym", `month ${k} belongs to the ${k >= 4 ? "new" : "old"} series`);
    });
    const jan = rowsIn(s, rm, 6, ids)[0].t;
    assert.strictEqual(jan.bankStatus, "pending", "January's hold survives the split");
    assert.strictEqual(jan.settled, false, "and still carries forward");
    const mar = rowsIn(s, rm, 8, ids)[0];
    assert.strictEqual(mar.date, "2027-03-20", "March is paid on the 20th only");
    assert.strictEqual(mar.t.originalRecurringId, newId, "the moved copy follows its occurrence");
    assert.strictEqual(rowsIn(s, rm, 9, ids)[0].t.bankStatus, "cleared", "April stays posted");

    // The move record and the skip follow the occurrence, as timestamped
    // events the cloud merge can apply.
    const moved = s.movedTransactions;
    assert.strictEqual(moved[`gym-${occ(8)}`], undefined, "the old move key is gone");
    assert.ok(moved[`${newId}-${occ(8)}`] && moved[`${newId}-${occ(8)}`].toDate === "2027-03-20",
      "the move record is re-keyed to the new series");
    const skipEvents = s._deletedItems.skips || [];
    assert.ok(skipEvents.some((e) => e.date === occ(7) && e.recurringId === newId && e.skipped === true),
      "February's skip is recorded for the new series");
    assert.ok(skipEvents.some((e) => e.date === occ(7) && e.recurringId === "gym" && e.skipped === false),
      "and released on the old one");

    // What the calendar sums, and the same after a round trip through a
    // backup (every piece of state has to be persisted, not just in memory).
    const totals = (st, m) => {
      const c = new CalculationService(st, m);
      expandAll(m, 11);
      c.updateMonthlyBalances(monthOf(11));
      return expected.map((_, k) => c.calculateMonthlySummary(monthOf(k).getFullYear(), monthOf(k).getMonth()).expense);
    };
    const want = expected.map((a) => a || 0);
    assert.deepStrictEqual(totals(s, rm), want, "month totals after the split");
    const backup = JSON.parse(JSON.stringify(s.exportData()));
    const { s: s2, rm: rm2 } = make();
    s2.importData(backup);
    assert.deepStrictEqual(totals(s2, rm2), want, "month totals after a backup round trip");

    // Mini-sweep: split at every occurrence k with a hand edit at k+1 and a
    // skip at k+2. One row per occurrence, the edit kept, the skip kept.
    for (let k = 1; k <= 6; k++) {
      const { s: sk, rm: rk } = make();
      sk.addRecurringTransaction({ id: "sub", startDate: "2026-07-15", amount: 100, type: "expense",
        description: "Sub", recurrence: "monthly", settled: true });
      expandAll(rk, k + 4);
      rk.editTransaction(occ(k + 1), idxOf(sk, occ(k + 1), "sub"),
        { amount: 123, type: "expense", description: "Sub" }, "this");
      rk.toggleSkipTransaction(occ(k + 2), "sub");
      rk.editTransaction(occ(k), idxOf(sk, occ(k), "sub"),
        { amount: 110, type: "expense", description: "Sub+" }, "future");
      const nid = sk.getRecurringTransactions().find((rt) => rt.id !== "sub").id;
      expandAll(rk, k + 4);
      for (let j = 0; j <= k + 4; j++) {
        const rows = rowsIn(sk, rk, j, ["sub", nid]);
        const label = `split at ${k}, month ${j}`;
        if (j === k + 2) {
          assert.strictEqual(rows.length, 0, `${label}: the skip must be carried`);
          continue;
        }
        assert.strictEqual(rows.length, 1, `${label}: one row per occurrence, got ${rows.length}`);
        const want = j < k ? [100, "Sub"] : j === k + 1 ? [123, "Sub+"] : [110, "Sub+"];
        assert.deepStrictEqual([rows[0].t.amount, rows[0].t.description], want, label);
      }
    }
    console.log("✅ Hand edits, holds, skips and moves after a split all follow it to the new series");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 129: "delete all future" takes moved occurrences with it.
//
// A moved occurrence is a one-time copy carrying `originalRecurringId`, not
// `recurringId`, so deleting all future occurrences of its series left it
// standing: the membership the user just cancelled still charged on the date
// that occurrence had been moved to. It is now deleted through the store
// (tombstoned for sync, refunding any bucket it drew from), and its move
// record goes with it.
console.log("TEST 129: Delete All Future Takes Moved Occurrences With It");
{
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  let s = null;
  try {
    localStorage.clear();
    s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    s.addTransaction("2026-08-01", { amount: 1000, type: "balance", description: "Ending Balance" });
    s.addRecurringTransaction({ id: "gym", startDate: "2026-08-25", amount: 40, type: "expense",
      description: "Gym", recurrence: "monthly", settled: true });
    const expand = () => { rm.invalidateCache(); for (const m of [7, 8, 9, 10, 11]) rm.applyRecurringTransactions(2026, m); };
    expand();
    // November's payment moved to the 27th through the real edit form.
    const ui = P2_editUI(s, rm, cs);
    let D = "2026-11-25";
    P2_saveEdit(ui, D, s.getTransactions()[D].findIndex((t) => t.recurringId === "gym"),
      { amount: 40, description: "Gym", date: "2026-11-27" });
    const copy = s.getTransactions()["2026-11-27"].find((t) => t.originalRecurringId === "gym");
    assert.ok(copy && copy.id, "setup: the moved copy exists");
    assert.ok(s.getMoveForRecurring("gym", D), "setup: the move is recorded");

    // Cancel the membership from October on.
    D = "2026-10-25";
    rm.deleteTransaction(D, s.getTransactions()[D].findIndex((t) => t.recurringId === "gym"), true);
    expand();
    cs.invalidateCache();
    cs.updateMonthlyBalances(new Date(2026, 11, 1, 12));
    assert.strictEqual(cs.calculateMonthlySummary(2026, 10).expense, 0, "nothing charges in November");
    assert.strictEqual(cs.calculateMonthlySummary(2026, 9).expense, 0, "nothing charges in October");
    assert.strictEqual(s.findTransactionById(copy.id), null, "the moved copy is gone");
    assert.ok(s._deletedItems.transactions.some((e) => e && e.id === copy.id),
      "and tombstoned, so a sync can't bring it back");
    assert.strictEqual(s.getMoveForRecurring("gym", "2026-11-25"), null, "its move record is gone");
    assert.ok(!s.isTransactionSkipped("2026-11-25", "gym"), "and so is its skip");
    assert.ok((s._deletedItems.skips || []).some(
      (e) => e.date === "2026-11-25" && e.recurringId === "gym" && e.skipped === false),
      "the skip is released as an event the merge can apply");
    assert.strictEqual(cs.calculateMonthlySummary(2026, 8).expense, 40, "September is untouched");
    console.log("✅ Ending a series removes its moved occurrences and their move records");
  } finally {
    global.Date = RealDate;
    if (s) s.cancelPendingSave();
  }
}

// TEST 130: series-scope edits keep a bucket's definition and reach the
// clicked row.
//
// (a) "Edit all occurrences" rewrote the definition and every UNMODIFIED
//     instance, which skipped the row the user was actually editing whenever
//     it was a modified instance — and any bank-status stamp or settle makes
//     it one. The user typed 65 and the row they typed it into stayed at 50.
// (b) A drawn recurring-allocation bucket's `amount` is its remainder, and the
//     edit form is pre-filled with it, so a series-scope save that only
//     renamed the bucket wrote the remainder into the definition: every later
//     period shrank to what was left of this one. The definition now keeps its
//     own amount unless the amount field was changed; the clicked bucket keeps
//     its remainder.
console.log("TEST 130: Series-Scope Edits Keep A Bucket's Definition And Reach The Clicked Row");
{
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  try {
    const make = () => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      return { s, rm, cs, ui: P2_editUI(s, rm, cs) };
    };

    // (a) "all" on a bank-stamped occurrence.
    {
      const { s, rm, ui } = make();
      s.addTransaction("2026-09-20", { amount: 1000, type: "balance", description: "Ending Balance" });
      const rid = s.addRecurringTransaction({ startDate: "2026-08-25", amount: 50, type: "expense",
        description: "Phone", recurrence: "monthly", settled: true });
      rm.applyRecurringTransactions(2026, 8);
      rm.applyRecurringTransactions(2026, 9);
      const D = "2026-09-25";
      s.setTransactionBankStatus(D, s.getTransactions()[D].findIndex((t) => t.recurringId === rid), "cleared");
      const idx = s.getTransactions()[D].findIndex((t) => t.recurringId === rid);
      assert.strictEqual(s.getTransactions()[D][idx].modifiedInstance, true, "setup: the stamp made it a modified instance");
      P2_saveEdit(ui, D, idx, { amount: 65, description: "Phone", scope: "all" });
      rm.invalidateCache();
      rm.applyRecurringTransactions(2026, 8);
      rm.applyRecurringTransactions(2026, 9);
      assert.strictEqual(s.getRecurringTransactions()[0].amount, 65, "(a) the definition takes 65");
      const edited = s.getTransactions()[D].find((t) => t.recurringId === rid);
      assert.strictEqual(edited.amount, 65, "(a) the row the user edited takes 65");
      assert.strictEqual(edited.bankStatus, "cleared", "(a) and keeps its bank status");
      assert.strictEqual(s.getTransactions()["2026-10-25"].find((t) => t.recurringId === rid).amount, 65,
        "(a) later occurrences take 65");
    }

    // (b) A rename-only save on a drawn bucket, in both series scopes.
    for (const scope of ["all", "future"]) {
      const { s, rm, ui } = make();
      s.addTransaction("2026-08-31", { amount: 2000, type: "balance", description: "Ending Balance" });
      const rid = s.addRecurringTransaction({ startDate: "2026-09-01", amount: 400, type: "expense",
        description: "Groceries", recurrence: "monthly", allocated: true, settled: true });
      rm.applyRecurringTransactions(2026, 8);
      const bucket = s.getAllocations("2026-09-29").find((a) => a.recurringId === rid);
      s.addTransaction("2026-09-20", { amount: 150, type: "expense", description: "Publix",
        settled: true, allocationDraws: [{ allocationId: bucket.id, amount: null }] });
      const D = "2026-09-01";
      const idx = s.getTransactions()[D].findIndex((t) => t.recurringId === rid);
      const row = s.getTransactions()[D][idx];
      assert.strictEqual(row.amount, 250, "setup: the bucket holds its remainder");
      const bucketRowId = row.id;
      // The edit form is pre-filled with the row's amount (the remainder).
      P2_saveEdit(ui, D, idx, { amount: row.amount, description: "Food", scope });
      rm.invalidateCache();
      rm.applyRecurringTransactions(2026, 8);
      rm.applyRecurringTransactions(2026, 9);
      const live = s.getRecurringTransactions().find((rt) => rt.description === "Food");
      assert.ok(live, `(b ${scope}) the renamed definition exists`);
      assert.strictEqual(live.amount, 400, `(b ${scope}) the definition keeps its period amount`);
      const oct = s.getTransactions()["2026-10-01"].filter((t) => t.allocated === true);
      assert.deepStrictEqual(oct.map((t) => [t.description, t.amount]), [["Food", 400]],
        `(b ${scope}) October's bucket is a full period`);
      const sep = s.getTransactions()[D].find((t) => t.allocated === true);
      assert.deepStrictEqual([sep.id, sep.description, sep.amount], [bucketRowId, "Food", 250],
        `(b ${scope}) the clicked bucket keeps its id and remainder`);

      // A typed change is still a change: it becomes the period amount.
      const idx2 = s.getTransactions()[D].findIndex((t) => t.allocated === true);
      P2_saveEdit(ui, D, idx2, { amount: 300, description: "Food", scope: "all" });
      assert.strictEqual(s.getRecurringTransactions().find((rt) => rt.description === "Food").amount, 300,
        `(b ${scope}) a typed amount still sets the series amount`);
    }
    console.log("✅ Series edits reach the clicked row and never shrink a bucket's periods to one remainder");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 131: a date edit keeps the bank status.
//
// Re-dating an entry from the day detail (and reconcile's fix-date "Move")
// rebuilds it field by field as a fresh copy, and the copy was built without
// its `bankStatus`, so it fell back to getBankStatus's defaults: a Cleared
// recurring bill came back "Not in bank" (a moved copy is scheduled), a
// Not-in-bank purchase came back Pending, and the day detail's posted and
// available figures moved although nothing about the money had changed. Every
// copy-and-re-add path now calls store.carryBankStatus, which also keeps
// `settled` paired with the status the way setTransactionBankStatus does. All
// three saveEdit branches are driven through the real form (recurring
// occurrence, a re-move of a moved copy, a one-time row), then the reconcile
// fix-date path.
console.log("TEST 131: A Date Edit Keeps The Bank Status");
{
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  let s = null;
  try {
    localStorage.clear();
    s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = P2_editUI(s, rm, cs);
    s.addTransaction("2026-09-20", { amount: 1000, type: "balance", description: "Ending Balance" });
    s.addRecurringTransaction({ id: "net", startDate: "2026-08-24", amount: 80, type: "expense",
      description: "Internet", recurrence: "monthly", settled: true });
    s.addRecurringTransaction({ id: "phone", startDate: "2026-08-25", amount: 50, type: "expense",
      description: "Phone", recurrence: "monthly", settled: true });
    s.addTransaction("2026-09-25", { amount: 40, type: "expense", description: "Store", settled: true });
    s.addRecurringTransaction({ id: "water", startDate: "2026-08-27", amount: 30, type: "expense",
      description: "Water", recurrence: "monthly", settled: true });
    s.addTransaction("2026-09-26", { amount: 25, type: "expense", description: "Gift", settled: true });
    const expand = () => { rm.invalidateCache(); rm.applyRecurringTransactions(2026, 8); };
    expand();
    const at = (d, desc) => (s.getTransactions()[d] || []).findIndex((t) => t.description === desc);
    const row = (d, desc) => s.getTransactions()[d][at(d, desc)];
    // Reconcile-style stamps, one of each status.
    s.setTransactionBankStatus("2026-09-24", at("2026-09-24", "Internet"), "cleared");
    s.setTransactionBankStatus("2026-09-25", at("2026-09-25", "Store"), "expected");
    s.setTransactionBankStatus("2026-09-25", at("2026-09-25", "Phone"), "pending");
    s.setTransactionBankStatus("2026-09-27", at("2026-09-27", "Water"), "cleared");
    s.setTransactionBankStatus("2026-09-26", at("2026-09-26", "Gift"), "expected");
    const view = () => {
      expand();
      cs.invalidateCache();
      const v = cs.getBankView("2026-09-29");
      assert.ok(v, "the bank view answers on 9/29");
      return {
        posted: v.posted, available: v.available, pendingNet: v.pendingNet,
        expectedNet: v.expectedNet,
        notInBank: v.expected.map((e) => e.description).sort(),
      };
    };
    const before = view();
    assert.deepStrictEqual(before.notInBank, ["Gift", "Store"], "setup: Gift and Store are not in the bank");
    assert.strictEqual(before.pendingNet, -50, "setup: Phone is a $50 hold");

    const edit = (d, desc, to) => {
      const idx = at(d, desc);
      assert.ok(idx !== -1, `setup: ${desc} is on ${d}`);
      P2_saveEdit(ui, d, idx, { amount: s.getTransactions()[d][idx].amount, description: desc, date: to });
    };
    // Recurring branch: the cleared Internet bill posted a day earlier.
    edit("2026-09-24", "Internet", "2026-09-23");
    // Recurring branch, then the re-move branch on the moved copy.
    edit("2026-09-25", "Phone", "2026-09-26");
    edit("2026-09-26", "Phone", "2026-09-27");
    // One-time branch: the purchase that is not in the bank.
    edit("2026-09-25", "Store", "2026-09-24");

    const status = (d, desc) => {
      const t = row(d, desc);
      return [s.getBankStatus(t), t.settled];
    };
    assert.deepStrictEqual(status("2026-09-23", "Internet"), ["cleared", true],
      "a cleared recurring bill stays cleared (and settled) after a re-date");
    assert.deepStrictEqual(status("2026-09-27", "Phone"), ["pending", false],
      "a pending hold stays pending (and unsettled) across a move and a re-move");
    assert.deepStrictEqual(status("2026-09-24", "Store"), ["expected", false],
      "a not-in-bank purchase stays not in bank rather than turning into a hold");
    assert.deepStrictEqual(view(), before, "the day detail's bank figures don't move on a re-date");

    // Reconcile's fix-date "Move" (a non-forced relocation). Called without
    // a prior run, so the report's re-run can't re-stamp what the Move
    // dropped (TEST 94 counts those re-stamps). Both rows are ones whose
    // rebuilt copy would read differently by default: a moved recurring
    // occurrence reads "Not in bank", and a one-time row stamped Not in bank
    // is unsettled, so it would read Pending.
    const reconcile = new BankReconcileUI(s, rm, () => {}, () => {});
    const fix = (d, desc, to) => {
      const t = row(d, desc);
      reconcile._fixDate({
        app: { date: d, id: t.id, type: t.type, amount: t.amount, description: desc,
          recurringId: t.recurringId || null },
        bank: { date: to, postedDate: to },
        targetDate: to,
      });
    };
    fix("2026-09-27", "Water", "2026-09-28");
    assert.deepStrictEqual(status("2026-09-28", "Water"), ["cleared", true],
      "fix-date keeps a cleared recurring bill cleared");
    fix("2026-09-26", "Gift", "2026-09-27");
    assert.deepStrictEqual(status("2026-09-27", "Gift"), ["expected", false],
      "fix-date keeps a not-in-bank purchase not in bank");
    assert.deepStrictEqual(view(), before, "and the bank figures still don't move");
    // Editing in place must pair settlement with the bank stamp just as
    // moving the same row to another day does.
    const day = "2026-09-28";
    for (const scope of ["once", "this", "future", "all"]) {
      for (const stamp of ["pending", "expected", "cleared"]) {
        const description = scope + "-" + stamp;
        const entry = { type: "income", amount: 42, description };
        if (scope === "once") {
          s.addTransaction(day, entry);
        } else {
          s.addRecurringTransaction({ ...entry, startDate: "2026-08-28", recurrence: "monthly" });
          expand();
        }
        s.setTransactionBankStatus(day, at(day, description), stamp);
        P2_saveEdit(ui, day, at(day, description), { ...entry, type: "expense", scope });
        expand();
        assert.strictEqual(row(day, description).type, "expense", description);
        assert.deepStrictEqual(status(day, description), [stamp, stamp === "cleared"], description);
        assert.strictEqual(cs.getCarriedUnsettledList("2026-09-29")
          .some(u => u.transaction.description === description), stamp !== "cleared", description);
        P2_saveEdit(ui, day, at(day, description), { ...entry, scope });
        expand();
        assert.strictEqual(row(day, description).type, "income", description);
        assert.deepStrictEqual(status(day, description), [stamp, undefined], description);
      }
    }
    console.log("✅ Re-dating an entry, from the day detail or a reconcile Move, keeps its bank status");
  } finally {
    global.Date = RealDate;
    if (s) s.cancelPendingSave();
  }
}

// TEST 132: a re-dated rolling-allocation period retires with its period.
//
// A rolling recurring allocation's current bucket, moved to another date from
// the day detail, became a one-time copy, and a one-time bucket with no
// close-out rolls forward forever: nothing supersedes it. From the next
// turnover on, two periods were reserved against every balance (three after
// the next re-date, and so on). The copy is now pinned to its period — an
// auto-close-out bucket closing the day before the series' next occurrence —
// and a move past that next occurrence is refused, so at every date the moved
// series reads exactly like one that was never moved.
console.log("TEST 132: A Re-Dated Rolling Allocation Period Retires With Its Period");
{
  const assert = require("assert");
  const RealDate = Date;
  let FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  const freeze = (y, m, d) => { FIXED = new RealDate(y, m, d, 12, 0, 0); };
  global.Date = FrozenDate;
  const stores = [];
  const realNotify = Utils.showNotification;
  const notices = [];
  Utils.showNotification = (msg, kind) => { notices.push([msg, kind]); };
  try {
    const make = (def, anchor) => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      s.addTransaction(anchor.date, { amount: anchor.amount, type: "balance", description: "Ending Balance" });
      s.addRecurringTransaction({ ...def });
      return { s, rm, cs, ui: P2_editUI(s, rm, cs) };
    };
    // The app's render order (app.js updateUI), on the months in play.
    const render = ({ s, rm, cs }) => {
      s.autoSettleExpiredRecurring();
      if (s.closeOutExpiredAllocations()) rm.invalidateCache();
      s.rollForwardAllocations();
      const n = new Date();
      rm.applyRecurringTransactions(n.getFullYear(), n.getMonth());
      rm.applyRecurringTransactions(n.getFullYear(), n.getMonth() + 1);
      if (s.closeOutExpiredAllocations()) rm.invalidateCache();
      cs.invalidateCache();
      cs.updateMonthlyBalances(n);
    };
    const read = (c) => {
      const today = Utils.formatDateString(new Date());
      const b = c.cs.getDayBalanceBreakdown(today);
      return {
        balance: b.balance,
        allocatedRemaining: b.allocatedRemaining,
        running: c.cs.getRunningBalanceForDate(today),
        buckets: c.s.getAllocations().length,
        held: c.s.getAllocations().reduce((sum, a) => Math.round((sum + a.remaining) * 100) / 100, 0),
      };
    };
    const occIdx = (c, d, rid) => (c.s.getTransactions()[d] || []).findIndex((t) => t.recurringId === rid);

    // (a) Weekly, moved forward within its period, and drawn from.
    {
      const def = { id: "groc", startDate: "2026-09-07", amount: 100, type: "expense",
        description: "Groceries", recurrence: "weekly", allocated: true, settled: true };
      const anchor = { date: "2026-09-20", amount: 1000 };
      freeze(2026, 8, 29);
      const control = make(def, anchor);
      const moved = make(def, anchor);
      render(control);
      render(moved);
      P2_saveEdit(moved.ui, "2026-09-28", occIdx(moved, "2026-09-28", "groc"),
        { amount: 100, description: "Groceries", date: "2026-09-29" });
      const copy = moved.s.getTransactions()["2026-09-29"].find((t) => t.allocated === true);
      assert.ok(copy, "(a) setup: the period moved to 9/29");
      assert.deepStrictEqual([copy.autoCloseout, copy.closeoutDate], [true, "2026-10-04"],
        "(a) the moved period closes the day before the next one lands");
      // The same $30 spend, billed against this period's bucket in both.
      [control, moved].forEach((c) => {
        render(c);
        const bucket = c.s.getAllocations("2026-09-29")[0];
        c.s.addTransaction("2026-09-29", { amount: 30, type: "expense", description: "Publix",
          settled: true, allocationDraws: [{ allocationId: bucket.id, amount: null }] });
      });
      for (const [y, m, d] of [[2026, 8, 29], [2026, 9, 4], [2026, 9, 5], [2026, 9, 6], [2026, 9, 13]]) {
        freeze(y, m, d);
        render(control);
        render(moved);
        render(moved);
        assert.deepStrictEqual(read(moved), read(control),
          `(a) on ${Utils.formatDateString(new Date())} the moved series reads like the unmoved one`);
        assert.strictEqual(read(moved).buckets, 1, "(a) exactly one live Groceries bucket");
      }
    }

    // (b) Monthly, moved within its period; checked past the turnover.
    {
      const def = { id: "fun", startDate: "2026-09-01", amount: 100, type: "expense",
        description: "Fun money", recurrence: "monthly", allocated: true, settled: true };
      const anchor = { date: "2026-08-31", amount: 2000 };
      freeze(2026, 8, 29);
      const control = make(def, anchor);
      const moved = make(def, anchor);
      render(control);
      render(moved);
      P2_saveEdit(moved.ui, "2026-09-01", occIdx(moved, "2026-09-01", "fun"),
        { amount: 100, description: "Fun money", date: "2026-09-05" });
      const copy = moved.s.getTransactions()["2026-09-05"].find((t) => t.allocated === true);
      assert.deepStrictEqual([copy.autoCloseout, copy.closeoutDate], [true, "2026-09-30"],
        "(b) the moved month closes on the last day of its month");
      for (const [y, m, d] of [[2026, 8, 29], [2026, 8, 30], [2026, 9, 1], [2026, 9, 15], [2026, 10, 2]]) {
        freeze(y, m, d);
        render(control);
        render(moved);
        assert.deepStrictEqual(read(moved), read(control),
          `(b) on ${Utils.formatDateString(new Date())} the moved series reads like the unmoved one`);
      }
    }

    // (c) A move past the next period is refused, before anything changes —
    //     for the first move and for a re-move of the moved copy.
    {
      const def = { id: "groc", startDate: "2026-09-07", amount: 100, type: "expense",
        description: "Groceries", recurrence: "weekly", allocated: true, settled: true };
      freeze(2026, 8, 29);
      const c = make(def, { date: "2026-09-20", amount: 1000 });
      render(c);
      const snapshot = () => JSON.stringify({
        t: c.s._filterPersistedTransactions(c.s.getTransactions()),
        skipped: c.s.getSkippedTransactions(),
        moved: c.s.movedTransactions,
      });
      let before = snapshot();
      notices.length = 0;
      P2_saveEdit(c.ui, "2026-09-28", occIdx(c, "2026-09-28", "groc"),
        { amount: 100, description: "Groceries", date: "2026-10-05" });
      assert.strictEqual(snapshot(), before, "(c) a move onto the next period's date changes nothing");
      assert.ok(notices.some(([msg, kind]) => kind === "error" && /next period/.test(msg)),
        `(c) and says why: ${JSON.stringify(notices)}`);

      P2_saveEdit(c.ui, "2026-09-28", occIdx(c, "2026-09-28", "groc"),
        { amount: 100, description: "Groceries", date: "2026-10-02" });
      const idx = c.s.getTransactions()["2026-10-02"].findIndex((t) => t.allocated === true);
      assert.ok(idx !== -1, "(c) setup: a move inside the period is allowed");
      before = snapshot();
      notices.length = 0;
      P2_saveEdit(c.ui, "2026-10-02", idx, { amount: 100, description: "Groceries", date: "2026-10-06" });
      assert.strictEqual(snapshot(), before, "(c) a re-move past the next period changes nothing");
      assert.ok(notices.some(([msg, kind]) => kind === "error" && /next period/.test(msg)),
        "(c) and says why");
      P2_saveEdit(c.ui, "2026-10-02", idx, { amount: 100, description: "Groceries", date: "2026-10-03" });
      const reMoved = c.s.getTransactions()["2026-10-03"].find((t) => t.allocated === true);
      assert.deepStrictEqual([reMoved && reMoved.autoCloseout, reMoved && reMoved.closeoutDate],
        [true, "2026-10-04"], "(c) a re-move inside the period keeps the period's close-out");
    }
    console.log("✅ A moved rolling period holds its period's money and retires with it");
  } finally {
    global.Date = RealDate;
    Utils.showNotification = realNotify;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 133: undoing a bucket delete re-links its drawers.
//
// Undo restores a deleted row under a FRESH id (the old one is tombstoned for
// sync). For an allocation bucket that left every expense drawing from it
// naming the dead id: the restored bucket kept the spend deducted, and a later
// refund — deleting or editing a drawer — went nowhere, so the bucket stayed
// short and the balance drifted by the refund. The undo now re-points the
// drawers at the restored bucket, the same repair a date move makes.
async function runUndoBucketDeleteTest() {
  console.log("TEST 133: Undoing A Bucket Delete Re-Links Its Drawers");
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const realConfirm = Utils.showModalConfirm;
  const realUndo = Utils.showUndoToast;
  let s = null;
  try {
    localStorage.clear();
    s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const D = "2026-09-29";
    s.addTransaction("2026-09-01", { amount: 1000, type: "balance", description: "Ending Balance" });
    const bucketId = s.addTransaction(D, { amount: 100, type: "expense", description: "Groceries",
      allocated: true, settled: true });
    s.addTransaction(D, { amount: 30, type: "expense", description: "Publix", settled: true,
      allocationDraws: [{ allocationId: bucketId, amount: null }] });
    const balance = () => {
      cs.invalidateCache();
      cs.updateMonthlyBalances(new Date(2026, 8, 29, 12));
      return cs.getDayBalanceBreakdown(D);
    };
    assert.strictEqual(balance().balance, 900, "setup: 1000 - 30 spent - 70 still reserved");

    const ui = P2_editUI(s, rm, cs);
    ui._notifyChange = () => {};
    let undo = null;
    Utils.showModalConfirm = async () => true;
    Utils.showUndoToast = (msg, cb) => { undo = cb; };
    await ui.deleteTransaction(D, s.getTransactions()[D].findIndex((t) => t.id === bucketId), bucketId);
    assert.strictEqual(typeof undo, "function", "setup: the delete offered an undo");
    undo();

    const bucket = s.getTransactions()[D].find((t) => t.allocated === true);
    const drawer = s.getTransactions()[D].find((t) => t.description === "Publix");
    assert.ok(bucket && bucket.id !== bucketId, "setup: the bucket is back under a fresh id");
    assert.strictEqual(bucket.amount, 70, "the restored bucket still holds 70");
    assert.deepStrictEqual(s.getAllocationDraws(drawer).map((r) => [r.allocationId, r.drawn]),
      [[bucket.id, 30]], "the drawer names the restored bucket");
    assert.strictEqual(balance().balance, 900, "the balance is what it was before the delete");

    // The refund now reaches the bucket.
    s.deleteTransaction(D, s.getTransactions()[D].findIndex((t) => t.description === "Publix"));
    assert.strictEqual(s.findTransactionById(bucket.id).transaction.amount, 100,
      "deleting the drawer refunds the restored bucket");
    assert.strictEqual(balance().balance, 900, "1000 - 100 reserved");
    console.log("✅ An undone bucket delete keeps its drawers, and their refunds reach it");
  } finally {
    global.Date = RealDate;
    Utils.showModalConfirm = realConfirm;
    Utils.showUndoToast = realUndo;
    if (s) s.cancelPendingSave();
  }
}

// TEST 134: one occurrence promoted on two devices merges to one row.
//
// Promoting a recurring occurrence to a persisted modified instance (the bank
// chip, a reconcile stamp, settling) mints a random id, so when the phone and
// the laptop each promoted the same occurrence between syncs the id-keyed merge
// kept both rows and the bill was paid twice on every device. Settling one
// carried-forward occurrence on both devices is the same race one step removed
// (two moved copies). The merge now elects one keeper per occurrence and per
// moved copy, deterministically, and tombstones the other.
console.log("TEST 134: One Occurrence Promoted On Two Devices Merges To One Row");
{
  const assert = require("assert");
  const RealDate = Date;
  let T = new RealDate(2026, 8, 29, 12, 0, 0).getTime();
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(T); else super(...a); }
    static now() { return T; }
  }
  global.Date = FrozenDate;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const stores = [];
  const fresh = (data) => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    if (data) s.importData(clone(data));
    stores.push(s);
    const rm = new RecurringTransactionManager(s);
    return { s, rm, cs: new CalculationService(s, rm) };
  };
  const rowsOf = (data) =>
    Object.keys(data.transactions).flatMap((d) => data.transactions[d].map((t) => ({ d, t })));
  const tombstoned = (data, id) => data._deletedItems.transactions.some((x) => x.id === id);
  try {
    // (a) The same occurrence stamped Cleared on both devices.
    const base = fresh();
    base.s.addTransaction("2026-09-20", { amount: 1000, type: "balance", description: "EB" });
    base.s.addRecurringTransaction({ id: "phone", startDate: "2026-08-25", amount: 50,
      type: "expense", description: "Phone", recurrence: "monthly", settled: true });
    const baseData = clone(base.s.exportData());
    const promote = (data) => {
      const dev = fresh(data);
      dev.rm.applyRecurringTransactions(2026, 8);
      const i = dev.s.getTransactions()["2026-09-25"].findIndex((t) => t.recurringId === "phone");
      dev.s.setTransactionBankStatus("2026-09-25", i, "cleared");
      return clone(dev.s.exportData());
    };
    T += 60000;
    const aData = promote(baseData);
    T += 60000;
    const bData = promote(baseData);
    const idA = aData.transactions["2026-09-25"][0].id;
    const idB = bData.transactions["2026-09-25"][0].id;
    assert.notStrictEqual(idA, idB, "setup: each device minted its own id");

    const sync = new CloudSync(base.s, () => {});
    const phoneRows = (m) => rowsOf(m).filter(({ t }) => t.recurringId === "phone");
    const ab = sync._mergeData(clone(aData), clone(bData));
    const ba = sync._mergeData(clone(bData), clone(aData));
    for (const m of [ab, ba]) {
      assert.deepStrictEqual(phoneRows(m).map(({ t }) => t.id), [idB],
        "one row survives for the 9/25 occurrence, the newer promotion");
      assert.ok(tombstoned(m, idA), "the losing promotion is tombstoned");
    }
    // A tie on _lastModified falls to the smallest id, in both directions.
    const tieA = clone(aData);
    tieA.transactions["2026-09-25"][0]._lastModified =
      bData.transactions["2026-09-25"][0]._lastModified;
    const small = [idA, idB].sort()[0];
    for (const m of [sync._mergeData(clone(tieA), clone(bData)), sync._mergeData(clone(bData), clone(tieA))]) {
      assert.deepStrictEqual(phoneRows(m).map(({ t }) => t.id), [small],
        "a tie elects the smallest id whichever side merges");
    }
    // A second merge changes nothing: the merged copy against either side.
    for (const again of [sync._mergeData(clone(ab), clone(aData)), sync._mergeData(clone(bData), clone(ab))]) {
      assert.deepStrictEqual(phoneRows(again).map(({ t }) => t.id), [idB], "a re-merge keeps the same keeper");
      assert.deepStrictEqual(again.transactions, ab.transactions, "a re-merge rewrites no row");
    }
    // The calendar pays the bill once.
    const C = fresh(ab);
    C.rm.applyRecurringTransactions(2026, 8);
    C.cs.updateMonthlyBalances(new Date(2026, 8, 29, 12));
    assert.strictEqual(C.s.getTransactions()["2026-09-25"].filter((t) => t.recurringId === "phone").length, 1,
      "one 9/25 row after import and expansion");
    assert.strictEqual(C.cs.calculateDailyTotals("2026-09-25").expense, 50, "9/25 expense is one bill");
    assert.strictEqual(C.cs.getRunningBalanceForDate("2026-09-29"), 950, "the balance pays it once");

    // (b) The same carried-forward occurrence settled on both devices: each
    // device moves it to the day it settled (the day-detail Settle path).
    const ubase = fresh();
    ubase.s.addTransaction("2026-09-20", { amount: 1000, type: "balance", description: "EB" });
    ubase.s.addRecurringTransaction({ id: "gym", startDate: "2026-08-24", amount: 40,
      type: "expense", description: "Gym", recurrence: "monthly", settled: false });
    const ubaseData = clone(ubase.s.exportData());
    const settle = (data, onDate) => {
      const dev = fresh(data);
      dev.rm.applyRecurringTransactions(2026, 8);
      const list = dev.s.getTransactions()["2026-09-24"];
      const i = list.findIndex((t) => t.recurringId === "gym");
      dev.s.deleteTransaction("2026-09-24", i);
      if (!dev.rm.isTransactionSkipped("2026-09-24", "gym")) dev.rm.toggleSkipTransaction("2026-09-24", "gym");
      dev.s.moveTransaction("gym", "2026-09-24", onDate);
      const id = dev.s.addTransaction(onDate, { amount: 40, type: "expense", description: "Gym",
        settled: true, bankStatus: "cleared", movedFrom: "2026-09-24", originalRecurringId: "gym" });
      return { data: clone(dev.s.exportData()), id };
    };
    T += 60000;
    const sa = settle(ubaseData, "2026-09-28");
    T += 60000;
    const sb = settle(ubaseData, "2026-09-29");
    const copies = (m) => rowsOf(m).filter(({ t }) => t.originalRecurringId === "gym");
    for (const m of [sync._mergeData(clone(sa.data), clone(sb.data)), sync._mergeData(clone(sb.data), clone(sa.data))]) {
      assert.deepStrictEqual(copies(m).map(({ d, t }) => [d, t.id]), [["2026-09-29", sb.id]],
        "one settled copy of the carried occurrence survives");
      assert.ok(tombstoned(m, sa.id), "the other settled copy is tombstoned");
      const U = fresh(m);
      U.rm.applyRecurringTransactions(2026, 8);
      U.cs.updateMonthlyBalances(new Date(2026, 8, 29, 12));
      assert.strictEqual(U.cs.getRunningBalanceForDate("2026-09-29"), 960, "the gym is paid once");
    }
    console.log("✅ Two devices' promotions and settled copies of one occurrence merge to one row, the same on both sides");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 135: an over-drawn merge never refunds more than the bucket held.
//
// Two devices drawing $70 each from a $100 bucket between syncs: the merge
// clamped the bucket at 0 but left both drawers' `drawn` at 70, so the bucket
// was owed 140. Deleting both drawers then "refunded" it to 140 — a reserve of
// money that was never set aside. The merge now trims the overflow off the
// newest draw (the one a single device would have capped).
console.log("TEST 135: An Over-Drawn Merge Never Refunds More Than The Bucket Held");
{
  const assert = require("assert");
  const RealDate = Date;
  let T = new RealDate(2026, 8, 29, 12, 0, 0).getTime();
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(T); else super(...a); }
    static now() { return T; }
  }
  global.Date = FrozenDate;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const stores = [];
  const fresh = (data) => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    if (data) s.importData(clone(data));
    stores.push(s);
    const rm = new RecurringTransactionManager(s);
    return { s, rm, cs: new CalculationService(s, rm) };
  };
  const rowsOf = (data) => Object.keys(data.transactions).flatMap((d) => data.transactions[d]);
  try {
    const base = fresh();
    base.s.addTransaction("2026-09-20", { amount: 1000, type: "balance", description: "EB" });
    const KID = base.s.addTransaction("2026-09-21", { amount: 100, type: "expense",
      description: "Groceries", allocated: true, settled: true });
    const baseData = clone(base.s.exportData());
    const drawOn = (desc, date) => {
      const dev = fresh(baseData);
      dev.s.addTransaction(date, { amount: 70, type: "expense", description: desc, settled: true,
        allocationDraws: [{ allocationId: KID, amount: null }] });
      return clone(dev.s.exportData());
    };
    T += 60000;
    const aData = drawOn("Publix", "2026-09-22");
    T += 60000;
    const bData = drawOn("Aldi", "2026-09-23");

    const sync = new CloudSync(stores[0], () => {});
    const summary = (m) => {
      const byDesc = {};
      rowsOf(m).forEach((t) => {
        if (t.description === "Publix" || t.description === "Aldi") {
          byDesc[t.description] = stores[0].getAllocationDrawnTotal(t);
        }
      });
      return { bucket: rowsOf(m).find((t) => t.id === KID).amount, ...byDesc };
    };
    const ab = sync._mergeData(clone(aData), clone(bData));
    const ba = sync._mergeData(clone(bData), clone(aData));
    for (const m of [ab, ba]) {
      const got = summary(m);
      assert.strictEqual(got.bucket, 0, "the over-drawn bucket is empty");
      assert.strictEqual(got.Publix + got.Aldi, 100, `the drawers hold exactly what the bucket held: ${JSON.stringify(got)}`);
      assert.deepStrictEqual(got, { bucket: 0, Publix: 70, Aldi: 30 }, "the newer draw is the one capped");
    }
    // A re-merge with either stale side is a no-op on the draws.
    for (const again of [sync._mergeData(clone(ab), clone(aData)), sync._mergeData(clone(bData), clone(ab))]) {
      assert.deepStrictEqual(summary(again), summary(ab), "a re-merge leaves the trimmed draws alone");
    }

    const C = fresh(ab);
    const balance = () => {
      C.cs.invalidateCache();
      C.cs.updateMonthlyBalances(new Date(2026, 8, 29, 12));
      return C.cs.getRunningBalanceForDate("2026-09-29");
    };
    const K = () => C.s.findTransactionById(KID).transaction.amount;
    const del = (desc) => {
      const d = Object.keys(C.s.getTransactions()).find((k) =>
        C.s.getTransactions()[k].some((t) => t.description === desc));
      C.s.deleteTransaction(d, C.s.getTransactions()[d].findIndex((t) => t.description === desc));
    };
    assert.strictEqual(balance(), 860, "1000 - 140 spent");
    del("Publix");
    del("Aldi");
    assert.strictEqual(K(), 100, "deleting both drawers restores the bucket to what it held, not 140");
    assert.strictEqual(balance(), 900, "1000 - 100 reserved");
    console.log("✅ An over-drawn merge trims the newest draw, so refunds never exceed the bucket");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 136: A Reconciled Pre-Anchor Entry Can't Steal This Week's Line");
{
  // Pass 1's same-payee stretch (7 days) reached back across the latest Ending
  // Balance: this week's 9/28 "RVT*Sallie Jones" $75 claimed LAST week's 9/21
  // entry of that name, which the 9/24 anchor had already absorbed, over this
  // week's own 9/28 "Pounce" $75. Pounce was then stamped Not in bank (posted
  // read 891, bank 816) and the anchor-crossing Move put a second $75 on 9/28.
  // A pre-anchor entry is only a fallback for a line posted after the anchor.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  const csv =
    "Posted Date,Transaction Date,Description,Deposit,Withdrawal,Balance\n" +
    "9/28/2026,9/28/2026,Withdrawal Debit Card RVT*Sallie Jones Elemen 941-5755440 FL Card 2565,,($75.00),$816.00\n" +
    "9/25/2026,9/25/2026,Withdrawal Debit Card COFFEE HOUSE,,($9.00),$891.00\n";
  const setup = (withPounce) => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    stores.push(s);
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const br = new BankReconcileUI(s, rm, () => {}, () => {});
    br._renderReport = () => {};
    // Last week's, cleared on the previous statement and absorbed by the anchor.
    s.addTransaction("2026-09-21", { amount: 75, type: "expense", description: "RVT*Sallie Jones", settled: true });
    s.addTransaction("2026-09-24", { amount: 900, type: "balance", description: "Ending Balance" });
    s.addTransaction("2026-09-25", { amount: 9, type: "expense", description: "Coffee", settled: true });
    if (withPounce) {
      s.addTransaction("2026-09-28", { amount: 75, type: "expense", description: "Pounce", settled: true });
    }
    const parsed = br._parseSuncoastCsv(csv);
    if (parsed.error) throw new Error("Parse error: " + parsed.error);
    br._run(parsed.rows);
    const line = parsed.rows.find((b) => Math.abs(b.signed + 75) < 0.005);
    const posted = () => {
      cs.invalidateCache();
      return cs.getBankView("2026-09-29").posted;
    };
    return { s, cs, br, parsed, line, posted };
  };
  try {
    // This week's own entry wins over the reconciled one of the same name.
    const A = setup(true);
    assert.strictEqual(A.line._match && A.line._match.date, "2026-09-28",
      "the 9/28 line pairs with this week's entry, not the one the 9/24 anchor absorbed");
    assert.strictEqual(A.line._match.description, "Pounce");
    assert.deepStrictEqual(A.br.result.dateDrifted, [], "no anchor-crossing Move is offered");
    assert.deepStrictEqual(A.br.result.appOnlyExpected.map((a) => a.date + " " + a.description), [],
      "nothing in the window is left Not in bank");
    const pounce = A.s.getTransactions()["2026-09-28"].find((t) => t.description === "Pounce");
    assert.strictEqual(A.s.getBankStatus(pounce), "cleared");
    assert.strictEqual(pounce.settled, true);
    const old = A.s.getTransactions()["2026-09-21"].find((t) => t.description === "RVT*Sallie Jones");
    assert.strictEqual(old.bankStatus, undefined, "the reconciled pre-anchor entry is left alone");
    assert.strictEqual(A.posted(), 816, "posted = 900 - 9 - 75, as the bank shows");
    // A re-run writes nothing.
    const before = JSON.stringify(A.s.getTransactions());
    let changes = 0;
    A.br.onChange = () => { changes++; };
    A.br._run(A.parsed.rows);
    assert.strictEqual(changes, 0, "a re-run stamps nothing");
    assert.strictEqual(JSON.stringify(A.s.getTransactions()), before);
    assert.strictEqual(A.line._match && A.line._match.description, "Pounce", "a re-run pairs the same way");

    // Control: with no entry after the anchor, the pre-anchor one is still the
    // fallback, and the anchor-crossing Move (TEST 59) is still offered.
    const B = setup(false);
    assert.strictEqual(B.line._match && B.line._match.date, "2026-09-21",
      "a pre-anchor entry still matches when nothing after the anchor fits");
    assert.strictEqual(B.br.result.dateDrifted.length, 1);
    const drift = B.br.result.dateDrifted[0];
    assert.strictEqual(drift.crossedAnchor, "2026-09-24");
    assert.strictEqual(drift.targetDate, "2026-09-28");
    assert.strictEqual(B.posted(), 891, "before the Move the anchor has written the charge off");
    B.br._fixDate(drift);
    const on928 = (B.s.getTransactions()["2026-09-28"] || []).filter((t) => t.amount === 75);
    assert.strictEqual(on928.length, 1, "the Move re-dates the one charge, it does not add one");
    assert.strictEqual(B.posted(), 816, "after the Move the posted figure matches the bank");
    console.log("✅ A line posted after the anchor prefers an entry after it; a pre-anchor one is only a fallback");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 137: a payoff that moves LATER settles in the render that moved it.
console.log("TEST 137: A Later Payoff Doesn't Need A Second Render");
{
  // $250 debt, $100 minimum on the 15th: Oct 100, Nov 100, Dec 50. Skipping
  // November moves the payoff to January, so the render after the skip
  // extends the series' endDate to Jan 15. That render's projection had
  // already expanded January under the OLD endDate, so the per-month adjust
  // found no January row to trim, and updateMonthlyBalances then expanded it
  // at the full $100: the plan paid $50, the calendar $100 (Jan 16 balance
  // 700), and only the NEXT render wrote $50 (750).
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  try {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    stores.push(s);
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, cs);
    s.addTransaction("2026-09-29", { amount: 1000, type: "balance", description: "Ending Balance" });
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
    const debtId = s.addDebt({
      name: "Card", balance: 250, minPayment: 100, dueDay: 15, dueStartDate: "2026-10-15",
      recurrence: "monthly", interestRate: 0, dueLastDay: false,
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    const debt = () => s.getDebts().find((d) => d.id === debtId);
    const series = () => s.getRecurringTransactions().find((r) => r.id === debt().minRecurringId);
    // What CalendarUI.generateCalendar does for the viewed month.
    const render = () => {
      rm.applyRecurringTransactions(2026, 8);
      ui.ensureSnowballPaymentsForHorizon(2026, 8);
      cs.updateMonthlyBalances(new Date(2026, 8, 1));
    };
    const rows = () => {
      const tx = s.getTransactions();
      return Object.keys(tx).sort().flatMap((d) => tx[d]
        .filter((t) => t.debtId === debtId && !(t.recurringId && s.isTransactionSkipped(d, t.recurringId)) && Number(t.amount) > 0)
        .map((t) => `${d}:${t.amount}`)).join(" ");
    };
    const balanceOn = (date) => {
      cs.invalidateCache();
      return cs.getRunningBalanceForDate(date);
    };
    render();
    render();
    assert.strictEqual(rows(), "2026-10-15:100 2026-11-15:100 2026-12-15:50", "setup: the steady state pays $50 in December");
    assert.strictEqual(series().endDate, "2026-12-15");

    rm.toggleSkipTransaction("2026-11-15", debt().minRecurringId);
    render();
    const rows1 = rows();
    const bal1 = balanceOn("2027-01-16");
    // Vacuity guard: this render really did move the endDate later.
    assert.strictEqual(series().endDate, "2027-01-15", "the skip moved the payoff to January");
    const plan = ui.calculateSnowballProjection(2026, 8, false);
    const janPlan = plan.monthTargets["2027-01"].minPaidByDebtId[debtId];
    render();
    const rows2 = rows();
    const bal2 = balanceOn("2027-01-16");
    assert.strictEqual(rows1, rows2, "the render that moved the payoff writes what the next render keeps");
    assert.strictEqual(bal1, bal2, "the Jan 16 balance is settled by the first render");
    assert.strictEqual(rows1, "2026-10-15:100 2026-12-15:100 2027-01-15:50",
      "the calendar pays the plan's partial final minimum, not the full one");
    assert.strictEqual(janPlan, 50, "the plan's January minimum");
    assert.strictEqual(bal1, 750, "1000 - 100 - 100 - 50");
    console.log("✅ A payoff that moves later is written right by the render that moved it");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 138: with auto-generate off, the plan list stays on the hero's plan.
console.log("TEST 138: With Auto-Generate Off The Plan List Matches The Hero");
{
  // refresh() renders the hero, the infusion list and the plan list from ONE
  // advisory projection (includeExtra = true). Every calendar render re-drew
  // the plan list from the horizon projection, which with auto-generate off is
  // minimums-only — and saveDebt / settings / infusions / sync all call
  // refresh() and then the calendar render, so the list the user was looking
  // at said "Card March 15, 2029, 0% paid" under a hero saying "debt-free
  // December 2026".
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  // Just enough DOM for the snowball panel's render methods, read back as text.
  class El {
    constructor(tag) {
      this.tag = tag; this.children = []; this.className = ""; this._text = "";
      this.style = {}; this.dataset = {}; this.options = [];
      this.classList = { add: (c) => { this.className += " " + c; } };
    }
    appendChild(c) { this.children.push(c); return c; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(" | "); }
    set innerHTML(v) { this._text = ""; this.children = []; }
    get innerHTML() { return ""; }
    setAttribute() {} focus() {} addEventListener() {} remove() {}
    querySelector() { return null; }
  }
  const els = {};
  ["snowballHero", "snowballPlanSummary", "snowballPlanList", "debtList", "cashInfusionList"]
    .forEach((id) => { els[id] = new El("div"); });
  const prevGetById = global.document.getElementById;
  const prevCreate = global.document.createElement;
  global.document.getElementById = (id) => els[id] || prevGetById(id);
  global.document.createElement = (tag) => new El(tag);
  global.Date = FrozenDate;
  const stores = [];
  try {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    stores.push(s);
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, cs);
    const render = () => {
      rm.applyRecurringTransactions(2026, 8);
      ui.ensureSnowballPaymentsForHorizon(2026, 8);
      cs.updateMonthlyBalances(new Date(2026, 8, 1));
    };
    ui.onUpdate = render;
    s.addTransaction("2026-09-29", { amount: 3000, type: "balance", description: "Ending Balance" });
    s.addRecurringTransaction({ startDate: "2026-10-01", amount: 2000, type: "income", description: "Pay", recurrence: "monthly" });
    s.setDebtSnowballSettings({ dailyFloor: 500, extraPaymentStartMonth: "", autoGenerate: false });
    [["Card", 1500, 50, 15], ["Loan", 6000, 100, 20]].forEach(([name, balance, minPayment, dueDay]) => {
      const id = s.addDebt({
        name, balance, minPayment, dueDay, dueStartDate: `2026-10-${dueDay}`,
        recurrence: "monthly", interestRate: 0, dueLastDay: false,
      });
      ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === id));
    });
    render();

    ui.refresh();
    const hero = els.snowballHero.textContent;
    const plan = els.snowballPlanList.textContent;
    // Vacuity guard: the advisory plan and the minimums-only one must differ,
    // or a list re-drawn from the wrong one would read the same.
    const minimumsOnly = ui.calculateSnowballProjection(2026, 8, false).payoffByDebtId;
    const advisory = ui.calculateSnowballProjection(2026, 8, true).payoffByDebtId;
    assert.notDeepStrictEqual(minimumsOnly, advisory, "setup: the two projections disagree");
    assert.ok(/September 30, 2026/.test(plan), `setup: the advisory plan clears the Card this month (${plan})`);
    ui.onUpdate();
    assert.strictEqual(els.snowballHero.textContent, hero, "a calendar render leaves the hero alone");
    assert.strictEqual(els.snowballPlanList.textContent, plan,
      "a calendar render leaves the plan list on the hero's projection");
    render();
    assert.strictEqual(els.snowballPlanList.textContent, plan, "and so does the next one");

    // With auto-generate ON the horizon projection IS the plan, and the
    // calendar render still draws the list from it.
    s.setDebtSnowballSettings({ dailyFloor: 500, extraPaymentStartMonth: "", autoGenerate: true });
    els.snowballPlanList.textContent = "";
    render();
    const onPlan = els.snowballPlanList.textContent;
    assert.ok(/September 30, 2026/.test(onPlan), `with auto-generate on the render draws the snowball plan (${onPlan})`);
    ui.refresh();
    assert.strictEqual(els.snowballPlanList.textContent, onPlan, "and it agrees with refresh()");
    console.log("✅ The plan list only ever shows the plan the hero shows");
  } finally {
    global.Date = RealDate;
    global.document.getElementById = prevGetById;
    if (prevCreate === undefined) delete global.document.createElement;
    else global.document.createElement = prevCreate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// Shared by TESTs 139–142: a real DebtSnowballUI over a fresh store, with the
// calendar render's chain (expansion → snowball horizon → balances).
function buildInfusionFixture(stores) {
  localStorage.clear();
  const s = new TransactionStore();
  s.resetData();
  stores.push(s);
  const rm = new RecurringTransactionManager(s);
  const cs = new CalculationService(s, rm);
  const ui = new DebtSnowballUI(s, rm, () => {}, cs);
  const addDebt = (fields) => {
    const id = s.addDebt({ recurrence: "monthly", interestRate: 0, dueLastDay: false, ...fields });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === id));
    return id;
  };
  const render = (y, m) => {
    rm.applyRecurringTransactions(y, m);
    ui.ensureSnowballPaymentsForHorizon(y, m);
    cs.updateMonthlyBalances(new Date(y, m, 1));
  };
  return { s, rm, cs, ui, addDebt, render };
}

// TEST 139: a same-day infusion lands where the plan put it.
console.log("TEST 139: A Same-Day Infusion Lands Where The Plan Put It");
{
  // A $500 (min $450 due Oct 10), B $300 (min $10 due Oct 20), and an
  // untargeted $300 infusion on Oct 10. The projection applies the infusion
  // FIRST — smallest-first, it clears B — and then A's $450 minimum leaves A
  // at $50. The snapshot applied the day's payments first, so the minimum left
  // A at $50, the infusion saw A as the smallest, and it read back A 0 / B 50.
  // Harmless while Oct 10 was in the future; the morning after, the plan
  // re-seeded from that snapshot, called A already paid and moved B's payoff
  // four months out, with no change to the data.
  const assert = require("assert");
  const RealDate = Date;
  let FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  try {
    const { s, ui, addDebt, render } = buildInfusionFixture(stores);
    s.addRecurringTransaction({ startDate: "2026-09-01", amount: 100, type: "income", description: "Pay", recurrence: "monthly" });
    s.setDebtSnowballSettings({ dailyFloor: 1e9, extraPaymentStartMonth: "", autoGenerate: false });
    const A = addDebt({ name: "A", balance: 500, minPayment: 450, dueDay: 10, dueStartDate: "2026-10-10" });
    const B = addDebt({ name: "B", balance: 300, minPayment: 10, dueDay: 20, dueStartDate: "2026-10-20" });
    const infId = s.addCashInfusion({ name: "Bonus", amount: 300, date: "2026-10-10", targetDebtId: null });
    render(2026, 8);

    const plan = ui.calculateSnowballProjection(2026, 9, true);
    assert.strictEqual(plan.viewBalances[A], 50, "setup: the plan leaves A at $50");
    assert.strictEqual(plan.viewBalances[B], 0, "setup: the plan clears B with the infusion");
    const snap = ui.getHistoricalDebtSnapshot(new RealDate(2026, 9, 11, 12));
    assert.strictEqual(snap.remainingByDebtId[A], 50,
      `the snapshot after Oct 10 reads A where the plan left it (got ${snap.remainingByDebtId[A]})`);
    assert.strictEqual(snap.remainingByDebtId[B], 0,
      `the snapshot after Oct 10 reads B where the plan left it (got ${snap.remainingByDebtId[B]})`);
    assert.deepStrictEqual(snap.infusionAllocations[infId], { [B]: 300 }, "the snapshot credits B, as the plan did");
    const before = ui.calculateInfusionAllocations(plan)[infId];

    // The day passes. Nothing changed but the date, so nothing may move.
    FIXED = new RealDate(2026, 9, 11, 12, 0, 0);
    render(2026, 9);
    const after = ui.calculateSnowballProjection(2026, 9, true);
    assert.deepStrictEqual(after.payoffByDebtId[A], plan.payoffByDebtId[A],
      "A's payoff is where the plan put it before the infusion day passed");
    assert.strictEqual(after.payoffByDebtId[A].month, 10, "A still clears in November");
    assert.strictEqual(after.payoffByDebtId[B].alreadyPaid, true, "B is paid — by the infusion");
    assert.strictEqual(after.viewBalances[A], 50);
    assert.strictEqual(after.viewBalances[B], 0);
    assert.deepStrictEqual(ui.calculateInfusionAllocations(after)[infId], before,
      "the breakdown reads the same once the snapshot answers for it");
    console.log("✅ Infusions go first on their day, in the plan and in the snapshot alike");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 140: the "Applied:" breakdown is the plan's own.
console.log("TEST 140: The Infusion Breakdown Is The Plan's Own");
{
  // The breakdown was a third, month-at-a-time simulation. (a) A lump sum
  // clears A on Oct 5 and a $1000 infusion lands Oct 20: the plan puts all of
  // it on B, the sim still saw A alive (it only dropped debts cleared in an
  // EARLIER month) and showed "A $275, B $725". (b) A $500 infusion targeted
  // at A ($500, $100 minimum on the 15th) lands Oct 1: the plan applies $500
  // and suppresses the minimum; the sim paid the whole month's minimum first,
  // applied $400, and the other $100 appeared nowhere.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  class El {
    constructor(tag) {
      this.tag = tag; this.children = []; this.className = ""; this._text = "";
      this.style = {}; this.dataset = {}; this.options = [];
      this.classList = { add: (c) => { this.className += " " + c; } };
    }
    appendChild(c) { this.children.push(c); return c; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(" | "); }
    set innerHTML(v) { this._text = ""; this.children = []; }
    get innerHTML() { return ""; }
    setAttribute() {} focus() {} addEventListener() {} remove() {}
    querySelector() { return null; }
  }
  const prevCreate = global.document.createElement;
  global.document.createElement = (tag) => new El(tag);
  global.Date = FrozenDate;
  const stores = [];
  try {
    // (a)
    {
      const { s, ui, addDebt, render } = buildInfusionFixture(stores);
      s.addTransaction("2026-09-29", { amount: 1000, type: "balance", description: "Ending Balance" });
      s.addRecurringTransaction({ startDate: "2026-10-05", amount: 400, type: "income", description: "Pay", recurrence: "monthly" });
      s.setDebtSnowballSettings({ dailyFloor: 1000, extraPaymentStartMonth: "", autoGenerate: true });
      const A = addDebt({ name: "A", balance: 300, minPayment: 25, dueDay: 25, dueStartDate: "2026-10-25" });
      const B = addDebt({ name: "B", balance: 5000, minPayment: 50, dueDay: 25, dueStartDate: "2026-10-25" });
      const infId = s.addCashInfusion({ name: "Refund", amount: 1000, date: "2026-10-20", targetDebtId: null });
      render(2026, 8);
      const plan = ui.calculateSnowballProjection(2026, 9, true);
      assert.strictEqual(plan.monthTargets["2026-10"].lumpSumDateByDebtId[A], "2026-10-05",
        "setup: the lump sum clears A on Oct 5, before the infusion");
      // What the plan applied, measured from outside: its B with and without it.
      const saved = s.cashInfusions;
      s.cashInfusions = [];
      const without = ui.calculateSnowballProjection(2026, 9, true);
      s.cashInfusions = saved;
      assert.strictEqual(Math.round((without.viewBalances[B] - plan.viewBalances[B]) * 100) / 100, 1000,
        "setup: the plan spends the whole infusion on B");
      const breakdown = ui.calculateInfusionAllocations(plan)[infId];
      assert.deepStrictEqual(breakdown, { [B]: 1000 },
        `the breakdown is what the plan applied (got ${JSON.stringify(breakdown)})`);
      ui.cashInfusionList = new El("div");
      ui.renderCashInfusions(plan);
      const text = ui.cashInfusionList.textContent;
      assert.ok(/Applied: B: \$1,000\.00/.test(text) && !/A: \$/.test(text),
        `the list says what the plan did: ${text}`);
    }
    // (b)
    {
      const { s, ui, addDebt, render } = buildInfusionFixture(stores);
      s.addRecurringTransaction({ startDate: "2026-10-01", amount: 100, type: "income", description: "Pay", recurrence: "monthly" });
      s.setDebtSnowballSettings({ dailyFloor: 1e9, extraPaymentStartMonth: "", autoGenerate: false });
      const A = addDebt({ name: "A", balance: 500, minPayment: 100, dueDay: 15, dueStartDate: "2026-10-15" });
      addDebt({ name: "B", balance: 800, minPayment: 10, dueDay: 15, dueStartDate: "2026-10-15" });
      const infId = s.addCashInfusion({ name: "Gift", amount: 500, date: "2026-10-01", targetDebtId: A });
      render(2026, 8);
      const plan = ui.calculateSnowballProjection(2026, 9, true);
      assert.strictEqual(plan.monthTargets["2026-10"].minPaidByDebtId[A], 0,
        "setup: the infusion clears A first, so the plan pays no October minimum");
      const breakdown = ui.calculateInfusionAllocations(plan)[infId];
      assert.deepStrictEqual(breakdown, { [A]: 500 }, `the breakdown shows all $500 on A (got ${JSON.stringify(breakdown)})`);
      const sum = Object.values(breakdown).reduce((a, b) => a + b, 0);
      assert.strictEqual(sum, 500, "every dollar of the infusion is accounted for");
      // Without a projection handed in, the method projects the same plan.
      assert.deepStrictEqual(ui.calculateInfusionAllocations()[infId], breakdown);
    }
    console.log("✅ The Applied: breakdown is read from the plan, not re-simulated");
  } finally {
    global.Date = RealDate;
    if (prevCreate === undefined) delete global.document.createElement;
    else global.document.createElement = prevCreate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 141: a targeted infusion's excess isn't lost.
console.log("TEST 141: A Targeted Infusion's Excess Isn't Lost");
{
  // $1000 targeted at A ($300), with B at $5000. Aimed at a $0 debt the whole
  // $1000 was redistributed to B; aimed at a $300 one, $300 reached A and the
  // other $700 vanished — in the projection, the snapshot and the breakdown.
  const assert = require("assert");
  const RealDate = Date;
  let FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  try {
    const run = (targetBalance) => {
      FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
      const { s, ui, addDebt, render } = buildInfusionFixture(stores);
      s.addRecurringTransaction({ startDate: "2026-10-01", amount: 100, type: "income", description: "Pay", recurrence: "monthly" });
      s.setDebtSnowballSettings({ dailyFloor: 1e9, extraPaymentStartMonth: "", autoGenerate: false });
      const A = addDebt({ name: "A", balance: targetBalance, minPayment: 25, dueDay: 25, dueStartDate: "2026-10-25" });
      const B = addDebt({ name: "B", balance: 5000, minPayment: 50, dueDay: 25, dueStartDate: "2026-10-25" });
      const infId = s.addCashInfusion({ name: "Refund", amount: 1000, date: "2026-10-05", targetDebtId: A });
      render(2026, 8);
      const plan = ui.calculateSnowballProjection(2026, 9, true);
      const snap6 = ui.getHistoricalDebtSnapshot(new RealDate(2026, 9, 6, 12)).remainingByDebtId;
      const snapNov = ui.getHistoricalDebtSnapshot(new RealDate(2026, 10, 1, 12)).remainingByDebtId;
      const breakdown = ui.calculateInfusionAllocations(plan)[infId];
      FIXED = new RealDate(2026, 9, 6, 12, 0, 0);
      render(2026, 9);
      const pastBreakdown = ui.calculateInfusionAllocations()[infId];
      return { A, B, plan, snap6, snapNov, breakdown, pastBreakdown };
    };
    const over = run(300);
    assert.strictEqual(over.snap6[over.A], 0);
    assert.strictEqual(over.snap6[over.B], 4300, `the snapshot hands B the $700 excess (got ${over.snap6[over.B]})`);
    assert.strictEqual(over.plan.viewBalances[over.B], 4250, "the plan does too, less B's $50 October minimum");
    assert.strictEqual(over.snapNov[over.B], over.plan.viewBalances[over.B], "snapshot and plan agree at month end");
    assert.deepStrictEqual(over.breakdown, { [over.A]: 300, [over.B]: 700 },
      `the breakdown shows the excess on B (got ${JSON.stringify(over.breakdown)})`);
    assert.deepStrictEqual(over.pastBreakdown, over.breakdown, "and still does once the day has passed");
    // Control: aimed at a debt already at $0, the whole infusion reaches B.
    const paid = run(0);
    assert.strictEqual(paid.snap6[paid.B], 4000);
    assert.strictEqual(paid.plan.viewBalances[paid.B], 3950);
    assert.deepStrictEqual(paid.breakdown, { [paid.B]: 1000 });
    console.log("✅ A targeted infusion's excess goes on down the snowball");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// TEST 142: the three infusion sites agree, checked against each other.
console.log("TEST 142: The Projection, The Snapshot And The Breakdown Apply Each Infusion Alike");
{
  // One fact, three readers: the projection walk (future infusions), the
  // historical snapshot (everything before the cutoff, including the forward
  // days the calendar has materialized), and the "Applied:" breakdown. For
  // every infusion shape — untargeted, targeted under / over its target, at a
  // paid debt, at an unknown id, two on one day, a payoff priority — on a day
  // with its own minimums and on a quiet one, and with lump sums on and off:
  //   1. the breakdown IS what the projection walk applied;
  //   2. a snapshot cut after the month applies each infusion identically and
  //      leaves every debt where the plan's month-end balances do;
  //   3. no infusion loses money (it applies in full, or up to what is owed);
  //   4. once a same-day infusion's day passes (minimums mode, so no payoff
  //      creep — a separate, deferred issue), the breakdown and the month-end
  //      balances do not move.
  const assert = require("assert");
  const RealDate = Date;
  let FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  const round = (v) => Math.round(v * 100) / 100;
  const SHAPES = [
    { name: "auto 300", infusions: (ids) => [{ amount: 300 }] },
    { name: "targeted under", infusions: (ids) => [{ amount: 200, target: ids.B }] },
    { name: "targeted over", infusions: (ids) => [{ amount: 700, target: ids.A }] },
    { name: "targeted at a paid debt", infusions: (ids) => [{ amount: 250, target: ids.Z }] },
    { name: "targeted at an unknown id", infusions: () => [{ amount: 250, target: "gone" }] },
    { name: "two on one day", infusions: (ids) => [{ amount: 150 }, { amount: 3000, target: ids.C }] },
    { name: "priority head", priority: true, infusions: () => [{ amount: 600 }] },
    { name: "more than is owed", infusions: () => [{ amount: 10000 }] },
  ];
  let checked = 0;
  let lumpSums = 0;
  try {
    for (const snowball of [false, true]) {
      for (const day of ["05", "10"]) {
        for (const shape of SHAPES) {
          const label = `${shape.name} on Oct ${day}${snowball ? " (lump sums on)" : ""}`;
          FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
          const { s, ui, addDebt, render } = buildInfusionFixture(stores);
          if (snowball) {
            s.addTransaction("2026-09-29", { amount: 1500, type: "balance", description: "Ending Balance" });
            s.addRecurringTransaction({ startDate: "2026-10-03", amount: 600, type: "income", description: "Pay", recurrence: "monthly" });
            s.setDebtSnowballSettings({ dailyFloor: 800, extraPaymentStartMonth: "", autoGenerate: true });
          } else {
            s.addRecurringTransaction({ startDate: "2026-10-01", amount: 100, type: "income", description: "Pay", recurrence: "monthly" });
            s.setDebtSnowballSettings({ dailyFloor: 1e9, extraPaymentStartMonth: "", autoGenerate: false });
          }
          const ids = {
            // A's big minimum on the 10th makes it smaller than B, so on that
            // day the order of infusions and payments decides which debt an
            // untargeted infusion reaches (TEST 139's shape).
            // Minimums are large so every debt clears within months: each
            // projection then walks a short horizon instead of decades.
            A: addDebt({ name: "A", balance: 500, minPayment: 450, dueDay: 10, dueStartDate: "2026-10-10" }),
            B: addDebt({ name: "B", balance: 300, minPayment: 100, dueDay: 20, dueStartDate: "2026-10-20" }),
            C: addDebt({ name: "C", balance: 2500, minPayment: 500, dueDay: 10, dueStartDate: "2026-10-10" }),
            Z: addDebt({ name: "Z", balance: 0, minPayment: 10, dueDay: 12, dueStartDate: "2026-10-12" }),
          };
          if (shape.priority) s.updateDebt(ids.C, { payoffPriority: 1 });
          const infIds = shape.infusions(ids).map((inf, n) => s.addCashInfusion({
            name: `Inf ${n}`, amount: inf.amount, date: `2026-10-${day}`, targetDebtId: inf.target || null,
          }));
          render(2026, 8);
          const plan = ui.calculateSnowballProjection(2026, 9, true);
          const breakdown = ui.calculateInfusionAllocations(plan);
          const snap = ui.getHistoricalDebtSnapshot(new RealDate(2026, 10, 1, 12));
          if (snowball) {
            lumpSums += Object.keys(plan.monthTargets["2026-10"].lumpSumDateByDebtId).length;
          }

          const owedBefore = round(Object.values(ui.getHistoricalDebtSnapshot(new RealDate(2026, 9, Number(day), 12)).remainingByDebtId)
            .reduce((a, b) => a + b, 0));
          let owed = owedBefore;
          infIds.forEach((infId, n) => {
            // 1. the breakdown is the walk's own record
            const walked = (plan.infusionAllocations || {})[infId] || {};
            assert.deepStrictEqual(breakdown[infId], walked,
              `${label}: breakdown ${JSON.stringify(breakdown[infId])} ≠ projection ${JSON.stringify(walked)}`);
            // 2. the snapshot applies it identically
            assert.deepStrictEqual(snap.infusionAllocations[infId] || {}, breakdown[infId],
              `${label}: snapshot ${JSON.stringify(snap.infusionAllocations[infId])} ≠ breakdown ${JSON.stringify(breakdown[infId])}`);
            // 3. nothing is lost
            const applied = round(Object.values(breakdown[infId]).reduce((a, b) => a + b, 0));
            const amount = shape.infusions(ids)[n].amount;
            assert.strictEqual(applied, Math.min(amount, owed), `${label}: infusion ${n} applied ${applied} of ${amount} (owed ${owed})`);
            owed = round(owed - applied);
            checked += 1;
          });
          Object.values(ids).forEach((debtId) => {
            assert.strictEqual(snap.remainingByDebtId[debtId], round(plan.viewBalances[debtId] || 0),
              `${label}: month-end snapshot ${snap.remainingByDebtId[debtId]} ≠ plan ${plan.viewBalances[debtId]}`);
          });

          // 4. the day passes (the same-day case, where the snapshot's order
          // is what the next day's plan re-seeds from; TEST 141 covers a
          // quiet day)
          if (!snowball && day === "10") {
            FIXED = new RealDate(2026, 9, Number(day) + 1, 12, 0, 0);
            render(2026, 9);
            const later = ui.calculateSnowballProjection(2026, 9, true);
            const laterBreakdown = ui.calculateInfusionAllocations(later);
            infIds.forEach((infId) => {
              assert.deepStrictEqual(laterBreakdown[infId], breakdown[infId],
                `${label}: the breakdown moved when the day passed`);
            });
            Object.values(ids).forEach((debtId) => {
              assert.strictEqual(round(later.viewBalances[debtId] || 0), round(plan.viewBalances[debtId] || 0),
                `${label}: a debt's month-end balance moved when the day passed`);
            });
          }
          s.cancelPendingSave();
        }
      }
    }
    // Vacuity guard: the lump-sum half really paid October lump sums, which
    // the snapshot then reads back from the rows the render materialized.
    assert.ok(lumpSums >= 8, `setup: expected October lump sums in the snowball half, got ${lumpSums}`);
    console.log(`✅ ${checked} infusions (${lumpSums} October lump sums) applied alike by the projection, the snapshot and the breakdown`);
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 143: Convert To Debt Keeps The Future Payments");
{
  // Convert to Debt prefilled the debt's first due date with the series'
  // ORIGINAL start (a year back) while the user typed TODAY's balance, then
  // deleted the series. The snapshot reads a debt's balance as of its first
  // due date and subtracts every minimum since, so a year of payments the
  // lender had already taken off came off the typed balance a second time:
  // $4,000 owed showed as $400 and the payoff moved a year early. The prefill
  // is now the series' next scheduled occurrence, and the old series is ENDED
  // before the new one's first payment, so its past rows stay as history.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  const prevFields = global.__domFields;
  const stores = [];
  global.Date = FrozenDate;
  try {
    // One conversion, driven through the real prefill and saveDebt. `form`
    // stands in for the inputs the user edits; the returned `prefill` is the
    // object the form was populated from.
    const convert = (series, balance, { adjustment = "none", months = [] } = {}) => {
      localStorage.clear();
      global.__domFields = adjustment === "none" ? {} : { debtBusinessDayAdjustment: adjustment };
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      const ui = new DebtSnowballUI(s, rm, () => {}, cs);
      const input = (value) => ({ value, focus() {}, style: {} });
      Object.assign(ui, {
        debtForm: { style: {} }, debtFormTitle: null,
        debtNameInput: input(""), debtBalanceInput: input(""), debtMinPaymentInput: input(""),
        debtRecurrenceInput: input("monthly"), debtStartDateInput: input(""),
        debtDueDayInput: input("1"), debtDueDayPatternInput: null, debtInterestInput: input(""),
        debtPayoffPriorityInput: input(""), debtAdvancedOptions: null,
      });
      let prefill = null;
      ui.populateDebtAdvancedOptions = (debt) => { prefill = debt; };
      ui.showView = () => {};
      ui.refresh = () => {};
      ui.onUpdate = () => {};
      ui.renderPlan = () => {};
      s.addTransaction("2026-09-01", { amount: 2000, type: "balance", description: "Ending Balance" });
      s.setDebtSnowballSettings({ dailyFloor: 1e9, extraPaymentStartMonth: "", autoGenerate: false });
      const rtId = s.addRecurringTransaction({ type: "expense", description: "Car Loan", ...series });
      months.forEach(([y, m]) => rm.applyRecurringTransactions(y, m));
      ui.showDebtFormFromRecurring(s.getRecurringTransactions().find((r) => r.id === rtId));
      const form = {
        start: ui.debtStartDateInput.value,
        dueDay: String(ui.debtDueDayInput.value),
        prefill,
      };
      ui.debtBalanceInput.value = String(balance);
      ui.saveDebt();
      const debt = s.getDebts()[0];
      const rowsOf = (pred) => {
        const out = [];
        Object.keys(s.getTransactions()).sort().forEach((d) =>
          s.getTransactions()[d].forEach((t) => { if (pred(t)) out.push({ date: d, t }); }));
        return out;
      };
      const expand = (list) => { rm.invalidateCache(); list.forEach(([y, m]) => rm.applyRecurringTransactions(y, m)); };
      return { s, rm, ui, rtId, debt, form, rowsOf, expand };
    };
    const history = [];
    for (let m = 9; m <= 20; m++) history.push([2025 + Math.floor(m / 12), m % 12]);
    const ahead = [];
    for (let m = 8; m <= 14; m++) ahead.push([2026 + Math.floor(m / 12), m % 12]);

    // (a) The auditor's case: a year-old $300 car payment, $4,000 owed today.
    {
      const c = convert({ startDate: "2025-10-05", amount: 300, recurrence: "monthly" }, 4000, { months: history });
      assert.strictEqual(c.form.start, "2026-10-05", "the first due date is the next payment, not the series' start");
      assert.strictEqual(c.form.dueDay, "5");
      assert.strictEqual(c.debt.dueStartDate, "2026-10-05");
      const summary = c.ui.getDebtSummaries(new Date(2026, 8, 30))[0];
      assert.strictEqual(summary.remaining, 4000, `today's remaining is the typed balance (got ${summary.remaining}, paid ${summary.paid})`);
      const payoff = c.ui.calculateSnowballProjection(2026, 8, false).payoffByDebtId[c.debt.id];
      // 4000 / 300 = 13.3: fourteen payments, October 2026 through November 2027.
      assert.deepStrictEqual([payoff.year, payoff.month], [2027, 10], `payoff ${JSON.stringify(payoff)}`);
      const old = c.s.getRecurringTransactions().find((r) => r.id === c.rtId);
      assert.ok(old, "the original series is ended, not deleted");
      assert.strictEqual(old.endDate, "2026-10-04");
      c.expand([...history, ...ahead]);
      const oldRows = c.rowsOf((t) => t.recurringId === c.rtId);
      assert.deepStrictEqual(oldRows.map((r) => r.date), history.map(([y, m]) =>
        `${y}-${String(m + 1).padStart(2, "0")}-05`).filter((d) => d < "2026-10-05"),
        "every past payment is still on the calendar, and nothing of the old series from the first due date on");
      assert.ok(oldRows.every((r) => !r.t.debtId), "history stays plain, never debt-linked");
      const debtRows = c.rowsOf((t) => t.debtId === c.debt.id);
      assert.strictEqual(debtRows[0].date, "2026-10-05", "the debt pays from its first due date");
      const october = c.rowsOf((t) => t.description === "Car Loan" || t.debtId === c.debt.id)
        .filter((r) => r.date.startsWith("2026-10"));
      assert.strictEqual(october.length, 1, "October is paid once");
    }

    // (b) A capped series hands over only the payments it has left.
    {
      const c = convert({ startDate: "2025-10-05", amount: 300, recurrence: "monthly", maxOccurrences: 18 }, 1800);
      assert.strictEqual(c.form.start, "2026-10-05");
      assert.strictEqual(c.form.prefill.maxOccurrences, 6, "18 payments, 12 made: 6 left");
    }

    // (c) A series on the 31st whose next payment is clamped (Sep 30) keeps
    //     paying at month end, not on the 30th forever.
    {
      const c = convert({ startDate: "2026-01-31", amount: 100, recurrence: "monthly", lastDayOfMonth: false }, 500);
      assert.strictEqual(c.form.start, "2026-09-30");
      assert.strictEqual(c.form.dueDay, "31", "the series' own day, not the clamped one");
      assert.strictEqual(c.debt.dueLastDay, true);
      c.expand(ahead);
      const oct = c.rowsOf((t) => t.debtId === c.debt.id).map((r) => r.date).filter((d) => d.startsWith("2026-10"));
      assert.deepStrictEqual(oct, ["2026-10-31"]);
      assert.strictEqual(c.rowsOf((t) => t.recurringId === c.rtId && t.debtId === undefined)
        .filter((r) => r.date === "2026-09-30").length, 0, "Sep 30 is the debt's first payment, not also the old series'");
    }

    // (d) A first payment pulled back across the boundary by a business-day
    //     adjustment is paid once: Sun Oct 4 lands Fri Oct 2, so the old
    //     series must end before Oct 2, not before Oct 4.
    {
      const c = convert({ startDate: "2026-06-04", amount: 200, recurrence: "monthly", businessDayAdjustment: "previous" },
        2000, { adjustment: "previous" });
      assert.strictEqual(c.form.start, "2026-10-04", "the prefill is the SCHEDULED date");
      assert.strictEqual(c.debt.businessDayAdjustment, "previous");
      c.expand([[2026, 5], [2026, 6], [2026, 7], [2026, 8], [2026, 9], [2026, 10]]);
      const oct2 = (c.s.getTransactions()["2026-10-02"] || []).filter((t) => Number(t.amount) === 200);
      assert.strictEqual(oct2.length, 1, `Oct 2 pays once, got ${oct2.length}`);
      assert.strictEqual(oct2[0].debtId, c.debt.id);
      assert.strictEqual(c.rowsOf((t) => t.recurringId === c.rtId).length, 4, "June to September stay as history");
      assert.strictEqual(c.ui.getDebtSummaries(new Date(2026, 8, 30))[0].remaining, 2000);
    }

    // (e) A series that hasn't started yet has no history: it goes, as before.
    {
      const c = convert({ startDate: "2026-11-10", amount: 90, recurrence: "monthly" }, 900);
      assert.strictEqual(c.form.start, "2026-11-10");
      assert.ok(!c.s.getRecurringTransactions().some((r) => r.id === c.rtId), "nothing to keep, so it is deleted");
    }

    // (f) A series that already ended has nothing to come: the prefill falls
    //     back to today, and ending it again never pushes its end LATER (that
    //     would bring back the months between).
    {
      const c = convert({ startDate: "2025-10-05", amount: 300, recurrence: "monthly", endDate: "2026-06-05" }, 1000);
      assert.strictEqual(c.form.start, "2026-09-29");
      const old = c.s.getRecurringTransactions().find((r) => r.id === c.rtId);
      assert.strictEqual(old.endDate, "2026-06-05", "an ended series keeps its end");
      c.expand(history);
      assert.deepStrictEqual(c.rowsOf((t) => t.recurringId === c.rtId).map((r) => r.date).filter((d) => d > "2026-06-05"), [],
        "nothing comes back after the series' own end");
    }
    console.log("✅ A converted series keeps its history, hands over its future once, and the typed balance stands");
  } finally {
    global.Date = RealDate;
    global.__domFields = prevFields;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 144: Negative Debt Money Is Refused Wherever It Arrives");
{
  // The debt form refuses a negative balance or minimum payment, the infusion
  // form anything not above 0. Nothing else did: import, reload and the cloud
  // merge (which imports its result) all kept them. A restored backup
  // carrying minPayment -50 made the calendar book the minimum as +$50 INCOME
  // every month, while the projection dropped it, so the floor check ran on a
  // checking balance $50/month lower than the calendar showed. One choke
  // point now (_normalizeDebtMoney), the way TEST 97 pins the daily floor.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  const CASES = [
    [-50, 0], [-0.004, 0], [-0, 0], ["-12.5", 0], [-Infinity, 0], ["-1e999", 0],
    [0, 0], [50, 50], [12.345, 12.35], ["75", 75],
  ];
  const stores = [];
  const fresh = () => {
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    stores.push(s);
    return s;
  };
  const payload = (value) => ({
    transactions: {}, monthlyBalances: {}, recurringTransactions: [], skippedTransactions: {},
    movedTransactions: {}, monthlyNotes: {},
    debts: [{ id: "d1", name: "X", balance: value, minPayment: value, dueDay: 10,
      dueStartDate: "2026-10-10", recurrence: "monthly", interestRate: 0, _lastModified: "2026-09-01T00:00:00.000Z" }],
    cashInfusions: [{ id: "c1", name: "Bonus", amount: value, date: "2026-10-12", targetDebtId: null,
      _lastModified: "2026-09-01T00:00:00.000Z" }],
    debtSnowballSettings: { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false },
    lastUpdated: "2026-09-01T00:00:00.000Z",
  });
  const check = (s, how, input, expected) => {
    const debt = s.getDebts()[0];
    const infusion = s.getCashInfusions()[0];
    [["balance", debt.balance], ["minPayment", debt.minPayment], ["infusion amount", infusion.amount]]
      .forEach(([field, got]) => {
        if (got !== expected || Object.is(got, -0)) {
          throw new Error(`${how} kept ${field} ${JSON.stringify(input)} as ${got}, expected ${expected}`);
        }
      });
  };
  global.Date = FrozenDate;
  try {
    CASES.forEach(([input, expected]) => {
      // (a) importData
      const s = fresh();
      s.importData(payload(input));
      check(s, "importData", input, expected);

      // (b) loadData, from a blob an older build wrote
      s.saveData(false);
      localStorage.setItem("debts", JSON.stringify(payload(input).debts));
      localStorage.setItem("cashInfusions", JSON.stringify(payload(input).cashInfusions));
      const reloaded = new TransactionStore();
      stores.push(reloaded);
      check(reloaded, "loadData", input, expected);

      // (c) add / update
      const added = fresh();
      added.addDebt({ ...payload(input).debts[0], id: undefined });
      added.addCashInfusion({ ...payload(input).cashInfusions[0], id: undefined });
      check(added, "addDebt/addCashInfusion", input, expected);
      added.updateDebt(added.getDebts()[0].id, { balance: input, minPayment: input });
      added.updateCashInfusion(added.getCashInfusions()[0].id, { amount: input });
      check(added, "updateDebt/updateCashInfusion", input, expected);

      // (d) the cloud merge, the way the push path runs it: merge, then import
      //     the merged copy. The remote side is the one carrying the value.
      const sync = new CloudSync(fresh(), () => {});
      const local = fresh();
      const remote = payload(input);
      remote.debts[0]._lastModified = "2026-09-20T00:00:00.000Z";
      remote.cashInfusions[0]._lastModified = "2026-09-20T00:00:00.000Z";
      local.importData(payload(10));
      const merged = sync._mergeData(local.exportData(), remote);
      local.importData(merged);
      check(local, "the cloud merge", input, expected);
    });

    // And the calendar never books a debt payment as income: the auditor's
    // restored backup, a -50 minimum on the debt AND on its series.
    const s = fresh();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, cs);
    ui.renderPlan = () => {};
    s.importData({
      transactions: { "2026-09-29": [{ id: "eb", amount: 1000, type: "balance", description: "EB" }] },
      monthlyBalances: {},
      recurringTransactions: [{ id: "min1", startDate: "2026-10-10", amount: -50, type: "expense",
        description: "Debt Payment: X", recurrence: "monthly", lastDayOfMonth: false, debtId: "d1",
        debtRole: "minimum", debtName: "X" }],
      debts: [{ id: "d1", name: "X", balance: 500, minPayment: -50, dueDay: 10, dueStartDate: "2026-10-10",
        recurrence: "monthly", interestRate: 0, minRecurringId: "min1", dueLastDay: false }],
      cashInfusions: [], skippedTransactions: {}, monthlyNotes: {}, movedTransactions: {},
      debtSnowballSettings: { dailyFloor: 0, autoGenerate: false },
    });
    assert.strictEqual(s.getDebts()[0].minPayment, 0);
    rm.applyRecurringTransactions(2026, 8);
    ui.ensureSnowballPaymentsForHorizon(2026, 8);
    cs.updateMonthlyBalances(new Date(2026, 8, 1));
    const series = s.getRecurringTransactions().find((r) => r.id === "min1");
    assert.ok(series.amount >= 0, `the minimum series still carries ${series.amount}`);
    const balances = {};
    cs.invalidateCache();
    cs.walkDays("2026-09-29", "2026-11-11", {
      seedBalance: 0, ensureRecurringExpansion: true,
      onDay: (d) => { balances[d.dateString] = d.balance; },
    });
    assert.ok(balances["2026-10-10"] <= balances["2026-10-09"],
      `the Oct 10 debt payment raised the balance ${balances["2026-10-09"]} -> ${balances["2026-10-10"]}`);
    assert.ok(balances["2026-11-10"] <= balances["2026-11-09"], "and in November");
    const rows = [];
    Object.keys(s.getTransactions()).forEach((d) => s.getTransactions()[d].forEach((t) => {
      if (t.debtId) rows.push(Number(t.amount));
    }));
    assert.ok(rows.length > 0 && rows.every((a) => a >= 0), `a debt row went negative: ${rows}`);
    assert.strictEqual(ui.reconcileMinimumSeriesSchedules(), false, "idempotent");
    console.log(`✅ ${CASES.length} debt/infusion money inputs normalize alike through import, load, add/update and the merge`);
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 145: Reversed Semi-Monthly Days Keep Their Cap");
{
  // The form lets a semi-monthly series be "the 20th and the 5th", and the
  // expansion assumed the first day comes first: the cap's catch-up count
  // credited a start between the two days with the whole start month, so
  // "20 and 5" capped at 4 paid 3. The pair is now ordered wherever it is
  // read, and the form saves it ordered.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 0, 1, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  const stores = [];
  global.Date = FrozenDate;
  const prevFields = global.__domFields;
  try {
    const occurrences = (fields) => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const id = s.addRecurringTransaction({ amount: 10, type: "expense", description: "x",
        recurrence: "semi-monthly", ...fields });
      for (let m = 0; m < 10; m++) rm.applyRecurringTransactions(2026, m);
      const out = [];
      Object.keys(s.getTransactions()).sort().forEach((d) =>
        s.getTransactions()[d].forEach((t) => { if (t.recurringId === id) out.push(d); }));
      const rt = s.getRecurringTransactions().find((r) => r.id === id);
      return { dates: out, rt, rm };
    };
    let compared = 0;
    ["2026-02-03", "2026-02-05", "2026-02-10", "2026-02-20", "2026-02-25"].forEach((startDate) => {
      [1, 2, 3, 4, 5].forEach((maxOccurrences) => {
        const ordered = occurrences({ semiMonthlyDays: [5, 20], startDate, maxOccurrences });
        const reversed = occurrences({ semiMonthlyDays: [20, 5], startDate, maxOccurrences });
        assert.strictEqual(ordered.dates.length, maxOccurrences, `[5,20] from ${startDate} cap ${maxOccurrences}`);
        assert.deepStrictEqual(reversed.dates, ordered.dates,
          `"20 and 5" from ${startDate} capped at ${maxOccurrences} paid ${reversed.dates}, "5 and 20" paid ${ordered.dates}`);
        // The split's count agrees with what was expanded.
        ["2026-03-01", "2026-03-12", "2026-04-30"].forEach((before) => {
          const expected = reversed.dates.filter((d) => d < before).length;
          const counted = Math.min(maxOccurrences,
            reversed.rm.countOccurrencesBefore(reversed.rt, Utils.parseDateString(before)));
          assert.strictEqual(counted, expected, `countOccurrencesBefore ${before}`);
        });
        compared++;
      });
    });
    // A last-day pair is already in order and stays on the last day.
    const last = occurrences({ semiMonthlyDays: [20, 31], semiMonthlyLastDay: true, startDate: "2026-02-10", maxOccurrences: 3 });
    assert.deepStrictEqual(last.dates, ["2026-02-20", "2026-02-28", "2026-03-20"]);

    // The form saves the pair in month order.
    global.__domFields = { advancedRecurrenceOptions: "", semiMonthlyFirstDay: "20", semiMonthlySecondDay: "5" };
    const fromForm = { recurrence: "semi-monthly" };
    TransactionUI.prototype.addAdvancedRecurringOptions.call({}, fromForm);
    assert.deepStrictEqual(fromForm.semiMonthlyDays, [5, 20]);
    global.__domFields = { advancedRecurrenceOptions: "", semiMonthlyFirstDay: "20", semiMonthlySecondDay: "last" };
    const lastForm = { recurrence: "semi-monthly" };
    TransactionUI.prototype.addAdvancedRecurringOptions.call({}, lastForm);
    assert.deepStrictEqual(lastForm.semiMonthlyDays, [20, 31]);
    assert.strictEqual(lastForm.semiMonthlyLastDay, true);
    console.log(`✅ ${compared} capped "20 and 5" series pay exactly what "5 and 20" pays`);
  } finally {
    global.Date = RealDate;
    global.__domFields = prevFields;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 146: The Auto-Settle Sweep Leaves A Bank-Stamped Row Alone");
{
  // Only Cleared is settled; Pending and Not in bank carry forward until they
  // clear. autoSettleExpiredRecurring (every updateUI) settled any unsettled
  // recurring expense once a later occurrence had arrived, without looking at
  // its bank status — so reconcile stamped an unmatched weekly occurrence Not
  // in bank (settled:false), the next render settled it, the next reconcile
  // un-settled it: a user-grade write and a cloud push on every run, and in
  // between the bank view listed it as Not in bank while the carried-forward
  // list had dropped it. A row with an explicit bankStatus is now skipped.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  let s = null;
  try {
    localStorage.clear();
    s = new TransactionStore();
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    s.addTransaction("2026-09-20", { amount: 1000, type: "balance", description: "Ending Balance" });
    s.addRecurringTransaction({ id: "pounce", startDate: "2026-09-21", amount: 75, type: "expense",
      description: "Pounce", recurrence: "weekly", settled: true });
    s.addRecurringTransaction({ id: "hold", startDate: "2026-09-15", amount: 30, type: "expense",
      description: "Holdco", recurrence: "weekly", settled: true });
    s.addRecurringTransaction({ id: "plain", startDate: "2026-09-15", amount: 20, type: "expense",
      description: "Plain", recurrence: "weekly", settled: false });
    s.addTransaction("2026-09-24", { amount: 12, type: "expense", description: "Coffee", settled: true });
    rm.applyRecurringTransactions(2026, 8);
    let writes = 0;
    const br = new BankReconcileUI(s, rm, () => { writes++; }, () => {});
    br._renderReport = () => {};
    const bank = (date, signed, description, pending) =>
      ({ date, postedDate: date, signed, description, pending, matched: false });
    // No line for the 9/21 Pounce (its 9/28 sibling posted); Holdco's 9/22 is a hold.
    const rows = [
      bank("2026-09-21", -3.5, "PARKING", false),
      bank("2026-09-22", -30, "HOLDCO", true),
      bank("2026-09-24", -12, "COFFEE", false),
      bank("2026-09-28", -75, "POUNCE", false),
    ];
    const occ = (d, id) => s.getTransactions()[d].find((t) => t.recurringId === id);
    for (let cycle = 0; cycle < 3; cycle++) {
      br._run(rows);
      // What every updateUI does, twice (before and after the calendar render).
      const settledSome = s.autoSettleExpiredRecurring();
      s.autoSettleExpiredRecurring();
      cs.invalidateCache();
      const p = occ("2026-09-21", "pounce");
      assert.strictEqual(p.bankStatus, "expected", `cycle ${cycle}: stamped Not in bank`);
      assert.strictEqual(p.settled, false, `cycle ${cycle}: Not in bank stays unsettled through a render`);
      const h = occ("2026-09-22", "hold");
      assert.strictEqual(h.bankStatus, "pending", `cycle ${cycle}: stamped Pending`);
      assert.strictEqual(h.settled, false, `cycle ${cycle}: a Pending hold stays unsettled through a render`);
      const carried = cs.getCarriedUnsettledList("2026-09-29").map((u) => u.transaction.description);
      assert.ok(carried.includes("Pounce") && carried.includes("Holdco"),
        `cycle ${cycle}: both carry forward (carried: ${carried})`);
      const view = cs.getBankView("2026-09-29");
      assert.ok(view.expected.some((e) => e.description === "Pounce"), "the bank view agrees: Not in bank");
      if (cycle > 0) assert.strictEqual(settledSome, false, `cycle ${cycle}: the sweep had nothing to do`);
    }
    assert.strictEqual(writes, 1, `only the first reconcile writes (${writes} writes over 3 runs)`);
    // An unsettled occurrence with NO stamp is still settled by the sweep once
    // a later one has arrived — unchanged behaviour.
    assert.strictEqual(occ("2026-09-15", "plain").settled, true, "an unstamped past occurrence still auto-settles");
    assert.strictEqual(occ("2026-09-29", "plain").settled, false, "today's occurrence has no later sibling yet");
    console.log("✅ Reconcile → render → reconcile is a no-op on a Not-in-bank or Pending recurring row");
  } finally {
    global.Date = RealDate;
    if (s) s.cancelPendingSave();
  }
}

console.log("TEST 147: An Entry Missing From The Bank Blocks The All-Clear");
{
  // The stamp marks every in-window entry the statement lacks Not in bank,
  // which unsettles it, and the re-run then files it under appOnlyExpected
  // (TEST 125 keeps that filing). needsAttention never counted that list, so
  // an accidental duplicate that used to "need attention" produced
  // "Everything reconciles" while the app sat $25 below the bank. The real
  // _renderReport is driven here against a stand-in container, so the count
  // and the banner are read exactly as the user sees them.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const prevGetById = global.document.getElementById;
  const stores = [];
  try {
    const container = { innerHTML: "", querySelectorAll: () => [] };
    global.document.getElementById = (id) =>
      id === "bankReconcileReport" ? container : prevGetById(id);
    const bank = (date, signed, description, pending = false) =>
      ({ date, postedDate: date, signed, description, pending, matched: false });
    const reconcile = (entries, rows) => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      s.addTransaction("2026-09-25", { amount: 500, type: "balance", description: "Ending Balance" });
      entries.forEach(([d, t]) => s.addTransaction(d, t));
      const br = new BankReconcileUI(s, rm, () => {}, () => {});
      container.innerHTML = "";
      br._run(rows);
      const html = container.innerHTML;
      const m = html.match(/(\d+) needs? attention/);
      return { br, html, count: m ? Number(m[1]) : null, allClear: html.includes("bank-reconcile-allclear") };
    };
    const walmart = ["2026-09-26", { amount: 25, type: "expense", description: "Walmart", settled: true }];
    const coffee = ["2026-09-27", { amount: 10, type: "expense", description: "Coffee", settled: true }];
    const rows = [bank("2026-09-26", -25, "WAL-MART #1"), bank("2026-09-27", -10, "COFFEE")];

    // Walmart entered twice; the statement has one. The spare is stamped Not
    // in bank and filed under appOnlyExpected — and it needs attention.
    const dup = reconcile([walmart, walmart, coffee], rows);
    assert.strictEqual(dup.br.result.appOnlyExpected.length, 1, "the duplicate is filed as Not in bank");
    assert.strictEqual(dup.br.result.appOnlyUnmatched.length, 0);
    assert.strictEqual(dup.count, 1, `the duplicate needs attention (report said ${dup.count})`);
    assert.ok(!dup.allClear, "no all-clear banner while an entry is missing from the bank");

    // An unsettled entry the bank has no line for at all counts the same way.
    const gift = reconcile([walmart, coffee,
      ["2026-09-27", { amount: 40, type: "expense", description: "Gift", settled: false }]], rows);
    assert.strictEqual(gift.count, 1);
    assert.ok(!gift.allClear);

    // Everything matched, a hold matching an unsettled entry (appPendingAtBank)
    // and an entry after the statement's last line do not count: all clear.
    const clean = reconcile([walmart, coffee,
      ["2026-09-27", { amount: 7, type: "expense", description: "Parking", settled: false }],
      ["2026-09-29", { amount: 12, type: "expense", description: "Lunch", settled: true }]],
      [...rows, bank("2026-09-27", -7, "PARKING", true)]);
    assert.strictEqual(clean.br.result.appPendingAtBank.length, 1);
    assert.strictEqual(clean.count, 0, `a clean statement needs nothing (report said ${clean.count})`);
    assert.ok(clean.allClear, "the all-clear banner still shows when everything reconciles");
    console.log("✅ Not-in-bank entries count toward needs attention; a clean statement still reads all clear");
  } finally {
    global.Date = RealDate;
    global.document.getElementById = prevGetById;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 148: A Hold Pending Before The Ending Balance Stays Out Of Available");
{
  // An Ending Balance is the bank's LEDGER balance, which a hold has not left
  // yet. getBankView counted pending rows only after the anchor, so entering
  // the ledger figure while a hold was still pending put the hold's money
  // back into "available" (real data: 1048.57 shown, 947.46 at the bank).
  // Display-only fix: an EXPLICIT pending stamp on/before the anchor comes off
  // available and is itemized; the walk, the carried list and the month seed
  // still treat the anchor as having absorbed it. Reconcile now stamps a hold
  // explicitly even when the entry already read "pending" by default.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const stores = [];
  try {
    const fresh = () => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      return { s, rm, cs: new CalculationService(s, rm) };
    };
    const at = (s, d, desc) => s.getTransactions()[d].findIndex((t) => t.description === desc);
    const identity = (cs, ds) => {
      const v = cs.getBankView(ds);
      const b = cs.getDayBalanceBreakdown(ds);
      const excl = b.balanceExcludingAllocations !== null ? b.balanceExcludingAllocations : b.balance;
      assert.strictEqual(cs.roundToCents(v.posted + v.pendingNet + v.heldBeforeAnchorNet), v.available,
        `${ds}: available = posted + pendingNet + heldBeforeAnchorNet`);
      assert.strictEqual(cs.roundToCents(v.available + v.expectedNet - v.heldBeforeAnchorNet), excl,
        `${ds}: available + expectedNet - heldBeforeAnchorNet = balanceExcludingAllocations`);
      return v;
    };

    // Synthetic: a $100 hold stamped Pending, then the ledger balance entered.
    {
      const { s, cs } = fresh();
      s.addTransaction("2026-09-25", { amount: 1000, type: "balance", description: "Ending Balance" });
      s.addTransaction("2026-09-27", { amount: 100, type: "expense", description: "Storage", settled: true });
      s.addTransaction("2026-09-27", { amount: 30, type: "expense", description: "Old unsettled", settled: false });
      s.addTransaction("2026-09-29", { amount: 20, type: "expense", description: "Gas", settled: false, bankStatus: "expected" });
      s.setTransactionBankStatus("2026-09-27", at(s, "2026-09-27", "Storage"), "pending");
      cs.invalidateCache();
      let v = cs.getBankView("2026-09-29");
      assert.deepStrictEqual([v.posted, v.available], [1000, 870]);
      // The ledger still reads 1000 (the hold has not posted). An unstamped
      // unsettled row before it is one the anchor reconciled.
      s.addTransaction("2026-09-28", { amount: 1000, type: "balance", description: "Ending Balance" });
      cs.invalidateCache();
      v = cs.getBankView("2026-09-29");
      assert.strictEqual(v.anchorDate, "2026-09-28");
      assert.strictEqual(v.posted, 1000);
      assert.strictEqual(v.available, 900, `the hold stays out of available (got ${v.available})`);
      v = identity(cs, "2026-09-29");
      assert.strictEqual(v.heldBeforeAnchorNet, -100);
      assert.deepStrictEqual(v.heldBeforeAnchor.map((h) => [h.date, h.description, h.signed]),
        [["2026-09-27", "Storage", -100]]);
      identity(cs, "2026-09-28");
      // Display-only: the walk and the carried list are untouched.
      assert.strictEqual(cs.getRunningBalanceForDate("2026-09-29"), 980, "projection: anchor 1000 - Gas 20");
      assert.deepStrictEqual(cs.getCarriedUnsettledList("2026-09-30").map((u) => u.transaction.description), ["Gas"],
        "the anchor still absorbs the hold for the carried list");
      // Marking it settled by hand (the day detail's toggle, pre-anchor)
      // releases it.
      s.setTransactionSettled("2026-09-27", at(s, "2026-09-27", "Storage"), true);
      cs.invalidateCache();
      v = identity(cs, "2026-09-29");
      assert.deepStrictEqual([v.available, v.heldBeforeAnchor.length], [1000, 0]);
    }

    // Reconcile: a hold matched to an entry that already read "pending" by
    // default is stamped explicitly, so the next Ending Balance keeps it held.
    {
      const { s, rm, cs } = fresh();
      s.addTransaction("2026-09-25", { amount: 500, type: "balance", description: "Ending Balance" });
      s.addRecurringTransaction({ id: "stor", startDate: "2026-08-28", amount: 101.11, type: "expense",
        description: "Extra Space Storage", recurrence: "monthly", settled: false });
      s.addTransaction("2026-09-27", { amount: 9, type: "expense", description: "Coffee", settled: true });
      rm.applyRecurringTransactions(2026, 8);
      let writes = 0;
      const br = new BankReconcileUI(s, rm, () => { writes++; }, () => {});
      br._renderReport = () => {};
      const rows = [
        { date: "2026-09-27", postedDate: "2026-09-27", signed: -9, description: "COFFEE", pending: false, matched: false },
        { date: "2026-09-28", postedDate: "2026-09-28", signed: -101.11, description: "EXTRA SPACE", pending: true, matched: false },
      ];
      br._run(rows);
      const hold = () => s.getTransactions()["2026-09-28"].find((t) => t.recurringId === "stor");
      assert.strictEqual(hold().bankStatus, "pending", "the hold is stamped explicitly");
      assert.strictEqual(hold().settled, false);
      const before = writes;
      br._run(rows);
      assert.strictEqual(writes, before, "a re-run is a no-op");
      cs.invalidateCache();
      assert.strictEqual(cs.getBankView("2026-09-29").available, 389.89);
      s.addTransaction("2026-09-29", { amount: 491, type: "balance", description: "Ending Balance" });
      cs.invalidateCache();
      const v = identity(cs, "2026-09-29");
      assert.deepStrictEqual([v.posted, v.available], [491, 389.89],
        "the ledger balance entered with the hold still pending");
    }
    console.log("✅ Explicit holds before the Ending Balance come off available, itemized; the walk is unchanged");
  } finally {
    global.Date = RealDate;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 149: Semi-Monthly Days That Share A February Date Are Refused");
{
  // "The 28th and Last day" lands both halves on Feb 28 in a 28-day
  // February: they share an occurrence key, one is dropped, and
  // countOccurrencesBefore still counts two. Both forms that let the user pick
  // the days now refuse such a pair (and two equal days, the same collapse in
  // every month). A pair already stored — imported, or saved before the rule —
  // is left alone, and editing a debt refuses it only once the days change.
  const assert = require("assert");
  const RealDate = Date;
  const FIXED = new RealDate(2026, 8, 29, 12, 0, 0);
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(FIXED.getTime()); else super(...a); }
    static now() { return FIXED.getTime(); }
  }
  global.Date = FrozenDate;
  const prevFields = global.__domFields;
  const realNotify = Utils.showNotification;
  const errors = [];
  Utils.showNotification = (message, type) => { if (type === "error") errors.push(message); };
  const stores = [];
  try {
    const err = (days, last) => RecurringTransactionManager.semiMonthlyDaysError(
      { recurrence: "semi-monthly", semiMonthlyDays: days, semiMonthlyLastDay: last });
    assert.ok(err([28, 31], true), "28th + Last day");
    assert.ok(err([28, 31], false), "a stored 31 is Last day too");
    assert.ok(err([15, 15], false) && err([28, 28], false), "equal days");
    assert.ok(/Last day/.test(err([28, 31], true)), "the message names the collision");
    assert.strictEqual(err([27, 31], true), null);
    assert.strictEqual(err([1, 15], false), null);
    assert.strictEqual(err([20, 5], false), null, "a reversed pair is fine");
    assert.strictEqual(RecurringTransactionManager.semiMonthlyDaysError(
      { recurrence: "monthly", semiMonthlyDays: [28, 31], semiMonthlyLastDay: true }), null);
    // The rule is exactly "both halves land on one date in Feb 2027".
    for (let a = 1; a <= 28; a++) {
      for (const b of [...Array.from({ length: 28 }, (_, i) => i + 1), "last"]) {
        localStorage.clear();
        const s = new TransactionStore();
        s.resetData();
        const rm = new RecurringTransactionManager(s);
        const last = b === "last";
        const rt = { id: "S", startDate: "2027-01-01", amount: 1, type: "income", description: "x",
          recurrence: "semi-monthly", semiMonthlyDays: [a, last ? 31 : b], semiMonthlyLastDay: last };
        s.addRecurringTransaction(rt);
        rm.applyRecurringTransactions(2027, 1);
        let count = 0;
        Object.keys(s.getTransactions()).forEach((d) => {
          if (d.startsWith("2027-02")) count += s.getTransactions()[d].filter((t) => t.recurringId === "S").length;
        });
        assert.strictEqual(!!err(rt.semiMonthlyDays, last), count < 2,
          `[${a}, ${b}]: refused iff Feb 2027 pays once (paid ${count})`);
        s.cancelPendingSave();
      }
    }

    // The add-transaction form.
    const addForm = (first, second) => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const ui = Object.create(TransactionUI.prototype);
      ui.store = s;
      ui.recurringManager = new RecurringTransactionManager(s);
      global.__domFields = {
        transactionDate: "2026-10-01", transactionAmount: "500", transactionType: "income",
        transactionDescription: "Paycheck", transactionRecurrence: "semi-monthly",
        advancedRecurrenceOptions: "", semiMonthlyFirstDay: first, semiMonthlySecondDay: second,
      };
      errors.length = 0;
      // Past validation the handler resets form fields this stub does not
      // have and logs the TypeError it catches; the series is saved by then.
      const realConsoleError = console.error;
      console.error = () => {};
      let saved;
      try { saved = ui.addTransaction(); } finally { console.error = realConsoleError; }
      const refusal = errors.find((m) => /same date/.test(m)) || null;
      return { saved, defs: s.getRecurringTransactions().length, error: refusal };
    };
    let r = addForm("28", "last");
    assert.strictEqual(r.defs, 0, "the add form refuses 28th + Last day");
    assert.strictEqual(r.saved, false);
    assert.ok(r.error && /Last day/.test(r.error), `a clear message (got ${r.error})`);
    r = addForm("12", "12");
    assert.strictEqual(r.defs, 0, "the add form refuses two equal days");
    r = addForm("27", "last");
    assert.strictEqual(r.defs, 1, "27th + Last day is saved");
    assert.strictEqual(r.error, null);

    // The debt form: new, edited, and a legacy pair left alone.
    const debtForm = (s, editingDebtId, first, second, balance = "900") => {
      const ui = Object.create(DebtSnowballUI.prototype);
      ui.store = s;
      ui.recurringManager = new RecurringTransactionManager(s);
      ui.editingDebtId = editingDebtId;
      ui.convertingFromRecurringId = null;
      ui.debtNameInput = { value: "Card" };
      ui.debtBalanceInput = { value: balance };
      ui.debtMinPaymentInput = { value: "50" };
      ui.debtRecurrenceInput = { value: "semi-monthly" };
      ui.debtStartDateInput = { value: "2026-10-01" };
      ui.debtDueDayInput = { value: "1" };
      ui.debtDueDayPatternInput = { value: "" };
      ui.debtInterestInput = { value: "0" };
      ui.hideDebtForm = () => {};
      ui.refresh = () => {};
      ui.onUpdate = () => {};
      global.__domFields = { debtSemiMonthlyFirstDay: first, debtSemiMonthlySecondDay: second };
      errors.length = 0;
      ui.saveDebt();
      return errors[0] || null;
    };
    localStorage.clear();
    const ds = new TransactionStore();
    ds.resetData();
    stores.push(ds);
    assert.ok(debtForm(ds, null, "28", "last"), "a new debt on 28th + Last day is refused");
    assert.strictEqual(ds.getDebts().length, 0);
    assert.strictEqual(debtForm(ds, null, "15", "last"), null);
    assert.strictEqual(ds.getDebts().length, 1);
    const debtId = ds.getDebts()[0].id;
    assert.ok(debtForm(ds, debtId, "28", "last"), "editing the days onto 28th + Last day is refused");
    assert.deepStrictEqual(ds.getDebts()[0].semiMonthlyDays, [15, 31]);
    // A pair stored before the rule (here: imported) is left alone, and an
    // unrelated edit of that debt still saves.
    const exported = JSON.parse(JSON.stringify(ds.exportData()));
    exported.debts[0].semiMonthlyDays = [28, 31];
    exported.debts[0].semiMonthlyLastDay = true;
    ds.importData(exported);
    assert.deepStrictEqual(ds.getDebts()[0].semiMonthlyDays, [28, 31], "an imported pair is kept");
    assert.strictEqual(debtForm(ds, debtId, "28", "last", "850"), null, "an unrelated edit is not blocked");
    assert.strictEqual(ds.getDebts()[0].balance, 850);
    console.log("✅ Both forms refuse a semi-monthly pair that shares a February date; stored pairs are left alone");
  } finally {
    global.Date = RealDate;
    global.__domFields = prevFields;
    Utils.showNotification = realNotify;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// Shared by TESTs 150-155: a clock that each test can move.
function __balanceAsOfClock() {
  const RealDate = Date;
  const clock = { now: null };
  class FrozenDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(clock.now.getTime()); else super(...a); }
    static now() { return clock.now.getTime(); }
  }
  return {
    RealDate,
    at(y, m0, d) { clock.now = new RealDate(y, m0, d, 12, 0, 0); global.Date = FrozenDate; },
    restore() { global.Date = RealDate; },
  };
}

console.log("TEST 150: A Month's Interest No Longer Vanishes At Month End");
{
  // D9 of the 2026-09-29 audit (probe p11). The projection charged the current
  // month's interest on its first day (tomorrow) and the snapshot never kept
  // interest for a month once it was past, so moving from Sep 29 to Sep 30 —
  // no data change at all — took September's interest off every plan figure:
  // the Jan 1 payoff went from $5,230.08 to $5,117.02. A debt's balance now has
  // a date (balanceAsOf), and its interest posts from the day after it, on the
  // same days in the snapshot and the projection, so "today" moving changes
  // nothing. A debt saved before the field is stamped with the day its
  // interest started (interestFrom) the first time it is seen, which keeps
  // that day's figures and then holds them.
  const assert = require("assert");
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    // Probe p11's data. `fresh` builds it on today's clock; otherwise the
    // store loads whatever the previous day saved.
    const figures = (y, m0, d, debtFields, { fresh = true, keep = false } = {}) => {
      clock.at(y, m0, d);
      let s;
      if (fresh) {
        localStorage.clear();
        s = new TransactionStore();
        s.resetData();
      } else {
        s = new TransactionStore();
      }
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      const ui = new DebtSnowballUI(s, rm, () => {}, cs);
      if (fresh) {
        s.addTransaction("2026-09-01", { amount: 1000, type: "balance", description: "Ending Balance" });
        s.addRecurringTransaction({ startDate: "2026-10-01", amount: 1500, type: "income", description: "Pay", recurrence: "monthly" });
        s.setDebtSnowballSettings({ dailyFloor: 500, extraPaymentStartMonth: "", autoGenerate: true });
        const id = s.addDebt({ id: "card", recurrence: "monthly", interestRate: 24.99, dueLastDay: false,
          name: "Card", balance: 5000, minPayment: 100, dueDay: 15, dueStartDate: "2026-10-15", ...debtFields });
        ui.ensureMinimumPaymentRecurring(s.getDebts().find((x) => x.id === id));
      }
      for (let r = 0; r < 3; r++) {
        rm.applyRecurringTransactions(y, m0);
        ui.ensureSnowballPaymentsForHorizon(y, m0);
        cs.updateMonthlyBalances(new Date(y, m0, 1));
      }
      const p = ui.calculateSnowballProjection(y, m0, true);
      const pay = p.payoffByDebtId.card;
      const mk = `${pay.year}-${String(pay.month + 1).padStart(2, "0")}`;
      const result = {
        payoff: `${pay.year}-${pay.month + 1}-${pay.day}`,
        lump: p.monthTargets[mk].lumpSumPaidByDebtId.card,
        dec1: ui.getHistoricalDebtSnapshot(new Date(2026, 11, 1)).remainingByDebtId.card,
      };
      if (keep) s.saveData(false);
      s.cancelPendingSave();
      return result;
    };
    const SEP29 = { payoff: "2027-1-1", lump: 5230.08, dec1: 5116.83 };

    // (a) A debt saved before the field: its first day reads exactly what it
    //     always did (these are the pre-change figures)...
    assert.deepStrictEqual(figures(2026, 8, 29, {}, { keep: true }), SEP29);
    // (b) ...and the next day, loaded from what the first day saved, the same
    //     — the stamp holds September's interest across the month end.
    assert.deepStrictEqual(figures(2026, 8, 30, {}, { fresh: false }), SEP29,
      "a legacy debt keeps September's interest on Sep 30");
    // (c) A dated balance reads the same on every day after its date.
    for (const [m0, d] of [[8, 29], [8, 30], [9, 1], [9, 16]]) {
      assert.deepStrictEqual(figures(2026, m0, d, { balanceAsOf: "2026-09-29" }), SEP29,
        `balance as of Sep 29, viewed 2026-${m0 + 1}-${d}`);
    }
    // (d) So does one dated mid-month: September's interest posts once, on
    //     Sep 16, whether today is before or after the month end.
    for (const [m0, d] of [[8, 20], [8, 29], [8, 30], [9, 1]]) {
      assert.deepStrictEqual(figures(2026, m0, d, { balanceAsOf: "2026-09-15" }), SEP29,
        `balance as of Sep 15, viewed 2026-${m0 + 1}-${d}`);
    }
    console.log("✅ The same data gives the same payoff and remaining on either side of a month end");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 151: A Dated Balance Counts Only The Payments After Its Date");
{
  // The typed balance is the balance at the END of balanceAsOf's day, so the
  // snapshot takes off only debt payments and infusions dated after it, and
  // accrues interest from the next day. A cutoff before the date reads the
  // balance as it stood then: the payments made in between are added back.
  // The projection seeds from the snapshot, so its forward figures follow.
  const assert = require("assert");
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 8, 20);
    const make = () => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      const ui = new DebtSnowballUI(s, rm, () => {}, cs);
      s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      return { s, rm, cs, ui };
    };
    const summary = (c, ds) => {
      const x = c.ui.getDebtSummaries(Utils.parseDateString(ds))[0];
      return [x.paid, x.remaining];
    };

    // (a) $100 on the 5th since June; balance $1,000 as of Aug 10. Of the
    //     four past payments only Sep 5 comes off it.
    {
      const c = make();
      const id = c.s.addDebt({ name: "Loan", balance: 1000, balanceAsOf: "2026-08-10", minPayment: 100,
        recurrence: "monthly", dueDay: 5, dueStartDate: "2026-06-05", interestRate: 0 });
      c.ui.ensureMinimumPaymentRecurring(c.s.getDebts().find((x) => x.id === id));
      assert.deepStrictEqual(summary(c, "2026-09-21"), [100, 900], "only the payment after Aug 10");
      assert.deepStrictEqual(summary(c, "2026-08-11"), [0, 1000], "the balance on its own date");
      assert.deepStrictEqual(summary(c, "2026-08-06"), [0, 1000], "after Aug 5: nothing between it and Aug 10");
      assert.deepStrictEqual(summary(c, "2026-07-06"), [0, 1100], "before Aug 5 the Aug 5 payment is added back");
      // The day-detail "Remaining" on the Sep 5 payment reads the snapshot
      // through that day.
      assert.strictEqual(c.ui.getHistoricalDebtSnapshot(new Date(2026, 8, 6)).remainingByDebtId[id], 900);
      // The same debt with no date (saved before the field) still subtracts
      // every payment since its first due date.
      c.s.updateDebt(id, { balanceAsOf: null });
      assert.deepStrictEqual(summary(c, "2026-09-21"), [400, 600], "legacy: every payment");
    }

    // (b) With interest (12%/yr = 1%/mo): August's posts Aug 11, September's
    //     Sep 1, before that day's payment; the projection carries on from
    //     there on the same days, and the snapshot agrees with it.
    {
      const c = make();
      const id = c.s.addDebt({ name: "Loan", balance: 1000, balanceAsOf: "2026-08-10", minPayment: 100,
        recurrence: "monthly", dueDay: 5, dueStartDate: "2026-06-05", interestRate: 12 });
      c.ui.ensureMinimumPaymentRecurring(c.s.getDebts().find((x) => x.id === id));
      // 1000 -> 1010 (Aug 11) -> 1020.10 (Sep 1) -> 920.10 (Sep 5)
      assert.deepStrictEqual(summary(c, "2026-09-21"), [100, 920.1]);
      assert.deepStrictEqual(summary(c, "2026-08-11"), [0, 1000], "interest starts the day after the date");
      assert.deepStrictEqual(summary(c, "2026-08-12"), [0, 1010]);
      // 920.10 -> 929.30 (Oct 1) -> 829.30 (Oct 5)
      const october = c.ui.calculateSnowballProjection(2026, 9, false).viewBalances[id];
      assert.strictEqual(october, 829.3, "the projection seeds from the dated balance");
      c.rm.applyRecurringTransactions(2026, 9);
      assert.strictEqual(c.ui.getHistoricalDebtSnapshot(new Date(2026, 10, 1)).remainingByDebtId[id], october,
        "the snapshot of October agrees with the projection");
    }

    // (c) Infusions: one dated on/before a debt's balance date is already in
    //     that balance — an untargeted one goes to the other debts, a targeted
    //     one is not applied at all — and a later one applies as usual.
    {
      const c = make();
      const x = c.s.addDebt({ id: "X", name: "X", balance: 300, balanceAsOf: "2026-08-10", minPayment: 0,
        recurrence: "monthly", dueDay: 1, dueStartDate: "2026-06-01", interestRate: 0 });
      const y = c.s.addDebt({ id: "Y", name: "Y", balance: 600, minPayment: 0,
        recurrence: "monthly", dueDay: 1, dueStartDate: "2026-06-01", interestRate: 0 });
      c.s.addCashInfusion({ id: "i1", name: "a", amount: 200, date: "2026-08-01", targetDebtId: null });
      c.s.addCashInfusion({ id: "i2", name: "b", amount: 100, date: "2026-08-05", targetDebtId: x });
      c.s.addCashInfusion({ id: "i3", name: "c", amount: 50, date: "2026-09-10", targetDebtId: null });
      const rem = c.ui.getHistoricalDebtSnapshot(new Date(2026, 8, 21)).remainingByDebtId;
      assert.deepStrictEqual([rem[x], rem[y]], [250, 400]);
      assert.deepStrictEqual(c.ui.calculateInfusionAllocations(), {
        i1: { Y: 200 }, i2: {}, i3: { X: 50 },
      });
    }

    // (d) A date after today (a device with a skewed clock; the form refuses
    //     one) reads as today: nothing so far comes off, the future does.
    {
      const c = make();
      c.s.importData({ ...c.s.exportData(), debts: [{ id: "Z", name: "Z", balance: 800, balanceAsOf: "2026-12-01",
        minPayment: 100, recurrence: "monthly", dueDay: 5, dueStartDate: "2026-06-05", interestRate: 0 }] });
      c.ui.ensureMinimumPaymentRecurring(c.s.getDebts()[0]);
      assert.strictEqual(c.s.getDebts()[0].balanceAsOf, "2026-12-01", "stored as given");
      assert.deepStrictEqual(summary(c, "2026-09-21"), [0, 800]);
      assert.strictEqual(c.ui.calculateSnowballProjection(2026, 9, false).viewBalances.Z, 700);
    }
    console.log("✅ A dated balance takes off only later payments and infusions, and accrues from the next day");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 152: Convert To Debt Dates The Balance It Asks For");
{
  // The convert form asks for TODAY's balance and makes the series' next
  // payment the debt's first. So the balance is dated today — or yesterday
  // when that first payment is due today, so today's payment still comes off
  // it (the old series keeps every earlier payment as plain history). Typing
  // the balance does not move the date to today.
  const assert = require("assert");
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 8, 29);
    const convert = (series, balance) => {
      localStorage.clear();
      const s = new TransactionStore();
      s.resetData();
      stores.push(s);
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      const ui = new DebtSnowballUI(s, rm, () => {}, cs);
      const input = (value) => ({ value, focus() {}, style: {} });
      Object.assign(ui, {
        debtForm: { style: {} }, debtFormTitle: null,
        debtNameInput: input(""), debtBalanceInput: input(""), debtBalanceAsOfInput: input(""),
        debtMinPaymentInput: input(""), debtRecurrenceInput: input("monthly"), debtStartDateInput: input(""),
        debtDueDayInput: input("1"), debtDueDayPatternInput: null, debtInterestInput: input(""),
        debtPayoffPriorityInput: input(""), debtAdvancedOptions: null,
      });
      ui.populateDebtAdvancedOptions = () => {};
      ui.showView = () => {};
      ui.refresh = () => {};
      ui.onUpdate = () => {};
      s.addTransaction("2026-09-01", { amount: 2000, type: "balance", description: "Ending Balance" });
      s.setDebtSnowballSettings({ dailyFloor: 1e9, extraPaymentStartMonth: "", autoGenerate: false });
      const rtId = s.addRecurringTransaction({ type: "expense", description: "Car Loan", ...series });
      ui.showDebtFormFromRecurring(s.getRecurringTransactions().find((r) => r.id === rtId));
      const shown = ui.debtBalanceAsOfInput.value;
      ui.debtBalanceInput.value = String(balance);
      const afterTyping = ui._expectedBalanceAsOf(balance);
      ui.saveDebt();
      const debt = s.getDebts()[0];
      return { s, ui, debt, shown, afterTyping };
    };

    // (a) The next payment is Oct 5: the balance is today's.
    {
      const c = convert({ startDate: "2025-10-05", amount: 300, recurrence: "monthly" }, 4000);
      assert.strictEqual(c.shown, "2026-09-29");
      assert.strictEqual(c.afterTyping, "2026-09-29");
      assert.strictEqual(c.debt.balanceAsOf, "2026-09-29");
      assert.strictEqual(c.debt.interestFrom, null);
      assert.strictEqual(c.ui.getDebtSummaries(new Date(2026, 8, 30))[0].remaining, 4000);
      const payoff = c.ui.calculateSnowballProjection(2026, 8, false).payoffByDebtId[c.debt.id];
      assert.deepStrictEqual([payoff.year, payoff.month], [2027, 10], "fourteen payments, Oct 2026 - Nov 2027");
    }
    // (b) The next payment is today: the balance is yesterday's, so today's
    //     $300 comes off it, and typing the balance keeps that date.
    {
      const c = convert({ startDate: "2026-03-29", amount: 300, recurrence: "monthly" }, 4000);
      assert.strictEqual(c.debt.dueStartDate, "2026-09-29");
      assert.strictEqual(c.shown, "2026-09-28");
      assert.strictEqual(c.afterTyping, "2026-09-28", "typing the balance does not re-stamp it to today");
      assert.strictEqual(c.debt.balanceAsOf, "2026-09-28");
      assert.deepStrictEqual(
        (({ paid, remaining }) => [paid, remaining])(c.ui.getDebtSummaries(new Date(2026, 8, 30))[0]),
        [300, 3700], "today's payment comes off the balance");
    }
    console.log("✅ Convert to Debt dates the typed balance today, or yesterday when the first payment is today");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 153: A Debt Saved Before balanceAsOf Reads Exactly As Before");
{
  // The user's real debts have no balanceAsOf. They keep their meaning — the
  // balance before every recorded payment — and are stamped once with the day
  // the old model accrued interest from (tomorrow), so nothing they show moves
  // on the day this ships. Every figure below was produced by the previous
  // build (b5a4b29) on this exact dataset: payments since June, a skipped
  // minimum, targeted and untargeted infusions on both sides of today.
  const assert = require("assert");
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 8, 30);
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    stores.push(s);
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, cs);
    s.addTransaction("2026-06-01", { amount: 3000, type: "balance", description: "Ending Balance" });
    s.addRecurringTransaction({ startDate: "2026-06-03", amount: 1400, type: "income", description: "Pay", recurrence: "monthly" });
    s.addRecurringTransaction({ startDate: "2026-06-10", amount: 600, type: "expense", description: "Rent", recurrence: "monthly" });
    s.setDebtSnowballSettings({ dailyFloor: 800, extraPaymentStartMonth: "", autoGenerate: true });
    const add = (fields) => {
      const id = s.addDebt({ recurrence: "monthly", dueLastDay: false, ...fields });
      ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === id));
      return id;
    };
    const a = add({ id: "legA", name: "Card A", balance: 2400, minPayment: 90, dueDay: 12, dueStartDate: "2026-06-12", interestRate: 21.5 });
    const b = add({ id: "legB", name: "Loan B", balance: 5200, minPayment: 160, dueDay: 25, dueStartDate: "2026-05-25", interestRate: 7.25 });
    s.addCashInfusion({ id: "infPastT", name: "Refund", amount: 300, date: "2026-07-20", targetDebtId: b });
    s.addCashInfusion({ id: "infPastA", name: "Gift", amount: 150, date: "2026-08-15", targetDebtId: null });
    s.addCashInfusion({ id: "infNext", name: "Bonus", amount: 700, date: "2026-11-20", targetDebtId: null });
    rm.applyRecurringTransactions(2026, 7);
    rm.toggleSkipTransaction("2026-08-12", s.getDebts().find((d) => d.id === a).minRecurringId);
    for (let r = 0; r < 3; r++) {
      rm.applyRecurringTransactions(2026, 8);
      ui.ensureSnowballPaymentsForHorizon(2026, 8);
      cs.updateMonthlyBalances(new Date(2026, 8, 1));
    }
    assert.deepStrictEqual(s.getDebts().map((d) => [d.balanceAsOf, d.interestFrom]),
      [[null, "2026-10-01"], [null, "2026-10-01"]], "stamped with tomorrow, no balance date");

    const got = { summaries: {}, proj: {}, inline: {} };
    for (const c of ["2026-06-01", "2026-07-13", "2026-09-01", "2026-10-01", "2026-11-15", "2027-01-01"]) {
      got.summaries[c] = ui.getDebtSummaries(Utils.parseDateString(c)).map((x) => [x.debt.id, x.paid, x.remaining]);
    }
    for (const [vy, vm] of [[2026, 8], [2026, 10], [2027, 1]]) {
      const p = ui.calculateSnowballProjection(vy, vm, true);
      got.proj[`${vy}-${vm}`] = { view: p.viewBalances, pay: Object.fromEntries(Object.entries(p.payoffByDebtId).map(([k, q]) => {
        const mk = `${q.year}-${String(q.month + 1).padStart(2, "0")}`;
        return [k, [q.year, q.month, q.day, p.monthTargets[mk] ? p.monthTargets[mk].lumpSumPaidByDebtId[k] : null]];
      })) };
      if (vm === 8) got.infusions = ui.calculateInfusionAllocations(p);
    }
    for (const d of ["2026-08-25", "2026-09-12", "2026-10-12", "2026-10-25"]) {
      const c = Utils.parseDateString(d);
      c.setDate(c.getDate() + 1);
      got.inline[d] = ui.getHistoricalDebtSnapshot(c).remainingByDebtId;
    }
    got.min30 = cs.calculateMinimum();
    const pay = { legA: [2026, 9, 1, 2015.48], legB: [2026, 10, 20, 3288.72] };
    assert.deepStrictEqual(got, {
      summaries: {
        "2026-06-01": [["legA", 0, 2400], ["legB", 160, 5040]],
        "2026-07-13": [["legA", 180, 2220], ["legB", 320, 4880]],
        "2026-09-01": [["legA", 330, 2070], ["legB", 940, 4260]],
        "2026-10-01": [["legA", 420, 1980], ["legB", 1100, 4100]],
        "2026-11-15": [["legA", 2435.48, 0], ["legB", 1260, 3988.72]],
        "2027-01-01": [["legA", 2435.48, 0], ["legB", 5248.72, 0]],
      },
      proj: {
        "2026-8": { view: { legA: 1980, legB: 4100 }, pay },
        "2026-10": { view: { legA: 0, legB: 0 }, pay },
        "2027-1": { view: { legA: 0, legB: 0 }, pay },
      },
      inline: {
        "2026-08-25": { legA: 2070, legB: 4260 },
        "2026-09-12": { legA: 1980, legB: 4260 },
        "2026-10-12": { legA: 0, legB: 4124.77 },
        "2026-10-25": { legA: 0, legB: 3964.77 },
      },
      infusions: { infPastT: { legB: 300 }, infPastA: { legA: 150 }, infNext: { legB: 700 } },
      min30: 3274.52,
    }, "every figure matches the previous build");

    // The stamp is made ONCE: loadData persists it, dated, and a later load
    // (or an import of a copy nobody stamped) keeps it.
    const legacy = { id: "old", name: "Old", balance: 900, minPayment: 30, recurrence: "monthly", dueDay: 3,
      dueStartDate: "2026-04-03", interestRate: 18, _lastModified: "2026-01-01T00:00:00.000Z" };
    localStorage.clear();
    localStorage.setItem("debts", JSON.stringify([legacy]));
    const loaded = new TransactionStore();
    stores.push(loaded);
    loaded.cancelPendingSave();
    assert.strictEqual(loaded.getDebts()[0].interestFrom, "2026-10-01");
    assert.ok(loaded.getDebts()[0]._lastModified > legacy._lastModified,
      "the stamp is dated, so the next sync carries it");
    assert.strictEqual(JSON.parse(localStorage.getItem("debts"))[0].interestFrom, "2026-10-01", "and persisted");
    const stampedAt = loaded.getDebts()[0]._lastModified;
    clock.at(2026, 10, 15);
    const later = new TransactionStore();
    stores.push(later);
    later.cancelPendingSave();
    assert.strictEqual(later.getDebts()[0].interestFrom, "2026-10-01", "a later load does not move it");
    assert.strictEqual(later.getDebts()[0]._lastModified, stampedAt, "nor re-date it");
    later.importData({ ...later.exportData(), debts: [legacy] });
    assert.strictEqual(later.getDebts()[0].interestFrom, "2026-10-01",
      "importing an unstamped copy of the same debt keeps this device's stamp");
    console.log("✅ Legacy debts read exactly as before, and their interest start is pinned once");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 154: The Debt Form Dates The Balance, And Re-Dates It When It Changes");
{
  // "Balance as of" defaults to today on a new debt and follows the balance:
  // change the balance and it becomes today, change it back and the saved
  // date returns — unless the user set the date themselves. A debt saved
  // before the field shows it blank and keeps its meaning until its balance
  // changes. The live listener is the browser harness's (test:ui); this
  // drives saveDebt, which applies the same rule from the stored debt.
  const assert = require("assert");
  const clock = __balanceAsOfClock();
  const stores = [];
  const realNotify = Utils.showNotification;
  const errors = [];
  Utils.showNotification = (message, type) => { if (type === "error") errors.push(message); };
  try {
    clock.at(2026, 8, 30);
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    stores.push(s);
    const input = (value) => ({ value, focus() {}, style: {} });
    const form = () => {
      const ui = Object.create(DebtSnowballUI.prototype);
      Object.assign(ui, {
        store: s, recurringManager: new RecurringTransactionManager(s),
        editingDebtId: null, convertingFromRecurringId: null,
        debtForm: { style: {} }, debtFormTitle: null,
        debtNameInput: input(""), debtBalanceInput: input(""), debtBalanceAsOfInput: input(""),
        debtMinPaymentInput: input(""), debtRecurrenceInput: input("monthly"), debtStartDateInput: input(""),
        debtDueDayInput: input("1"), debtDueDayPatternInput: input(""), debtInterestInput: input(""),
        debtPayoffPriorityInput: input(""), debtAdvancedOptions: null,
        daySpecificOptions: [],
      });
      ui.populateDueDayPatternOptions = () => {};
      ui.updateDebtRecurrenceOptions = () => {};
      ui.populateDebtAdvancedOptions = () => {};
      ui.hideDebtForm = () => {};
      ui.refresh = () => {};
      ui.onUpdate = () => {};
      return ui;
    };
    const open = (debtId) => {
      const ui = form();
      ui.showDebtForm(debtId ? s.getDebts().find((d) => d.id === debtId) : null);
      return ui;
    };
    const save = (ui, { balance, asOf, touched } = {}) => {
      if (balance !== undefined) ui.debtBalanceInput.value = String(balance);
      if (asOf !== undefined) ui.debtBalanceAsOfInput.value = asOf;
      if (touched) ui._balanceAsOfTouched = true;
      if (!ui.debtNameInput.value) ui.debtNameInput.value = "Card";
      if (!ui.debtStartDateInput.value) ui.debtStartDateInput.value = "2026-10-01";
      errors.length = 0;
      ui.saveDebt();
      return errors[0] || null;
    };
    const debt = (id) => s.getDebts().find((d) => d.id === id);

    // A new debt: today, shown and saved.
    let ui = open(null);
    assert.strictEqual(ui.debtBalanceAsOfInput.value, "2026-09-30");
    assert.strictEqual(ui.debtBalanceAsOfInput.max, "2026-09-30");
    assert.strictEqual(save(ui, { balance: 1200 }), null);
    const id = s.getDebts()[0].id;
    assert.strictEqual(debt(id).balanceAsOf, "2026-09-30");

    // Dated Aug 1 by the user.
    ui = open(id);
    assert.strictEqual(save(ui, { asOf: "2026-08-01", touched: true }), null);
    assert.strictEqual(debt(id).balanceAsOf, "2026-08-01");
    // Reopened: the form shows it; an unrelated save keeps it.
    ui = open(id);
    assert.strictEqual(ui.debtBalanceAsOfInput.value, "2026-08-01");
    assert.strictEqual(save(ui, {}), null);
    assert.strictEqual(debt(id).balanceAsOf, "2026-08-01", "unchanged balance, unchanged date");
    // The balance changes and the date is left alone: re-dated today.
    ui = open(id);
    assert.strictEqual(ui._expectedBalanceAsOf(1100), "2026-09-30", "what the live form shows on typing");
    assert.strictEqual(ui._expectedBalanceAsOf(1200), "2026-08-01", "and on typing the old balance back");
    assert.strictEqual(save(ui, { balance: 1100 }), null);
    assert.deepStrictEqual([debt(id).balance, debt(id).balanceAsOf], [1100, "2026-09-30"]);
    // The balance changes and the user sets the date: theirs wins.
    ui = open(id);
    assert.strictEqual(save(ui, { balance: 1050, asOf: "2026-09-15", touched: true }), null);
    assert.deepStrictEqual([debt(id).balance, debt(id).balanceAsOf], [1050, "2026-09-15"]);
    // Refusals: a future date, a cleared date, a malformed one.
    for (const bad of ["2026-10-01", "", "2026-9-15"]) {
      ui = open(id);
      assert.ok(save(ui, { asOf: bad, touched: true }), `refuses ${JSON.stringify(bad)}`);
      assert.strictEqual(debt(id).balanceAsOf, "2026-09-15");
    }

    // A debt saved before the field: blank, and an unrelated edit keeps it
    // (and its interest stamp); a new balance dates it today.
    const legacyId = s.addDebt({ name: "Old", balance: 700, minPayment: 20, recurrence: "monthly",
      dueDay: 1, dueStartDate: "2026-06-01", interestRate: 10 });
    assert.strictEqual(debt(legacyId).interestFrom, "2026-10-01");
    ui = open(legacyId);
    assert.strictEqual(ui.debtBalanceAsOfInput.value, "", "shown blank");
    assert.strictEqual(save(ui, { asOf: "" }), null);
    assert.deepStrictEqual([debt(legacyId).balanceAsOf, debt(legacyId).interestFrom], [null, "2026-10-01"]);
    ui = open(legacyId);
    assert.strictEqual(save(ui, { balance: 650 }), null);
    assert.deepStrictEqual([debt(legacyId).balanceAsOf, debt(legacyId).interestFrom], ["2026-09-30", null]);

    // The form's stub-free path (TESTs 49 and 149 build the form without the
    // input): a new debt is dated today, an edit keeps its date.
    ui = form();
    ui.debtBalanceAsOfInput = null;
    assert.strictEqual(save(ui, { balance: 300 }), null);
    assert.strictEqual(s.getDebts()[s.getDebts().length - 1].balanceAsOf, "2026-09-30");
    console.log("✅ The balance date defaults to today, follows the balance, and yields to the user");
  } finally {
    clock.restore();
    Utils.showNotification = realNotify;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 155: The Balance Date Survives Storage, Import And The Cloud Merge");
{
  // balanceAsOf and the legacy interestFrom stamp are normalized on every way
  // in (a wrong shape becomes null — TEST 93 walks every surface with them),
  // ride export/import untouched, and survive a cloud merge. Two devices that
  // stamped a legacy debt on different days keep the EARLIER stamp, whichever
  // copy of the row wins: a later one would drop the months in between.
  const assert = require("assert");
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 8, 30);
    localStorage.clear();
    const s = new TransactionStore();
    s.resetData();
    stores.push(s);
    const norm = (fields) => {
      const d = s._normalizeDebt({ name: "D", balance: 10, ...fields });
      return [d.balanceAsOf, d.interestFrom];
    };
    assert.deepStrictEqual(norm({ balanceAsOf: "2026-08-01" }), ["2026-08-01", null]);
    assert.deepStrictEqual(norm({ balanceAsOf: "2026-08-01", interestFrom: "2026-07-01" }), ["2026-08-01", null]);
    for (const bad of [42, {}, [], "2026-8-1", "2026-02-30", "yesterday", "", true]) {
      assert.deepStrictEqual(norm({ balanceAsOf: bad }), [null, "2026-10-01"], `balanceAsOf ${JSON.stringify(bad)}`);
      assert.deepStrictEqual(norm({ interestFrom: bad }), [null, "2026-10-01"], `interestFrom ${JSON.stringify(bad)}`);
    }
    assert.deepStrictEqual(norm({ interestFrom: "2026-07-01" }), [null, "2026-07-01"]);

    // Export -> import round trip.
    s.addDebt({ id: "dated", name: "Dated", balance: 500, balanceAsOf: "2026-09-12", recurrence: "monthly" });
    s.addDebt({ id: "old", name: "Old", balance: 400, interestFrom: "2026-09-02", recurrence: "monthly" });
    const exported = JSON.parse(JSON.stringify(s.exportData()));
    const t = new TransactionStore();
    t.resetData();
    stores.push(t);
    t.importData(exported);
    assert.deepStrictEqual(t.getDebts().map((d) => [d.id, d.balanceAsOf, d.interestFrom]),
      [["dated", "2026-09-12", null], ["old", null, "2026-09-02"]]);

    // The cloud merge.
    const sync = new CloudSync(t, () => {});
    const row = (fields) => ({ name: "X", balance: 100, recurrence: "monthly", ...fields });
    const local = { debts: [
      row({ id: "old", interestFrom: "2026-10-16", _lastModified: "2026-10-15T12:00:00.000Z" }),
      row({ id: "dated", balanceAsOf: "2026-10-02", interestFrom: null, _lastModified: "2026-10-03T12:00:00.000Z" }),
    ] };
    const remote = { debts: [
      row({ id: "old", interestFrom: "2026-10-01", _lastModified: "2026-09-30T12:00:00.000Z" }),
      row({ id: "dated", balanceAsOf: "2026-09-12", interestFrom: null, _lastModified: "2026-09-12T12:00:00.000Z" }),
      row({ id: "remoteOnly", interestFrom: "2026-09-20", _lastModified: "2026-09-20T12:00:00.000Z" }),
    ] };
    const before = JSON.stringify([local, remote]);
    const merged = sync._mergeData(local, remote).debts;
    const byId = Object.fromEntries(merged.map((d) => [d.id, d]));
    assert.strictEqual(byId.old.interestFrom, "2026-10-01", "the earlier stamp wins over the newer row's");
    assert.strictEqual(byId.old._lastModified, "2026-10-15T12:00:00.000Z", "the newer row still wins otherwise");
    assert.deepStrictEqual([byId.dated.balanceAsOf, byId.dated.interestFrom], ["2026-10-02", null],
      "a dated balance merges last-write-wins");
    assert.strictEqual(byId.remoteOnly.interestFrom, "2026-09-20");
    assert.strictEqual(JSON.stringify([local, remote]), before, "neither side is mutated");
    // And the merged copy imports as merged.
    const u = new TransactionStore();
    u.resetData();
    stores.push(u);
    u.importData({ ...u.exportData(), debts: merged });
    assert.deepStrictEqual(u.getDebts().map((d) => [d.id, d.balanceAsOf, d.interestFrom]).sort(),
      [["dated", "2026-10-02", null], ["old", null, "2026-10-01"], ["remoteOnly", null, "2026-09-20"]]);
    console.log("✅ balanceAsOf and the interest stamp survive normalization, import/export and the merge");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 156: A Category Label Is Not A Payee The Bank Prints");
{
  // The payee-conflict block (_blockMatch) refuses an exact-amount pair when
  // BOTH names are payees the other side knows. The app side's "known to the
  // bank" check was prefix-tolerant, so an unrelated "TIKTOK SHOP" line made
  // the category label "Car Shopping" read as a bank payee (SHOP is a prefix
  // of SHOPPING). A same-day, same-amount withdrawal was then refused its only
  // entry: reported "Missing from app", the entry stamped Not in bank, and
  // Add would have put the money on the calendar twice. A truncation (the
  // shorter word is most of the longer) still attests; a stem does not.
  const s = new TransactionStore();
  s.resetData();
  const rm = new RecurringTransactionManager(s);
  const ui = new BankReconcileUI(s, rm, () => {}, () => {});
  ui._renderReport = () => {};
  // An older entry makes the bank payee one the app already knows.
  s.addTransaction("2026-05-02", { amount: 900, type: "expense", description: "Transactor: Jane Example", settled: true });
  s.addTransaction("2026-07-06", { amount: 3500, type: "expense", description: "Car Shopping", settled: false });
  const csv =
    "Posted Date,Transaction Date,Description,Deposit,Withdrawal,Balance\n" +
    "7/6/2026,7/6/2026,Withdrawal Transactor: JANE EXAMPLE,,($3500.00),$1000.00\n" +
    "7/7/2026,7/7/2026,Withdrawal Debit Card TIKTOK SHOP TIKTOK.COM CA Card 1111,,($19.99),$980.01\n";
  const parsed = ui._parseSuncoastCsv(csv);
  ui._run(parsed.rows);
  const missing = ui.result.missingFromApp.map((b) => b.signed);
  if (missing.includes(-3500)) {
    throw new Error("The $3,500 withdrawal must match its entry, not be reported missing");
  }
  const big = parsed.rows.find((b) => b.signed === -3500);
  if (!big._match || big._match.description !== "Car Shopping") {
    throw new Error("The withdrawal must pair with the Car Shopping entry");
  }
  // Truncation still attests: "TALKIAT" stands for "TALKIATRY".
  if (!ui._attestedIn(new Set(["TALKIAT"]), new Set(["TALKIATRY"]), true)) {
    throw new Error("A truncated word must still attest");
  }
  if (ui._attestedIn(new Set(["SHOPPING"]), new Set(["SHOP"]), true)) {
    throw new Error("A stem must not attest");
  }
  s.cancelPendingSave();
  console.log("✅ A stem on the statement no longer blocks a category-labelled entry");
}

console.log("TEST 157: A Moved Copy Stays A Moved Copy When It Is Re-Dated Again");
{
  // Moving a recurring occurrence leaves a one-time copy that names its
  // occurrence (originalRecurringId + movedFrom) and a move record. The paths
  // that rebuild a row to re-date it (reconcile's Move / Mark settled, the
  // carried-forward Settle) dropped both fields when the row was ALREADY a
  // moved copy, so "delete all future", a split, the merge's one-copy rule and
  // a move back could no longer find it, and the move record still pointed at
  // the date it had left.
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 6, 20);
    const s = new TransactionStore();
    stores.push(s);
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const ui = new BankReconcileUI(s, rm, () => {}, () => {});
    const rid = s.addRecurringTransaction({
      startDate: "2026-06-05", amount: 40, type: "expense",
      description: "Gym", recurrence: "monthly", settled: true, allocated: false,
    });
    rm.applyRecurringTransactions(2026, 6);
    const occIndex = s.getTransactions()["2026-07-05"].findIndex((t) => t.recurringId === rid);
    ui._relocateEntry({ date: "2026-07-05", recurringId: rid, id: null }, occIndex, "2026-07-07", false);
    const first = s.getTransactions()["2026-07-07"].find((t) => t.originalRecurringId === rid);
    if (!first) throw new Error("The first move must leave a moved copy");
    // Re-date the copy (reconcile's fix-date on a one-time row).
    const idx = s.getTransactions()["2026-07-07"].indexOf(first);
    ui._relocateEntry({ date: "2026-07-07", recurringId: null, id: first.id }, idx, "2026-07-08", true);
    const again = (s.getTransactions()["2026-07-08"] || []).find((t) => t.description === "Gym");
    if (!again || again.originalRecurringId !== rid || again.movedFrom !== "2026-07-05") {
      throw new Error("The re-dated copy must keep naming its occurrence");
    }
    const move = s.getMoveForRecurring(rid, "2026-07-05");
    if (!move || move.toDate !== "2026-07-08") {
      throw new Error(`The move record must follow the copy, got ${move && move.toDate}`);
    }
    // Back onto the scheduled day: no longer a move.
    const target = { amount: 40, type: "expense" };
    s.carryMoveProvenance(again, target, "2026-07-05");
    if (s.getMoveForRecurring(rid, "2026-07-05") || target.movedFrom !== "2026-07-05") {
      throw new Error("Landing back on the scheduled day must drop the move record but keep the link");
    }
    s.moveTransaction(rid, "2026-07-05", "2026-07-08");
    // Ending the series from the occurrence removes the copy with it.
    rm.endSeriesFrom(rid, "2026-07-05");
    if ((s.getTransactions()["2026-07-08"] || []).some((t) => t.description === "Gym")) {
      throw new Error("Delete all future must remove the re-dated copy too");
    }
    console.log("✅ A re-dated moved copy keeps its occurrence and its move record");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 158: A Minimum Series Pays What The Debt Says, Fitted In One Pass");
{
  // The debt and its minimum series are two rows, and the merge keeps the
  // newer copy of each on its own, so an edited debt can be paired with a
  // stale series: the projection paid debt.minPayment while the calendar
  // expanded the series' old amount (and old name). reconcileMinimumSeriesSchedules
  // now rewrites both from the debt. Separately, when the month's target ROSE,
  // adjustMinimumPaymentTransactions released its reduced rows but left them
  // at the reduced amount and returned, so the calendar disagreed with the
  // plan until the next render.
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 6, 1);
    const s = new TransactionStore();
    stores.push(s);
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, calc);
    const debtId = s.addDebt({
      name: "Card N", balance: 900, balanceAsOf: "2026-06-30", minPayment: 50,
      recurrence: "semi-monthly", semiMonthlyDays: [5, 20], dueStartDate: "2026-06-05",
      interestRate: 0,
    });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
    const rt = s.getRecurringTransactions().find((r) => r.debtId === debtId);
    rt.amount = 61.31;
    rt.description = "Debt Payment: Old Name";
    rt.debtName = "Old Name";
    if (!ui.reconcileMinimumSeriesSchedules()) {
      throw new Error("A drifted series amount/name must be reported as a change");
    }
    if (rt.amount !== 50 || rt.description !== "Debt Payment: Card N" || rt.debtName !== "Card N") {
      throw new Error(`The series must follow the debt, got ${rt.amount} ${rt.description}`);
    }
    if (ui.reconcileMinimumSeriesSchedules()) {
      throw new Error("A series already in step must not be rewritten");
    }

    // Two rows this month, previously fitted to a lower target.
    rm.invalidateCache();
    rm.applyRecurringTransactions(2026, 6);
    const rows = () => ["2026-07-05", "2026-07-20"].map((d) =>
      (s.getTransactions()[d] || []).find((t) => t.debtId === debtId && t.debtRole === "minimum"));
    const [a, b] = rows();
    a.amount = 25; a.modifiedInstance = true; a.id = a.id || "minA";
    b.amount = 0; b.hidden = true; b.modifiedInstance = true; b.id = b.id || "minB";
    ui.adjustMinimumPaymentTransactions(2026, 6, { [debtId]: 75 });
    const total = rows().reduce((sum, t) => sum + Number(t.amount), 0);
    if (Math.abs(total - 75) > 0.005) {
      throw new Error(`One pass must fit the month to its new target, got ${total}`);
    }
    if (rows()[0].hidden === true) {
      throw new Error("The released first payment must be visible again");
    }
    console.log("✅ The series follows the debt, and a risen target is fitted in one pass");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 159: A Payoff Stays Paid Once Its Day Comes, And Stays Ended");
{
  // (a) The horizon sweep reconciled every snowball row against the
  // projection's expected payoffs — and the projection only schedules from
  // tomorrow, so on the payoff's own day the row was deleted, the debt read
  // unpaid, and the payoff was rescheduled for tomorrow, every day. (b) A
  // debt already at zero ended its minimum series at "the last day of the
  // month before now", which slid forward each month and re-admitted one more
  // full-amount minimum on a debt that owed nothing. It now ends on the day
  // the debt reached zero.
  const clock = __balanceAsOfClock();
  const stores = [];
  const setup = (debt, settings) => {
    const s = new TransactionStore();
    stores.push(s);
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, calc);
    const id = s.addDebt(debt);
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === id));
    s.setDebtSnowballSettings(settings);
    const render = () => {
      const now = new Date();
      s.autoSettleExpiredRecurring();
      if (s.closeOutExpiredAllocations()) rm.invalidateCache();
      s.rollForwardAllocations();
      rm.applyRecurringTransactions(now.getFullYear(), now.getMonth());
      ui.ensureSnowballPaymentsForHorizon(now.getFullYear(), now.getMonth());
      calc.updateMonthlyBalances(now);
    };
    return { s, rm, calc, ui, id, render };
  };
  try {
    // (a)
    clock.at(2026, 5, 10);
    const A = setup(
      { name: "Card P", balance: 600, balanceAsOf: "2026-06-01", minPayment: 25,
        recurrence: "monthly", dueDay: 20, dueStartDate: "2026-06-20", interestRate: 0 },
      { dailyFloor: 500, extraPaymentStartMonth: "", autoGenerate: true }
    );
    A.s.addTransaction("2026-06-01", { amount: 1000, type: "balance", description: "Ending Balance" });
    A.s.addTransaction("2026-06-12", { amount: 2000, type: "income", description: "Pay" });
    A.render();
    if (!(A.s.getTransactions()["2026-06-12"] || []).some((t) => t.snowballGenerated === true)) {
      throw new Error("Expected the payoff on 2026-06-12");
    }
    const balances = [];
    [12, 13, 21].forEach((day) => {
      clock.at(2026, 5, day);
      A.render();
      A.render();
      const payoff = (A.s.getTransactions()["2026-06-12"] || []).find((t) => t.snowballGenerated === true);
      if (!payoff || Number(payoff.amount) !== 600) {
        throw new Error(`The payoff must survive its own day (Jun ${day})`);
      }
      const remaining = A.ui.getHistoricalDebtSnapshot(new Date(2026, 5, day + 1)).remainingByDebtId[A.id];
      if (remaining !== 0) throw new Error(`The debt must stay paid on Jun ${day}, got ${remaining}`);
      balances.push(A.calc.getRunningBalanceForDate(Utils.formatDateString(new Date())));
    });
    if (new Set(balances).size !== 1 || balances[0] !== 2400) {
      throw new Error(`Balances must hold at 2400 after the payoff, got ${balances.join(",")}`);
    }

    // (b) Cleared by its own minimums on May 20; walk the months after.
    clock.at(2026, 3, 10);
    const B = setup(
      { name: "Card Q", balance: 50, balanceAsOf: "2026-04-01", minPayment: 25,
        recurrence: "monthly", dueDay: 20, dueStartDate: "2026-04-20", interestRate: 0 },
      { dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false }
    );
    B.s.addTransaction("2026-04-01", { amount: 1000, type: "balance", description: "Ending Balance" });
    [[3, 10], [4, 21], [5, 25], [6, 2], [7, 3], [8, 5]].forEach(([m, d]) => {
      clock.at(2026, m, d);
      B.render();
      B.render();
    });
    const minimums = Object.keys(B.s.getTransactions()).filter((date) =>
      B.s.getTransactions()[date].some((t) => t.debtId === B.id && Number(t.amount) > 0));
    if (minimums.join() !== "2026-04-20,2026-05-20") {
      throw new Error(`A paid-off debt must not regrow minimums, got ${minimums.join()}`);
    }
    const end = B.s.getRecurringTransactions().find((r) => r.debtId === B.id).endDate;
    if (end !== "2026-05-20") throw new Error(`The series must end the day it cleared, got ${end}`);
    console.log("✅ A payoff survives its day; a paid-off debt's minimums stay ended");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 160: The Plan Seeds From Today's Balance, Not The Last Render's");
{
  // calculateSnowballProjection seeds checking from getRunningBalanceForDate,
  // which walks the month from the stored monthlyBalances — rebuilt only by
  // updateMonthlyBalances, which the calendar runs AFTER the projection. An
  // entry added to an earlier month (and every month turnover) therefore
  // left the plan seeded from the previous render's figure for one render.
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 6, 10);
    const s = new TransactionStore();
    stores.push(s);
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const calc = new CalculationService(s, rm);
    const ui = new DebtSnowballUI(s, rm, () => {}, calc);
    s.addTransaction("2026-06-01", { amount: 1000, type: "balance", description: "Ending Balance" });
    s.addRecurringTransaction({ startDate: "2026-08-01", amount: 2000, type: "income", description: "Pay", recurrence: "monthly" });
    const id = s.addDebt({ name: "Card R", balance: 1200, balanceAsOf: "2026-07-01", minPayment: 0,
      recurrence: "monthly", dueDay: 28, dueStartDate: "2026-07-28", interestRate: 0 });
    ui.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === id));
    s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: true });
    rm.applyRecurringTransactions(2026, 6);
    ui.ensureSnowballPaymentsForHorizon(2026, 6);
    calc.updateMonthlyBalances(new Date(2026, 6, 1));
    // An entry in LAST month lifts today's checking above the debt.
    s.addTransaction("2026-06-20", { amount: 500, type: "income", description: "Refund" });
    const projection = ui.calculateSnowballProjection(2026, 6, true);
    const lump = projection.monthTargets["2026-07"].lumpSumDateByDebtId[id];
    if (lump !== "2026-07-11") {
      throw new Error(`The plan must see the new entry at once (payoff tomorrow), got ${lump}`);
    }
    console.log("✅ The plan seeds from a freshly rebuilt balance");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 161: The Day List Is Ordered For Reading, And Carried Holds Wear Their Pill");
{
  // The day modal used to list the stored array in insertion order, so a
  // recurring minimum landed wherever its month was expanded. It now lists
  // balance → income → expenses (in the bank window: Pending, Not in bank,
  // Cleared), then buckets, then skipped/hidden — DISPLAY ONLY: the stored
  // array is untouched and each row keeps its stored index for its actions.
  // A carried-forward row still on hold shows the Pending pill, static.
  const assert = require("assert");
  class El {
    constructor(tag) {
      this.tag = tag; this.children = []; this.className = ""; this._text = "";
      this.style = {}; this.dataset = {}; this.options = []; this.value = ""; this.id = "";
      this.classList = {
        add: (...c) => { this.className = (this.className + " " + c.join(" ")).trim(); },
        remove: () => {}, toggle: () => {},
        contains: (c) => this.className.split(/\s+/).includes(c),
      };
    }
    appendChild(c) { this.children.push(c); return c; }
    insertBefore(c) { this.children.push(c); return c; }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
    set innerHTML(v) { this._text = String(v).replace(/<[^>]*>/g, ""); this.children = []; }
    get innerHTML() { return this._text; }
    setAttribute(k, v) { this["attr_" + k] = v; } getAttribute(k) { return this["attr_" + k]; }
    removeAttribute() {} focus() {} addEventListener() {} removeEventListener() {} remove() {}
    querySelector() { return null; } querySelectorAll() { return []; } contains() { return false; }
    find(cls) {
      const out = [];
      const walk = (n) => { (n.children || []).forEach((ch) => {
        if (ch.classList && ch.classList.contains(cls)) out.push(ch); walk(ch); }); };
      walk(this);
      return out;
    }
  }
  const els = {};
  const prevDoc = global.document;
  global.document = {
    ...prevDoc,
    addEventListener: () => {}, removeEventListener: () => {},
    getElementById: (id) => { if (!els[id]) { els[id] = new El("div"); els[id].id = id; } return els[id]; },
    querySelector: () => null, querySelectorAll: () => [],
    createElement: (tag) => new El(tag),
    createTextNode: (t) => { const n = new El("#text"); n._text = String(t); return n; },
    activeElement: null, body: new El("body"),
  };
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 10, 12);
    const s = new TransactionStore();
    stores.push(s);
    s.resetData();
    const rm = new RecurringTransactionManager(s);
    const cs = new CalculationService(s, rm);
    const tui = new TransactionUI(s, rm, () => {}, null, cs);
    const day = "2026-11-12";
    s.addTransaction("2026-11-01", { amount: 1000, type: "balance", description: "Ending Balance" });
    // Carried forward: one still on hold (unsettled → Pending by default), one
    // the bank has never seen (stamped Not in bank).
    s.addTransaction("2026-11-05", { amount: 9, type: "expense", description: "CarryHold", settled: false });
    s.addTransaction("2026-11-06", { amount: 4, type: "expense", description: "CarryMissing", settled: false });
    s.setTransactionBankStatus("2026-11-06", 0, "expected");
    // Today, in a deliberately scrambled entry order.
    s.addTransaction(day, { amount: 70, type: "expense", description: "RowCleared" });
    s.addTransaction(day, { amount: 28, type: "expense", description: "RowPending", settled: false });
    s.addTransaction(day, { amount: 500, type: "income", description: "RowIncome" });
    s.addTransaction(day, { amount: 25, type: "expense", description: "RowMissing" });
    s.setTransactionBankStatus(day, 3, "expected");
    const storedBefore = s.getTransactions()[day].map((t) => t.description);

    tui.showTransactionDetails(day);
    const list = els.modalTransactions;
    const rows = list.children.filter((c) => !c.classList.contains("carried-forward-header") &&
      !c.classList.contains("carried-forward-transaction"));
    const names = rows.map((r) => (r.textContent.match(/Row(?:Income|Pending|Missing|Cleared)/) || [""])[0]);
    assert.deepStrictEqual(names, ["RowIncome", "RowPending", "RowMissing", "RowCleared"],
      `day rows in reading order (got ${names.join(", ")})`);
    assert.deepStrictEqual(s.getTransactions()[day].map((t) => t.description), storedBefore,
      "the stored array is never reordered");
    // Each row still carries its STORED index (the edit form's id is built from it).
    rows.forEach((r) => {
      const form = r.children.find((c) => c.className === "edit-form");
      const idx = Number(form.id.split("-").pop());
      assert.ok(r.textContent.includes(s.getTransactions()[day][idx].description),
        `row ${r.textContent.slice(0, 30)} keeps its stored index ${idx}`);
    });

    const carried = list.children.filter((c) => c.classList.contains("carried-forward-transaction"));
    const hold = carried.find((c) => c.textContent.includes("CarryHold"));
    const missing = carried.find((c) => c.textContent.includes("CarryMissing"));
    assert.ok(hold && missing, "setup: both items carry forward");
    const holdPill = hold.find("bank-status-chip");
    assert.strictEqual(holdPill.length, 1, "a carried item still on hold wears one pill");
    assert.strictEqual(holdPill[0].textContent, "Pending");
    assert.ok(holdPill[0].classList.contains("bank-status-pending"));
    assert.strictEqual(holdPill[0].attr_role, undefined, "the carried pill is static, not a button");
    assert.strictEqual(missing.find("bank-status-chip").length, 0,
      "a carried item the bank never saw has no Pending pill");

    // Outside the bank window (no chips) the status grouping is off: entry
    // order within expenses, balance anchors first.
    const outside = tui._dayDisplayOrder("2026-12-01", [
      { type: "expense", amount: 1, bankStatus: "cleared" },
      { type: "income", amount: 2 },
      { type: "expense", amount: 3, bankStatus: "pending" },
      { type: "balance", amount: 4 },
      { type: "expense", amount: 5, hidden: true },
      { type: "expense", amount: 6, allocated: true },
    ], false).map((r) => r.index);
    assert.deepStrictEqual(outside, [3, 1, 0, 2, 5, 4]);
    console.log("✅ Day rows list in reading order by stored index; carried holds show Pending");
  } finally {
    clock.restore();
    global.document = prevDoc;
    stores.forEach((st) => st.cancelPendingSave());
  }
}

console.log("TEST 162: Runtime Audit Regression Suite");
{
  const assert = require("assert");
  const clock = __balanceAsOfClock();
  const stores = [];
  try {
    clock.at(2026, 5, 25);

    // 1. setTransactionSettled keeps an explicit bankStatus in sync, without
    //    stamping rows that had no bankStatus.
    {
      localStorage.clear();
      const s = new TransactionStore();
      stores.push(s);
      s.resetData();
      s.addTransaction("2026-06-05", {
        amount: 25, type: "expense", description: "Explicit Hold",
        settled: false, bankStatus: "pending",
      });
      s.addTransaction("2026-06-05", {
        amount: 30, type: "expense", description: "Unstamped Hold",
        settled: false,
      });
      s.setTransactionSettled("2026-06-05", 0, true);
      s.setTransactionSettled("2026-06-05", 1, true);
      const list = s.getTransactions()["2026-06-05"];
      assert.strictEqual(list[0].bankStatus, "cleared", "settling updates explicit pending -> cleared");
      assert.strictEqual(list[1].bankStatus, undefined, "settling leaves absent bankStatus unset");
      s.setTransactionSettled("2026-06-05", 0, false);
      assert.strictEqual(list[0].bankStatus, "pending", "unsettling reverts cleared -> pending");
    }

    // 2. _applyAllocationDraws preserves provenance when drawing from a moved
    //    recurring allocation bucket (originalRecurringId / movedFrom).
    {
      localStorage.clear();
      const s = new TransactionStore();
      stores.push(s);
      s.resetData();
      const bucketId = s.addTransaction("2026-06-03", {
        amount: 100, type: "expense", description: "Moved Groceries",
        allocated: true, settled: true, autoCloseout: true, closeoutDate: "2026-06-30",
        movedFrom: "2026-06-01", originalRecurringId: "rt-groceries",
      });
      s.addTransaction("2026-06-05", {
        amount: 40, type: "expense", description: "Market",
        allocationDraws: [{ allocationId: bucketId, amount: null }],
      });
      const spend = s.getTransactions()["2026-06-05"][0];
      const draws = s.getAllocationDraws(spend);
      assert.strictEqual(draws[0].recurringId, "rt-groceries");
      assert.strictEqual(draws[0].periodDate, "2026-06-01");
    }

    // 3. editTransaction("future") compares endDate against splitLanding, not
    //    scheduledStart, so an adjusted final payment keeps its endDate.
    {
      localStorage.clear();
      const s = new TransactionStore();
      stores.push(s);
      s.resetData();
      const rm = new RecurringTransactionManager(s);
      const recId = rm.addRecurringTransaction({
        startDate: "2026-09-01", endDate: "2026-10-30",
        amount: 100, type: "expense", description: "Bill",
        recurrence: "monthly", businessDayAdjustment: "previous",
      });
      rm.applyRecurringTransactions(2026, 9); // Oct 2026 (Nov 1 Sun -> Oct 30 Fri)
      const list = s.getTransactions()["2026-10-30"];
      const idx = list.findIndex((t) => t.recurringId === recId);
      assert.ok(idx !== -1, "setup: Nov 1 occurrence landed on 2026-10-30");
      rm.editTransaction("2026-10-30", idx, { amount: 110, type: "expense", description: "Bill" }, "future");
      const newSeries = s.getRecurringTransactions().find((r) => r.id !== recId);
      assert.ok(newSeries, "new series created for split");
      assert.strictEqual(newSeries.endDate, "2026-10-30", "split series preserves landing-date endDate");
    }

    // 4. BankReconcileUI: _shiftSeries relocates all modifiedInstance rows;
    //    dateDrifted uses postedDate when b.date is behind an anchor;
    //    _addBankRow(..., false) stamps bankStatus: "pending".
    {
      localStorage.clear();
      const s = new TransactionStore();
      stores.push(s);
      s.resetData();
      const rm = new RecurringTransactionManager(s);
      const ui = new BankReconcileUI(s, rm);
      const recId = rm.addRecurringTransaction({
        startDate: "2026-06-01", amount: 20, type: "expense",
        description: "Gym", recurrence: "weekly",
      });
      rm.applyRecurringTransactions(2026, 5);
      // Promote first two occurrences to modifiedInstance (as _stampBankStatuses does)
      s.setTransactionBankStatus("2026-06-01", 0, "cleared");
      s.setTransactionBankStatus("2026-06-08", 0, "cleared");
      const app1 = s.getTransactions()["2026-06-01"][0];
      ui._shiftSeries({
        app: { date: "2026-06-01", id: app1.id, recurringId: recId, amount: 20, description: "Gym", type: "expense" },
        bank: { date: "2026-06-02" },
      });
      rm.applyRecurringTransactions(2026, 5);
      const june8 = (s.getTransactions()["2026-06-08"] || []).filter((t) => t.recurringId === recId);
      const june9 = (s.getTransactions()["2026-06-09"] || []).filter((t) => t.recurringId === recId);
      assert.strictEqual(june8.length, 0, "old modifiedInstance on 6/8 was relocated");
      assert.strictEqual(june9.length, 1, "shifted series has exactly one occurrence on 6/9");

      // _addBankRow pending hold stamps explicit bankStatus: "pending"
      s.addTransaction("2026-06-14", { amount: 500, type: "balance", description: "Ending Balance" });
      ui._addBankRow({ date: "2026-06-14", postedDate: null, description: "HOLD CAFE", signed: -12 }, false);
      const addedHold = s.getTransactions()["2026-06-14"].find((t) => t.type === "expense");
      assert.strictEqual(addedHold.bankStatus, "pending", "pending bank row gets explicit bankStatus");

      // dateDrifted with b.date <= anchor < posted < a.date picks postedDate
      s.addTransaction("2026-06-16", { amount: 50, type: "expense", description: "Utilities" });
      ui._run([
        { date: "2026-06-14", postedDate: "2026-06-15", description: "UTILITIES", signed: -50, pending: false },
      ]);
      const drift = ui.result.dateDrifted.find((d) => d.app.description === "Utilities");
      assert.ok(drift, "drift detected");
      assert.strictEqual(drift.targetDate, "2026-06-15", "targetDate avoids absorbed pre-anchor b.date");
      assert.strictEqual(drift.seriesShiftable, false);
    }

    // 5. DebtSnowball: semi-monthly dueStartDate preserved, negative interest rejected,
    //    $0.01 minimum/payoff kept, stale snowballGenerated rows beyond horizon swept.
    {
      localStorage.clear();
      const s = new TransactionStore();
      stores.push(s);
      s.resetData();
      const rm = new RecurringTransactionManager(s);
      const cs = new CalculationService(s, rm);
      const ds = new DebtSnowballUI(s, rm, () => {}, cs);
      const prevDoc = global.document;
      const inputs = {
        debtNameInput: { value: "Semi Debt" },
        debtBalanceInput: { value: "500" },
        debtMinPaymentInput: { value: "50" },
        debtRecurrenceInput: { value: "semi-monthly" },
        debtStartDateInput: { value: "2026-06-15" },
        debtDueDayInput: { value: "1" },
        debtDueDayPatternInput: { value: "" },
        debtInterestInput: { value: "-3" },
        debtPayoffPriorityInput: { value: "" },
        debtBalanceAsOfInput: { value: "2026-06-25" },
      };
      Object.assign(ds, inputs);
      ds.collectDebtAdvancedOptions = () => ({ semiMonthlyDays: [1, 15], semiMonthlyLastDay: false });
      ds.saveDebt();
      assert.strictEqual(s.getDebts().length, 0, "negative interestRate is rejected");

      ds.debtInterestInput.value = "0";
      ds.saveDebt();
      assert.strictEqual(s.getDebts().length, 1, "valid semi-monthly debt saved");
      assert.strictEqual(s.getDebts()[0].dueStartDate, "2026-06-15", "semi-monthly start date preserved");

      // $0.01 minimum is not dropped by 0.005 epsilon & remaining rounds cleanly
      const debtId = s.addDebt({
        name: "Penny Debt", balance: 100.10, minPayment: 50.05, dueDay: 1,
        recurrence: "monthly", dueStartDate: "2026-06-01", interestRate: 0,
      });
      ds.ensureMinimumPaymentRecurring(s.getDebts().find((d) => d.id === debtId));
      s.addTransaction("2026-06-26", {
        amount: 50.05, type: "expense", description: "Penny Min",
        debtId, debtRole: "minimum", recurringId: "r-penny", modifiedInstance: false,
      });
      ds.adjustMinimumPaymentTransactions(2026, 5, { [debtId]: 0.01 });
      const pennyRow = s.getTransactions()["2026-06-26"][0];
      assert.strictEqual(pennyRow.hidden, false, "$0.01 minimum is not hidden");
      assert.strictEqual(pennyRow.amount, 0.01);

      // Out-of-horizon stale snowballGenerated rows are swept
      s.setDebtSnowballSettings({ dailyFloor: 0, extraPaymentStartMonth: "", autoGenerate: false });
      s.addTransaction("2028-03-15", {
        id: "stale-horizon-snow", amount: 50, type: "expense",
        description: "Snowball Payoff: Penny Debt", debtId, debtRole: "snowball",
        debtName: "Penny Debt", snowballMonth: "2028-03", snowballGenerated: true,
      });
      ds.ensureSnowballPaymentsForHorizon(2026, 5);
      assert.strictEqual(
        (s.getTransactions()["2028-03-15"] || []).length,
        0,
        "stale snowballGenerated row beyond horizon was swept"
      );
      assert.ok(
        s._deletedItems.transactions.some((d) => d.id === "stale-horizon-snow"),
        "swept out-of-horizon row was tombstoned"
      );
    }

    console.log("✅ Runtime audit regression checks passed");
  } finally {
    clock.restore();
    stores.forEach((st) => st.cancelPendingSave());
  }
}

// Run the async network tests sequentially (shared global.fetch mock): TEST 32
// first, then TEST 30, which prints the final banner.
async function runUnreadableGistTest() {
  console.log('TEST 107: Failed Gist Checks Never Upload Unmerged Data');
  const assert = require('assert');
  const previousFetch = global.fetch;
  const previousQuery = global.document.querySelector;
  global.document.querySelector = () => null;
  try {
    for (const status of [403, 429, 500, 503]) {
      localStorage.clear();
      const s = new TransactionStore();
      const sync = new CloudSync(s, () => {});
      sync.getCloudCredentialsAsync = async () => ({ token: 'test', gistId: 'test' });
      let patches = 0;
      global.fetch = async (url, options = {}) => {
        if (options.method === 'PATCH') patches++;
        return { ok: false, status, headers: { get: () => null } };
      };
      await sync.saveToCloud(true);
      assert.strictEqual(patches, 0, `HTTP ${status} must abort before PATCH`);
      s.cancelPendingSave();
    }
    const sync = new CloudSync(new TransactionStore(), () => {});
    assert.deepStrictEqual(sync._mergeTransactions({ '2026-09-01': [null, { id: 'local' }] },
      { '2026-09-01': [null, { id: 'remote' }] })['2026-09-01'].map(t => t.id).sort(), ['local', 'remote']);
  } finally {
    global.fetch = previousFetch;
    global.document.querySelector = previousQuery;
  }
}
async function runRuntimeTailTests() {
  const assert = require('assert');
  console.log('TEST 111: Service Worker Preserves Other Apps And Finishes Cache Writes');
  const listeners = {};
  const deleted = [];
  let puts = 0;
  const response = { ok: true, clone: () => ({}) };
  const context = vm.createContext({
    URL,
    self: {
      addEventListener: (name, fn) => { listeners[name] = fn; },
      location: { origin: 'https://example.test' },
      clients: { claim: async () => {} },
    },
    caches: {
      keys: async () => ['cashflow-static-v0', 'cashflow-static-v1', 'other-app-cache'],
      delete: async key => { deleted.push(key); },
      open: async () => ({ put: async () => { puts++; } }),
    },
    fetch: async () => response,
  });
  vm.runInContext(fs.readFileSync(path.join(jsDir, '../sw.js'), 'utf8'), context);
  let activation;
  listeners.activate({ waitUntil: promise => { activation = promise; } });
  await activation;
  assert.deepStrictEqual(deleted, ['cashflow-static-v0']);
  for (const failCache of [false, true]) {
    context.caches.open = async () => {
      if (failCache) throw new Error('Quota exceeded');
      return { put: async () => { puts++; } };
    };
    let delivered;
    const background = [];
    listeners.fetch({
      request: { method: 'GET', url: 'https://example.test/js/app.js' },
      respondWith: promise => { delivered = promise; },
      waitUntil: promise => { background.push(promise); },
    });
    assert.strictEqual(await delivered, response);
    assert.strictEqual(background.length, 1);
    await Promise.all(background);
  }
  assert.strictEqual(puts, 1);
}

async function runLoadNeedsResyncTest() {
  console.log('TEST 163: loadFromCloud Keeps Pending Flag When Merge Needs Resync');
  const assert = require('assert');
  const previousFetch = global.fetch;
  const previousQuery = global.document.querySelector;
  global.document.querySelector = () => null;
  localStorage.clear();
  const s = new TransactionStore();
  const sync = new CloudSync(s, () => {});
  try {
    sync.autoSyncEnabled = true;
    sync.getCloudCredentialsAsync = async () => ({ token: 'test', gistId: 'test' });
    s.addTransaction('2026-06-05', { amount: 12, type: 'expense', description: 'Local Edit' });
    s.flushPendingSave();
    sync._lastSyncTime = new Date(Date.now() - 60000);
    const remote = {
      transactions: {
        '2026-06-06': [{ id: 'remote-1', amount: 15, type: 'expense', description: 'Remote Edit', _lastModified: new Date().toISOString() }],
      },
      monthlyBalances: {},
      recurringTransactions: [],
      skippedTransactions: {},
      debts: [],
      cashInfusions: [],
      monthlyNotes: {},
      movedTransactions: {},
      debtSnowballSettings: {},
      lastUpdated: new Date().toISOString(),
    };
    global.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => '"etag-remote"' },
      json: async () => ({ files: { 'cashflow_data.json': { content: JSON.stringify(remote) } } }),
    });
    await sync.loadFromCloud(true);
    assert.strictEqual(sync.hasPendingCloudSave(), true, 'needsResync must keep hasPendingCloudSave() true before deferred push');
    sync.cancelPendingCloudSave();
    console.log('✅ loadFromCloud preserves pending save state until deferred push lands');
  } finally {
    sync.cancelPendingCloudSave();
    s.cancelPendingSave();
    global.fetch = previousFetch;
    global.document.querySelector = previousQuery;
  }
}

runRuntimeTailTests()
  .then(runLoadNeedsResyncTest)
  .then(runUnreadableGistTest)
  .then(runReplaceRemoteTest)
  .then(runBackupAbortTest)
  .then(runCredentialsTeardownTest)
  .then(runPushRaceTest)
  .then(runAwaitBoundaryRaceTest)
  .then(runPinRekeyTest)
  .then(runUndoBucketDeleteTest)
  .then(runTest30Final)
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
