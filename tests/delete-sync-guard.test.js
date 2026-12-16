// Regression test: deleting an entry must not come back after the app is
// closed inside the 1.5s cloud-push debounce (or while offline).
// The old pullCloudFor applied the cloud copy unconditionally, and the only
// record of the pending push (pendingChanges / localUpdatedAtRef) was
// in-memory — so the next open pulled the older cloud copy over the local
// delete and every derived balance shifted. The fix stamps updatedAt into
// the local blob, keeps a durable per-uid pending-sync flag, and makes
// pullCloudFor push local up when a push is owed or local is newer.
// Run: node tests/delete-sync-guard.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const appSrc = fs.readFileSync(path.join(__dirname, "..", "js", "app", "app.js"), "utf8");
function sliceOf(startMarker, endMarker) {
  const a = appSrc.indexOf(startMarker);
  assert(a !== -1, "not found: " + startMarker);
  const b = appSrc.indexOf(endMarker, a);
  assert(b !== -1, "end not found for: " + startMarker);
  return appSrc.slice(a, b + endMarker.length);
}

let checks = 0;
function check(cond, msg) { checks++; assert(cond, msg); }
function eq(actual, expected, msg) { checks++; assert.strictEqual(actual, expected, msg); }
function jsonEq(actual, expected, msg) {
  checks++;
  // cross-realm objects (parsed inside the vm) fail deepStrictEqual on
  // prototype, so compare the JSON instead
  assert.strictEqual(JSON.stringify(actual), JSON.stringify(expected), msg);
}

/* ---------------- fake device storage, same shapes as index.html ---------------- */
const store = new Map();
const storage = {
  async get(key) { const v = store.has(key) ? store.get(key) : null; if (v === null) return null; return { key, value: v, shared: false }; },
  async set(key, value) { store.set(key, value); return { key, value, shared: false }; },
  async delete(key) { const existed = store.has(key); store.delete(key); return { key, deleted: existed, shared: false }; },
  async list(prefix) { const keys = [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)); return { keys, prefix, shared: false }; },
};

/* ---------------- fake Firestore, mimicking saveCloudData's updatedAt stamp ---------------- */
const cloudStore = new Map(); // uid -> doc object (as Firestore would hold it)
let savedCalls = [];
const FB = {
  async loadCloudData(uid) { const d = cloudStore.get(uid); return d ? JSON.parse(JSON.stringify(d)) : null; },
  async saveCloudData(uid, data) {
    savedCalls.push({ uid, data: JSON.parse(JSON.stringify(data)) });
    cloudStore.set(uid, Object.assign(JSON.parse(JSON.stringify(data)), { updatedAt: Date.now() }));
  },
};

/* ---------------- captured debounce timers (no 1.5s waits) ---------------- */
const timers = new Map();
let timerSeq = 0;
async function runTimers() {
  const fns = [...timers.values()];
  timers.clear();
  for (const fn of fns) await fn();
}

