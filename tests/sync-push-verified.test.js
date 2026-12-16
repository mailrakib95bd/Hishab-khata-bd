// Regression test (v51): a cloud push must not report success until the
// server acknowledges it AND a server read-back verifies it.
//
// 2026-12-11 incident: a backup restore showed "সিঙ্ক সম্পন্ন" locally
// (total 0, December expense 314) while Firestore still held the old copy
// (total 314, December expense 0). Root causes:
//   1. saveCloudData used settle(), which resolves after 4s even if the
//      server never acknowledged — app.js then cleared the durable
//      pending-sync flag and showed "synced" for a push that never landed.
//   2. loadCloudData used plain getDoc, which can return the
//      persistent-cache copy instead of the server copy.
//   3. persistAll let an imported backup's old updatedAt override the
//      fresh stamp, and importBackupJSON set no pending-sync flag — so
//      the next open could pull the (newer-stamped) cloud copy back over
//      the restore.
// The fix: saveCloudData uses strict() (server ack required) + a
// getDocFromServer read-back (updatedAt >= stamp, else sync-not-verified),
// loadCloudData is server-first (cache only when offline), persistAll
// stamps max(now, overrides.updatedAt), import stamps fresh + sets the
// pending flag, and every push path clears the flag only after the
// verified save resolves. Family/planning writes keep settle().
// Run: node tests/sync-push-verified.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const appSrc = fs.readFileSync(path.join(__dirname, "..", "js", "app", "app.js"), "utf8");
const fbSrc = fs.readFileSync(path.join(__dirname, "..", "js", "services", "firebase-init.js"), "utf8");
function sliceOf(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  assert(a !== -1, "not found: " + startMarker);
  const b = src.indexOf(endMarker, a);
  assert(b !== -1, "end not found for: " + startMarker);
  return src.slice(a, b + endMarker.length);
}

let checks = 0;
function check(cond, msg) { checks++; assert(cond, msg); }
function eq(actual, expected, msg) { checks++; assert.strictEqual(actual, expected, msg); }

