// NEW test (not run yet — see FIX-PREVIEW.md): a pull that replaces local
// data must first stash the local blob under a dated backup key, so a sync
// overwrite is recoverable instead of silently lost. This is Addition A on
// top of the delete-sync-guard: pullCloudFor's pull branch stashes local
// before applyUserData(cloudData).
//
// Place this file at tests/sync-pull-backup.test.js in the repo (next to
// delete-sync-guard.test.js) AFTER applying ADDITION-A.patch to
// js/app/app.js, then run: node tests/sync-pull-backup.test.js
// Run: node tests/sync-pull-backup.test.js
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
function jsonEq(actual, expected, msg) {
  checks++;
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

/* ---------------- fake Firestore ---------------- */
const cloudStore = new Map();
const FB = {
  async loadCloudData(uid) { const d = cloudStore.get(uid); return d ? JSON.parse(JSON.stringify(d)) : null; },
  async saveCloudData(uid, data) {
    cloudStore.set(uid, Object.assign(JSON.parse(JSON.stringify(data)), { updatedAt: Date.now() }));
  },
};

/* ---------------- sandbox: the real helpers, straight out of app.js ---------------- */
const seen = {};
const setter = (name) => (v) => { seen[name] = v; };
const sandbox = {
  window: { storage, FB },
  console,
  useCallback: (fn) => fn,
  useRef: (init) => ({ current: init }),
  useState: (init) => [init, () => {}],
  useEffect: () => {},
  setTimeout: (fn) => fn(),
  clearTimeout: () => {},
  normalizeSpecialDays: (x) => x || [],
  EXPENSE_CATS: [], INCOME_CATS: [],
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
  setPendingChanges: () => {},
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
  sliceOf('const pullCloudFor = useCallback(async (fbUser, opts) => {', '\n    }, [applyUserData, loadIdentityData]);'),
];
vm.runInContext(pieces.join("\n") + "\nthis.__fns = { pullCloudFor };", sandbox);
const { pullCloudFor } = sandbox.__fns;

const KEY = (uid) => `hisabkhata-data-v1:${uid}`;
const BACKUP_PREFIX = (uid) => `hisabkhata-data-backup-v1:${uid}:`;
const blob = (txs, extra) => JSON.stringify(Object.assign({
  transactions: txs, budget: 0, tasks: [], specialDays: [], debts: [],
  expenseCats: [], incomeCats: [], categoryBudgets: {}, accountOpening: {},
  transfers: [], profileName: "Test", familyMembers: [], bazarItems: [],
  taxes: [], userAccounts: [], auditLog: [],
  readNoticeIds: [], readDailyMessageIds: [], dismissedDailyMessageIds: [],
  completedAdminTaskIds: [],
}, extra || {}));
const localTx = { id: "t-local", type: "income", amount: 300, category: "salary", date: "2026-12-11" };
const cloudTx = { id: "t-cloud", type: "income", amount: 1000, category: "salary", date: "2026-11-30" };

function reset() {
  store.clear(); cloudStore.clear();
  for (const k of Object.keys(seen)) delete seen[k];
  sandbox.syncedIdentityRef.current = null;
}
function backupKeys(uid) {
  return [...store.keys()].filter((k) => k.startsWith(BACKUP_PREFIX(uid)));
}

(async () => {
  /* 1. Pull branch: local blob is stashed under a dated backup key BEFORE
     the cloud copy is applied, and the stash holds the local transactions. */
  reset();
  await storage.set(KEY("uid-1"), blob([localTx], { updatedAt: Date.now() - 60000 }));
  cloudStore.set("uid-1", JSON.parse(blob([cloudTx], { updatedAt: Date.now() })));
  check(await pullCloudFor({ uid: "uid-1" }), "pull sync succeeds");
  check(backupKeys("uid-1").length === 1, "exactly one backup key is written on pull");
  check(/:\d+$/.test(backupKeys("uid-1")[0]), "backup key ends in a timestamp");
  jsonEq(JSON.parse(store.get(backupKeys("uid-1")[0])).transactions, [localTx], "stashed backup holds the local transactions");
  jsonEq(seen.transactions, [cloudTx], "cloud copy still applied to state after the stash");

  /* 2. Push branch (local newer): no backup is written — nothing is discarded. */
  reset();
  await storage.set(KEY("uid-1"), blob([localTx], { updatedAt: Date.now() }));
  cloudStore.set("uid-1", JSON.parse(blob([cloudTx], { updatedAt: Date.now() - 60000 })));
  check(await pullCloudFor({ uid: "uid-1" }), "push sync succeeds");
  check(backupKeys("uid-1").length === 0, "push branch writes no backup");

  /* 3. No local data: pull creates no backup (nothing to protect). */
  reset();
  cloudStore.set("uid-1", JSON.parse(blob([cloudTx], { updatedAt: Date.now() })));
  check(await pullCloudFor({ uid: "uid-1" }), "pull with no local data succeeds");
  check(backupKeys("uid-1").length === 0, "no backup when there is no local data");

  /* 4. No cloud copy + local data: first-sync push, no backup. */
  reset();
  await storage.set(KEY("uid-1"), blob([localTx], { updatedAt: Date.now() }));
  check(await pullCloudFor({ uid: "uid-1" }), "first-sync push succeeds");
  check(backupKeys("uid-1").length === 0, "first-sync push writes no backup");

  console.log(`✓ sync-pull-backup: ${checks} checks pass`);
})();