/* ---------------- sandbox: the real helpers, straight out of app.js ---------------- */
const seen = {};
let pending = 0;
const setter = (name) => (v) => { seen[name] = v; };
const sandbox = {
  window: { storage, FB },
  console,
  useCallback: (fn) => fn,
  useRef: (init) => ({ current: init }),
  useState: (init) => [init, () => {}],
  useEffect: () => {},
  setTimeout: (fn) => { const id = ++timerSeq; timers.set(id, fn); return id; },
  clearTimeout: (id) => { timers.delete(id); },
  normalizeSpecialDays: (x) => x || [],
  EXPENSE_CATS: [], INCOME_CATS: [],
  // appendAudit is not under test here — stub it (the real one needs uid())
  appendAudit: (log, text) => [...(log || []), { text }],
  loadedIdentityRef: { current: null },
  syncedIdentityRef: { current: null },
  suppressNextPush: { current: false },
  pushSeqRef: { current: 0 },
  localUpdatedAtRef: { current: 0 },
  cloudPushTimer: { current: null },
  manualSyncRef: { current: null },
  user: { uid: "uid-1" },
  autoSync: true,
  isOnline: true,
  setLoaded: setter("loaded"),
  setSyncStatus: setter("syncStatus"),
  setLastSyncedAt: setter("lastSyncedAt"),
  setSaveErr: setter("saveErr"),
  setUser: setter("user"),
  setPendingChanges: (v) => { pending = typeof v === "function" ? v(pending) : v; seen.pendingChanges = pending; },
  setTransactions: setter("transactions"), setBudget: setter("budget"),
  setTasks: setter("tasks"), setSpecialDays: setter("specialDays"),
  setDebts: setter("debts"), setExpenseCats: setter("expenseCats"),
  setIncomeCats: setter("incomeCats"), setCategoryBudgets: setter("categoryBudgets"),
  setAccountOpening: setter("accountOpening"), setTransfers: setter("transfers"),
  setProfileName: setter("profileName"), setFamilyMembers: setter("familyMembers"),
  setBazarItems: setter("bazarItems"), setTaxes: setter("taxes"),
  setUserAccounts: setter("userAccounts"), setAuditLog: setter("auditLog"),
  setReadNoticeIds: setter("readNoticeIds"), setReadDailyMessageIds: setter("readDailyMessageIds"),
  setDismissedDailyMessageIds: setter("dismissedDailyMessageIds"),
  setCompletedAdminTaskIds: setter("completedAdminTaskIds"),
  // state values read by persistAll / manualSync / scheduleCloudPush data
  transactions: [], budget: 0, tasks: [], specialDays: [], debts: [],
  expenseCats: [], incomeCats: [], categoryBudgets: {}, accountOpening: {},
  transfers: [], profileName: null, familyMembers: [], bazarItems: [],
  taxes: [], userAccounts: [], auditLog: [],
  readNoticeIds: [], readDailyMessageIds: [], dismissedDailyMessageIds: [],
  completedAdminTaskIds: [],
};
vm.createContext(sandbox);

const pieces = [
  sliceOf('const STORAGE_KEY = ', '\n'),
  sliceOf('function userDataKey(identity) {', '\n}'),
  sliceOf('function pendingSyncKey(uid) {', '\n}'),
  sliceOf('function resolveSyncDirection({', '        syncInFlightCount--;\n    }\n}'),
  sliceOf('const loadIdentityData = useCallback(async (identity) => {', '\n    }, []);'),
  sliceOf('const applyUserData = useCallback((data) => {', '\n    }, []);'),
  sliceOf('const persist = useCallback(async (key, data) => {', '\n    }, []);'),
  sliceOf('const persistAll = useCallback((overrides) => {', '\n    // pin / theme / autoSync only'),
  sliceOf('const pullCloudFor = useCallback(async (fbUser, opts) => {', '\n    }, [applyUserData, loadIdentityData]);'),
  sliceOf('const scheduleCloudPush = useCallback((data) => {', '\n    }, [user, autoSync, isOnline]);'),
  sliceOf('const manualSync = async () => {', '\n    manualSyncRef.current = manualSync;'),
  sliceOf('const restoreFromCloud = async () => {', '\n    // fetches the cloud document WITHOUT applying it'),
];
vm.runInContext(pieces.join("\n") + "\nthis.__fns = { resolveSyncDirection, pendingSyncKey, pullCloudFor, scheduleCloudPush, manualSync, restoreFromCloud, persistAll, loadIdentityData };", sandbox);
const { resolveSyncDirection, pendingSyncKey, pullCloudFor, scheduleCloudPush, manualSync, restoreFromCloud, persistAll, loadIdentityData } = sandbox.__fns;

const FLAG = (uid) => `hisabkhata-pending-sync-v1:${uid}`;
const KEY = (uid) => `hisabkhata-data-v1:${uid}`;
const blob = (txs, extra) => JSON.stringify(Object.assign({
  transactions: txs, budget: 0, tasks: [], specialDays: [], debts: [],
  expenseCats: [], incomeCats: [], categoryBudgets: {}, accountOpening: {},
  transfers: [], profileName: "Test", familyMembers: [], bazarItems: [],
  taxes: [], userAccounts: [], auditLog: [],
  readNoticeIds: [], readDailyMessageIds: [], dismissedDailyMessageIds: [],
  completedAdminTaskIds: [],
}, extra || {}));
const inc = { id: "t-inc", type: "income", amount: 2000, category: "salary", date: "2026-12-11" };
const exp = { id: "t-exp", type: "expense", amount: 500, category: "food", date: "2026-12-11" };
const extra = { id: "t-new", type: "income", amount: 300, category: "other", date: "2026-12-11" };