/* ============ 0. static: the verified path is wired, settle() kept ============ */
check(fbSrc.includes("await strict(_setDoc(ref, { ...data, updatedAt: stamp }))"), "saveCloudData waits for server ack via strict(_setDoc)");
check(fbSrc.includes("FSNS.getDocFromServer(ref)"), "save/load use getDocFromServer via FSNS namespace");
check(fbSrc.includes('"sync-not-verified"'), "read-back mismatch throws sync-not-verified");
check(!/async saveCloudData\(uid, data\) \{[^}]*settle\(/.test(fbSrc), "saveCloudData no longer uses settle()");
check(fbSrc.includes("const setDoc = (...a) => settle(_setDoc(...a));"), "family/planning writes keep settle() (backward compatible)");

/* ============ 1. real loadCloudData/saveCloudData from firebase-init.js ============ */
// Fakes for the Firestore surface those two methods touch.
const serverStore = new Map(); // uid -> doc on the "server"
const cacheStore = new Map();  // uid -> doc in the persistent cache
let writeMode = "ack";         // ack | hang | reject
let readbackTs = null;         // override server updatedAt on read-back
let online = true;
const fbSandbox = {
  console, setTimeout, clearTimeout,
  navigator: { get onLine() { return online; } },
  db: {},
  doc: (db, coll, uid) => ({ uid }),
  getDoc: async (ref) => {
    const d = cacheStore.get(ref.uid);
    return { exists: () => !!d, data: () => JSON.parse(JSON.stringify(d)) };
  },
  _setDoc: (ref, data) => {
    if (writeMode === "hang") return new Promise(() => {}); // server never acks
    if (writeMode === "reject") return Promise.reject(Object.assign(new Error("denied"), { code: "permission-denied" }));
    serverStore.set(ref.uid, JSON.parse(JSON.stringify(data)));
    return Promise.resolve();
  },
  FSNS: {
    getDocFromServer: async (ref) => {
      if (!online) throw Object.assign(new Error("offline"), { code: "unavailable" });
      const d = serverStore.get(ref.uid);
      const out = d ? JSON.parse(JSON.stringify(d)) : null;
      if (out && readbackTs !== null) out.updatedAt = readbackTs;
      return { exists: () => !!out, data: () => out };
    },
  },
};
vm.createContext(fbSandbox);
// real strict(), with its default timeout shortened via a wrapper so the
// hang case rejects in ms instead of 20s (semantics identical)
const strictSrc = sliceOf(fbSrc, "function strict(p, ms = 20000) {", "\n}");
const fbMethods = sliceOf(fbSrc, "async loadCloudData(uid) {", "    return stamp;\n  },");
vm.runInContext(
  strictSrc.replace("function strict", "function __strict") +
  "\nconst strict = (p, ms) => __strict(p, ms == null ? 60 : ms);" +
  "\nthis.__fb = { " + fbMethods + " };",
  fbSandbox
);
const FBReal = fbSandbox.__fb;

/* ============ 2. real app.js push paths, fake FB with controllable outcome ============ */
const store = new Map();
const storage = {
  async get(key) { const v = store.has(key) ? store.get(key) : null; if (v === null) return null; return { key, value: v, shared: false }; },
  async set(key, value) { store.set(key, value); return { key, value, shared: false }; },
  async delete(key) { const existed = store.has(key); store.delete(key); return { key, deleted: existed, shared: false }; },
  async list(prefix) { const keys = [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)); return { keys, prefix, shared: false }; },
};
let pushMode = "ok"; // ok | timeout | not-verified
let savedCalls = [];
const cloudStore = new Map();
const FB = {
  async loadCloudData(uid) { const d = cloudStore.get(uid); return d ? JSON.parse(JSON.stringify(d)) : null; },
  async saveCloudData(uid, data) {
    savedCalls.push({ uid, data: JSON.parse(JSON.stringify(data)) });
    if (pushMode === "timeout") throw Object.assign(new Error("সার্ভার সাড়া দিচ্ছে না"), { code: "timeout" });
    if (pushMode === "not-verified") throw Object.assign(new Error("সিঙ্ক যাচাই হয়নি"), { code: "sync-not-verified" });
    cloudStore.set(uid, JSON.parse(JSON.stringify(data)));
    return data.updatedAt;
  },
};
const timers = new Map();
let timerSeq = 0;
async function runTimers() { const fns = [...timers.values()]; timers.clear(); for (const fn of fns) await fn(); }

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
  transactions: [], budget: 0, tasks: [], specialDays: [], debts: [],
  expenseCats: [], incomeCats: [], categoryBudgets: {}, accountOpening: {},
  transfers: [], profileName: null, familyMembers: [], bazarItems: [],
  taxes: [], userAccounts: [], auditLog: [],
  readNoticeIds: [], readDailyMessageIds: [], dismissedDailyMessageIds: [],
  completedAdminTaskIds: [],
};
vm.createContext(sandbox);
const pieces = [
  sliceOf(appSrc, "const STORAGE_KEY = ", "\n"),
  sliceOf(appSrc, "function userDataKey(identity) {", "\n}"),
  sliceOf(appSrc, "function pendingSyncKey(uid) {", "\n}"),
  sliceOf(appSrc, "function resolveSyncDirection({", '        syncInFlightCount--;\n    }\n}'),
  sliceOf(appSrc, "const loadIdentityData = useCallback(async (identity) => {", "\n    }, []);"),
  sliceOf(appSrc, "const applyUserData = useCallback((data) => {", "\n    }, []);"),
  sliceOf(appSrc, "const persist = useCallback(async (key, data) => {", "\n    }, []);"),
  sliceOf(appSrc, "const persistAll = useCallback((overrides) => {", "\n    // pin / theme / autoSync only"),
  sliceOf(appSrc, "const importBackupJSON = (jsonText) => {", "            return false;\n        }\n    };"),
  sliceOf(appSrc, "const pullCloudFor = useCallback(async (fbUser, opts) => {", "\n    }, [applyUserData, loadIdentityData]);"),
  sliceOf(appSrc, "const scheduleCloudPush = useCallback((data) => {", "\n    }, [user, autoSync, isOnline]);"),
  sliceOf(appSrc, "const manualSync = async () => {", "\n    manualSyncRef.current = manualSync;"),
];
vm.runInContext(pieces.join("\n") + "\nthis.__fns = { persistAll, importBackupJSON, pullCloudFor, scheduleCloudPush, manualSync };", sandbox);
const { persistAll, importBackupJSON, pullCloudFor, scheduleCloudPush, manualSync } = sandbox.__fns;

const FLAG = (uid) => `hisabkhata-pending-sync-v1:${uid}`;
const KEY = (uid) => `hisabkhata-data-v1:${uid}`;
const blobObj = (txs, extra) => Object.assign({
  transactions: txs, budget: 0, tasks: [], specialDays: [], debts: [],
  expenseCats: [], incomeCats: [], categoryBudgets: {}, accountOpening: {},
  transfers: [], profileName: "Test", familyMembers: [], bazarItems: [],
  taxes: [], userAccounts: [], auditLog: [],
  readNoticeIds: [], readDailyMessageIds: [], dismissedDailyMessageIds: [],
  completedAdminTaskIds: [],
}, extra || {});
const exp = { id: "t-exp", type: "expense", amount: 314, category: "food", date: "2026-12-11" };