function reset() {
  store.clear(); cloudStore.clear(); savedCalls = [];
  timers.clear(); pending = 0;
  for (const k of Object.keys(seen)) delete seen[k];
  sandbox.loadedIdentityRef.current = null;
  sandbox.syncedIdentityRef.current = null;
  sandbox.suppressNextPush.current = false;
  sandbox.localUpdatedAtRef.current = 0;
  sandbox.cloudPushTimer.current = null;
  sandbox.user = { uid: "uid-1" };
  sandbox.autoSync = true;
  sandbox.isOnline = true;
}

(async () => {
  /* ============ 1. resolveSyncDirection: every rule ============ */
  eq(resolveSyncDirection({ localUpdatedAt: 100, cloudUpdatedAt: 50, hasPendingPush: true, hasLocalData: true }), "push", "pending flag -> push");
  eq(resolveSyncDirection({ localUpdatedAt: 100, cloudUpdatedAt: 50, hasPendingPush: true, hasLocalData: true, hasCloudData: false }), "push", "pending flag -> push even with no cloud copy");
  eq(resolveSyncDirection({ localUpdatedAt: 100, cloudUpdatedAt: 50, hasPendingPush: true, hasLocalData: false }), "pull", "pending flag but no local data to push -> pull");
  eq(resolveSyncDirection({ localUpdatedAt: 100, cloudUpdatedAt: 50, hasPendingPush: true, hasLocalData: false, hasCloudData: false }), "none", "pending flag but nothing anywhere -> none");
  eq(resolveSyncDirection({ localUpdatedAt: 0, cloudUpdatedAt: 100, hasPendingPush: false, hasLocalData: false }), "pull", "no local data -> pull");
  eq(resolveSyncDirection({ localUpdatedAt: 0, cloudUpdatedAt: 0, hasPendingPush: false, hasLocalData: false, hasCloudData: false }), "none", "nothing anywhere -> none");
  eq(resolveSyncDirection({ localUpdatedAt: 100, cloudUpdatedAt: 200, hasPendingPush: false, hasLocalData: true }), "pull", "cloud newer -> pull");
  eq(resolveSyncDirection({ localUpdatedAt: 200, cloudUpdatedAt: 100, hasPendingPush: false, hasLocalData: true }), "push", "local newer -> push");
  eq(resolveSyncDirection({ localUpdatedAt: 100, cloudUpdatedAt: 100, hasPendingPush: false, hasLocalData: true }), "pull", "equal timestamps -> pull");
  eq(resolveSyncDirection({ localUpdatedAt: undefined, cloudUpdatedAt: 200, hasPendingPush: false, hasLocalData: true }), "pull", "legacy local (no updatedAt) + newer cloud -> pull");
  eq(resolveSyncDirection({ localUpdatedAt: 200, cloudUpdatedAt: undefined, hasPendingPush: false, hasLocalData: true }), "push", "local stamped + legacy cloud (no updatedAt) -> push");
  eq(resolveSyncDirection({ localUpdatedAt: undefined, cloudUpdatedAt: undefined, hasPendingPush: false, hasLocalData: true }), "pull", "both legacy (no updatedAt) -> pull");
  eq(resolveSyncDirection({ localUpdatedAt: "yesterday", cloudUpdatedAt: null, hasPendingPush: false, hasLocalData: true }), "pull", "non-number timestamps treated as unknown -> pull");

  /* ============ 2. persistAll stamps updatedAt into the local blob ============ */
  reset();
  sandbox.loadedIdentityRef.current = "uid-1";
  sandbox.transactions = [exp];
  const before = Date.now();
  await persistAll({});
  const stamped = JSON.parse((await storage.get(KEY("uid-1"))).value);
  check(typeof stamped.updatedAt === "number" && stamped.updatedAt >= before && stamped.updatedAt <= Date.now(), "persistAll writes updatedAt");
  jsonEq(stamped.transactions, [exp], "persistAll still writes the data");
  // a blob written by the old version (no updatedAt) reads back as unknown
  reset();
  await storage.set(KEY("uid-1"), blob([inc, exp]));
  const legacy = await loadIdentityData("uid-1");
  eq(typeof legacy.updatedAt, "undefined", "legacy blob has no updatedAt");
  eq(resolveSyncDirection({ localUpdatedAt: legacy.updatedAt, cloudUpdatedAt: Date.now(), hasPendingPush: false, hasLocalData: !!legacy }), "pull", "legacy local never counts as newer");

  /* ============ 3. THE BUG: delete, close inside the debounce, reopen ============ */
  reset();
  const cloudAt = Date.now() - 60000; // cloud last written a minute ago, still has the income
  cloudStore.set("uid-1", JSON.parse(blob([inc, exp], { updatedAt: cloudAt })));
  // local: the income was deleted, blob stamped after the cloud write,
  // push still owed (flag set) — the app was "closed" right after the delete,
  // so every in-memory ref (pendingChanges, localUpdatedAtRef) is gone
  await storage.set(KEY("uid-1"), blob([exp], { updatedAt: Date.now() }));
  await storage.set(FLAG("uid-1"), String(Date.now()));
  sandbox.syncedIdentityRef.current = null; // fresh open
  eq(await pullCloudFor({ uid: "uid-1" }), true, "reopen sync succeeds");
  eq(savedCalls.length, 1, "local pushed up instead of cloud pulled down");
  eq(savedCalls[0].uid, "uid-1", "pushed for the right identity");
  jsonEq(savedCalls[0].data.transactions, [exp], "pushed data has the income deleted");
  jsonEq(cloudStore.get("uid-1").transactions, [exp], "cloud copy now matches local — deleted income is gone from the cloud too");
  eq(await storage.get(FLAG("uid-1")), null, "pending flag cleared after the push");
  check(!("transactions" in seen) || JSON.stringify(seen.transactions).indexOf("t-inc") === -1, "cloud copy never applied over local state");
  eq(seen.syncStatus, "synced", "status synced after the guarded push");

  /* ============ 4. same delete, no flag, but local blob is newer ============ */
  reset();
  cloudStore.set("uid-1", JSON.parse(blob([inc, exp], { updatedAt: Date.now() - 60000 })));
  await storage.set(KEY("uid-1"), blob([exp], { updatedAt: Date.now() }));
  eq(await pullCloudFor({ uid: "uid-1" }), true, "reopen sync succeeds (local newer)");
  eq(savedCalls.length, 1, "local newer -> pushed up");
  jsonEq(cloudStore.get("uid-1").transactions, [exp], "cloud updated from the newer local copy");

  /* ============ 5. healthy case: cloud newer -> pull applies ============ */
  reset();
  await storage.set(KEY("uid-1"), blob([inc, exp], { updatedAt: Date.now() - 60000 }));
  cloudStore.set("uid-1", JSON.parse(blob([inc, exp, extra], { updatedAt: Date.now() })));
  eq(await pullCloudFor({ uid: "uid-1" }), true, "pull sync succeeds");
  eq(savedCalls.length, 0, "cloud newer -> nothing pushed");
  jsonEq(seen.transactions, [inc, exp, extra], "cloud copy applied to state");
  jsonEq(JSON.parse((await storage.get(KEY("uid-1"))).value).transactions, [inc, exp, extra], "cloud copy cached locally");
  eq(seen.syncStatus, "synced", "status synced after pull");

  /* ============ 6. legacy data on both sides -> pull (old behaviour kept) ============ */
  reset();
  await storage.set(KEY("uid-1"), blob([inc, exp])); // no updatedAt
  cloudStore.set("uid-1", JSON.parse(blob([inc, exp, extra]))); // no updatedAt
  eq(await pullCloudFor({ uid: "uid-1" }), true, "legacy sync succeeds");
  eq(savedCalls.length, 0, "legacy equal -> pull, not push");
  jsonEq(seen.transactions, [inc, exp, extra], "legacy cloud copy applied");

  /* ============ 7. nothing anywhere -> nothing to do, no crash ============ */
  reset();
  eq(await pullCloudFor({ uid: "uid-1" }), true, "empty sync succeeds");
  eq(savedCalls.length, 0, "nothing to push");
  eq(seen.syncStatus, "synced", "status synced");

  /* ============ 8. first sync: cloud empty, local exists -> push local up ============ */
  reset();
  await storage.set(KEY("uid-1"), blob([inc, exp])); // legacy local, no cloud
  eq(await pullCloudFor({ uid: "uid-1" }), true, "first sync succeeds");
  eq(savedCalls.length, 1, "first sync pushes local up");
  jsonEq(savedCalls[0].data.transactions, [inc, exp], "first-sync push carries the local data");

  /* ============ 9. pending flag is per-uid ============ */
  reset();
  await storage.set(FLAG("uid-1"), String(Date.now()));
  await storage.set(KEY("uid-2"), blob([inc, exp], { updatedAt: Date.now() - 60000 }));
  cloudStore.set("uid-2", JSON.parse(blob([inc, exp, extra], { updatedAt: Date.now() })));
  eq(await pullCloudFor({ uid: "uid-2" }), true, "other identity syncs");
  eq(savedCalls.length, 0, "uid-1's flag does not force a push for uid-2");
  jsonEq(seen.transactions, [inc, exp, extra], "uid-2 pulled the newer cloud copy");
  check((await storage.get(FLAG("uid-1"))) !== null, "uid-1's flag left alone");

  /* ============ 10. scheduleCloudPush: offline queues the flag, reconnect flushes it ============ */
  reset();
  sandbox.isOnline = false;
  sandbox.transactions = [exp];
  scheduleCloudPush({ transactions: [exp] });
  eq(pending, 1, "offline mutation counts as a pending change");
  check((await storage.get(FLAG("uid-1"))) !== null, "flag set when queued offline");
  eq(timers.size, 0, "no debounce timer while offline");
  eq(savedCalls.length, 0, "nothing pushed while offline");
  // reconnect: the reconnect effect calls manualSync
  sandbox.isOnline = true;
  await manualSync();
  eq(savedCalls.length, 1, "manual sync pushes after reconnect");
  eq(await storage.get(FLAG("uid-1")), null, "flag cleared after manual sync");
  eq(pending, 0, "pending changes cleared after manual sync");
  eq(seen.syncStatus, "synced", "status synced after manual sync");

  /* ============ 11. scheduleCloudPush: online debounce sets the flag, timer push clears it ============ */
  reset();
  sandbox.isOnline = true;
  scheduleCloudPush({ transactions: [exp] });
  check((await storage.get(FLAG("uid-1"))) !== null, "flag set when the push is scheduled");
  eq(timers.size, 1, "debounce timer scheduled");
  eq(savedCalls.length, 0, "nothing pushed before the timer fires");
  await runTimers();
  eq(savedCalls.length, 1, "timer push fired");
  eq(await storage.get(FLAG("uid-1")), null, "flag cleared after the timer push");
  eq(pending, 0, "pending changes cleared after the timer push");

  /* ============ 12. suppressed push owes nothing: no flag, no timer ============ */
  reset();
  sandbox.suppressNextPush.current = true;
  scheduleCloudPush({ transactions: [exp] });
  eq(await storage.get(FLAG("uid-1")), null, "suppressed push sets no flag");
  eq(timers.size, 0, "suppressed push schedules no timer");
  eq(sandbox.suppressNextPush.current, false, "suppress flag consumed");

  /* ============ 13. restoreFromCloud clears the flag (local then equals cloud) ============ */
  reset();
  cloudStore.set("uid-1", JSON.parse(blob([inc, exp], { updatedAt: Date.now() })));
  await storage.set(FLAG("uid-1"), String(Date.now()));
  await restoreFromCloud();
  eq(await storage.get(FLAG("uid-1")), null, "flag cleared after restore");
  jsonEq(JSON.parse((await storage.get(KEY("uid-1"))).value).transactions, [inc, exp], "restored data cached locally");
  eq(seen.syncStatus, "synced", "status synced after restore");

  console.log(`✓ delete-sync-guard: ${checks} checks pass`);
})();