function reset() {
  store.clear(); cloudStore.clear(); savedCalls = [];
  timers.clear(); pending = 0; pushMode = "ok";
  for (const k of Object.keys(seen)) delete seen[k];
  sandbox.loadedIdentityRef.current = "uid-1";
  sandbox.syncedIdentityRef.current = null;
  sandbox.suppressNextPush.current = false;
  sandbox.localUpdatedAtRef.current = 0;
  sandbox.cloudPushTimer.current = null;
  sandbox.user = { uid: "uid-1" };
  sandbox.autoSync = true;
  sandbox.isOnline = true;
  sandbox.transactions = [];
}

(async () => {
  /* ===== 1a. saveCloudData: ack + read-back ok, caller stamp respected ===== */
  serverStore.clear(); cacheStore.clear(); writeMode = "ack"; readbackTs = null; online = true;
  const stamp = Date.now() + 5000;
  const returned = await FBReal.saveCloudData("uid-1", { transactions: [exp], updatedAt: stamp });
  eq(returned, stamp, "saveCloudData returns the caller stamp");
  eq(serverStore.get("uid-1").updatedAt, stamp, "server doc carries the caller stamp, not a fresh Date.now()");
  const returned2 = await FBReal.saveCloudData("uid-1", { transactions: [] });
  check(typeof returned2 === "number" && returned2 >= stamp - 5000, "no caller stamp -> stamps now and returns it");

  /* ===== 1b. read-back mismatch -> sync-not-verified, never success ===== */
  readbackTs = stamp - 1000; // server still shows an older copy
  let err = null;
  try { await FBReal.saveCloudData("uid-1", { transactions: [exp], updatedAt: stamp }); } catch (e) { err = e; }
  check(err && err.code === "sync-not-verified", "read-back older than stamp throws sync-not-verified");
  readbackTs = null;

  /* ===== 1c. server never acks -> timeout error (settle would have resolved) ===== */
  writeMode = "hang";
  err = null;
  try { await FBReal.saveCloudData("uid-1", { transactions: [exp], updatedAt: Date.now() }); } catch (e) { err = e; }
  check(err && err.code === "timeout", "unacknowledged write throws timeout instead of resolving after 4s");
  writeMode = "reject";
  err = null;
  try { await FBReal.saveCloudData("uid-1", { transactions: [] }); } catch (e) { err = e; }
  check(err && err.code === "permission-denied", "server rejection still propagates");
  writeMode = "ack";

  /* ===== 1d. loadCloudData: server-first, cache only when offline ===== */
  serverStore.set("uid-1", blobObj([exp], { updatedAt: 2000 }));
  cacheStore.set("uid-1", blobObj([], { updatedAt: 1000 }));
  online = true;
  let loaded = await FBReal.loadCloudData("uid-1");
  eq(loaded.updatedAt, 2000, "online load returns the SERVER copy, not the cache copy");
  online = false;
  loaded = await FBReal.loadCloudData("uid-1");
  eq(loaded.updatedAt, 1000, "offline load falls back to the cache copy");
  online = true;
  serverStore.clear();
  eq(await FBReal.loadCloudData("uid-1"), null, "no server doc -> null");

  /* ===== 2a. scheduleCloudPush failure: flag retained, error, not synced ===== */
  reset(); pushMode = "timeout";
  scheduleCloudPush(blobObj([exp]));
  check(store.has(FLAG("uid-1")), "pending flag set before the debounce");
  await runTimers();
  check(store.has(FLAG("uid-1")), "timeout push RETAINS the pending flag for next-open retry");
  eq(seen.syncStatus, "error", "timeout push shows error, never synced");
  check(pending >= 1, "timeout push counts as a pending change");
  check(typeof savedCalls[0].data.updatedAt === "number", "pushed blob carries the stamp for read-back verification");

  /* ===== 2b. verified push success: flag cleared, synced ===== */
  reset(); pushMode = "ok";
  scheduleCloudPush(blobObj([exp], { updatedAt: 1000 })); // stale stamp in data
  await runTimers();
  check(!store.has(FLAG("uid-1")), "verified push clears the pending flag");
  eq(seen.syncStatus, "synced", "verified push shows synced");
  eq(pending, 0, "verified push zeroes pending changes");
  check(savedCalls[0].data.updatedAt >= Date.now() - 5000, "stale updatedAt in data is re-stamped, never pushed backwards");
  eq(cloudStore.get("uid-1").transactions.length, 1, "cloud received the data");

  /* ===== 2c. manualSync failure retains flag; success clears it ===== */
  reset(); pushMode = "not-verified"; sandbox.transactions = [exp];
  await manualSync();
  check(store.has(FLAG("uid-1")), "manualSync read-back failure retains the pending flag");
  eq(seen.syncStatus, "error", "manualSync failure shows error");
  check(typeof savedCalls[0].data.updatedAt === "number", "manualSync blob carries the stamp");
  reset(); pushMode = "ok"; sandbox.transactions = [exp];
  await manualSync();
  check(!store.has(FLAG("uid-1")), "manualSync success clears the pending flag");
  eq(seen.syncStatus, "synced", "manualSync success shows synced");

  /* ===== 2d. persistAll never moves updatedAt backwards ===== */
  reset();
  await persistAll({ updatedAt: 1000 });
  let local = JSON.parse(store.get(KEY("uid-1")));
  check(local.updatedAt >= Date.now() - 5000, "persistAll ignores an old overrides.updatedAt");
  const future = Date.now() + 100000;
  await persistAll({ updatedAt: future });
  local = JSON.parse(store.get(KEY("uid-1")));
  eq(local.updatedAt, future, "persistAll keeps a newer overrides.updatedAt");

  /* ===== 2e. import stamps fresh + sets pending flag (restore path) ===== */
  reset();
  const cloudNewer = Date.now() - 1000;
  const backup = blobObj([exp], { updatedAt: 1000, exportedAt: 1000 }); // old backup
  eq(importBackupJSON(JSON.stringify(backup)), true, "import succeeds");
  local = JSON.parse(store.get(KEY("uid-1")));
  check(local.updatedAt > cloudNewer, "restored local blob is stamped newer than the cloud copy");
  check(store.has(FLAG("uid-1")), "import sets the durable pending-sync flag itself");
  eq(local.transactions.length, 1, "restored data persisted locally");
  // backup stamped in the future (clock skew): stamp must still beat it
  reset();
  const futureBackup = blobObj([exp], { updatedAt: future });
  importBackupJSON(JSON.stringify(futureBackup));
  local = JSON.parse(store.get(KEY("uid-1")));
  check(local.updatedAt > future, "import stamp beats even a future-dated backup updatedAt");
  check(store.has(FLAG("uid-1")), "future-backup import still sets the pending flag");

  /* ===== 2f. pullCloudFor push: re-stamps > both, persists, clears on success ===== */
  reset();
  const cloudAt = Date.now() + 60000; // cloud stamped ahead (skew / other device)
  cloudStore.set("uid-1", blobObj([], { updatedAt: cloudAt }));
  await storage.set(KEY("uid-1"), JSON.stringify(blobObj([exp], { updatedAt: cloudAt - 1000 })));
  await storage.set(FLAG("uid-1"), "1"); // push owed -> direction "push"
  eq(await pullCloudFor({ uid: "uid-1" }), true, "pullCloudFor push succeeds");
  check(savedCalls[0].data.updatedAt > cloudAt, "push stamp is strictly newer than the cloud copy");
  local = JSON.parse(store.get(KEY("uid-1")));
  eq(local.updatedAt, savedCalls[0].data.updatedAt, "re-stamped blob persisted locally before pushing");
  check(!store.has(FLAG("uid-1")), "flag cleared only after the verified push");
  eq(seen.syncStatus, "synced", "push branch shows synced after verification");

  /* ===== 2g. pullCloudFor push failure: flag retained, error, no synced ===== */
  reset(); pushMode = "timeout";
  cloudStore.set("uid-1", blobObj([], { updatedAt: cloudAt }));
  await storage.set(KEY("uid-1"), JSON.stringify(blobObj([exp], { updatedAt: cloudAt - 1000 })));
  await storage.set(FLAG("uid-1"), "1");
  eq(await pullCloudFor({ uid: "uid-1" }), false, "pullCloudFor reports failure when the push is not verified");
  check(store.has(FLAG("uid-1")), "failed push branch retains the pending flag");
  eq(seen.syncStatus, "error", "failed push branch shows error, never synced");
  local = JSON.parse(store.get(KEY("uid-1")));
  check(local.updatedAt > cloudAt && local.transactions.length === 1, "local restore survives the failed push, re-stamped");

  console.log(`sync-push-verified: ${checks} checks pass`);
})().catch((e) => { console.error(e); process.exit(1); });
