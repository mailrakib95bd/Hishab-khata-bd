// Regression test: offline open must show the last account's saved data.
// The first fix (v43/v44) only remembered the UID in LAST_UID_KEY, which is
// saved when auth resolves — so an offline open whose pointer was never
// saved still showed an empty guest screen. findCachedIdentity now falls
// back to scanning the saved per-account keys, and showCachedIdentity
// applies that account's data before Firebase reports anything.
// Run: node tests/offline-cache.test.js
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

/* ---------------- fake device storage, same shapes as index.html ---------------- */
const store = new Map();
const storage = {
  async get(key) { const v = store.has(key) ? store.get(key) : null; if (v === null) return null; return { key, value: v, shared: false }; },
  async set(key, value) { store.set(key, value); return { key, value, shared: false }; },
  async delete(key) { const existed = store.has(key); store.delete(key); return { key, deleted: existed, shared: false }; },
  async list(prefix) { const keys = [...store.keys()].filter((k) => !prefix || k.startsWith(prefix)); return { keys, prefix, shared: false }; },
};

/* ---------------- sandbox: the real helpers, straight out of app.js ---------------- */
const seen = {};
const setter = (name) => (v) => { seen[name] = v; };
const sandbox = {
  window: { storage },
  console,
  useCallback: (fn) => fn,
  useRef: (init) => ({ current: init }),
  useState: (init) => [init, () => {}],
  useEffect: () => {},
  normalizeSpecialDays: (x) => x || [],
  EXPENSE_CATS: [], INCOME_CATS: [],
  loadedIdentityRef: { current: null },
  setLoaded: setter("loaded"),
  setSyncStatus: setter("syncStatus"),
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
};
sandbox.window.storage = storage;
vm.createContext(sandbox);

const pieces = [
  sliceOf('const LAST_UID_KEY = ', '\n'),
  sliceOf('const STORAGE_KEY = ', '\n'),
  sliceOf('function userDataKey(identity) {', '\n}\n'),
  sliceOf('const loadIdentityData = useCallback(async (identity) => {', '\n    }, []);'),
  sliceOf('const applyUserData = useCallback((data) => {', '\n    }, []);'),
  sliceOf('const findCachedIdentity = useCallback(async () => {', '\n    }, []);'),
  sliceOf('const showCachedIdentity = useCallback(async (uid) => {', '\n    }, [applyUserData, loadIdentityData]);'),
];
vm.runInContext(pieces.join("\n") + "\nthis.__fns = { findCachedIdentity, showCachedIdentity };", sandbox);
const { findCachedIdentity, showCachedIdentity } = sandbox.__fns;

const blob = (txs) => JSON.stringify({ transactions: txs, budget: 0, tasks: [], specialDays: [], debts: [], expenseCats: [], incomeCats: [], categoryBudgets: {}, accountOpening: {}, transfers: [], profileName: "Test", familyMembers: [], bazarItems: [], taxes: [], userAccounts: [], auditLog: [] });
const tx = { id: "t1", type: "expense", amount: 350, category: "food", date: "2026-12-02" };

(async () => {
  // 1. pointer present: LAST_UID_KEY wins, data is applied
  store.clear(); sandbox.loadedIdentityRef.current = null;
  await storage.set("hisabkhata-last-uid-v1", "uid-aaa");
  await storage.set("hisabkhata-data-v1:uid-aaa", blob([tx]));
  assert.strictEqual(await findCachedIdentity(), "uid-aaa", "pointer UID");
  assert.strictEqual(await showCachedIdentity("uid-aaa"), true, "show pointer account");
  // cross-realm objects (parsed inside the vm) fail deepStrictEqual on
  // prototype, so compare the JSON instead
  assert.strictEqual(JSON.stringify(seen.transactions), JSON.stringify([tx]), "transactions applied from cache");
  assert.strictEqual(sandbox.loadedIdentityRef.current, "uid-aaa", "identity ref set");
  assert.strictEqual(seen.syncStatus, "offline", "sync status offline");

  // 2. pointer MISSING (never saved): the scan finds the one saved account
  store.clear(); sandbox.loadedIdentityRef.current = null;
  await storage.set("hisabkhata-data-v1:uid-bbb", blob([tx]));
  await storage.set("hisabkhata-data-v1:guest", blob([]));
  assert.strictEqual(await findCachedIdentity(), "uid-bbb", "scan fallback finds the saved account");
  assert.strictEqual(await showCachedIdentity("uid-bbb"), true, "show scanned account");
  assert.strictEqual(JSON.stringify(seen.transactions), JSON.stringify([tx]), "scanned account data applied");

  // 3. nothing saved at all: no identity, nothing shown
  store.clear(); sandbox.loadedIdentityRef.current = null;
  await storage.set("hisabkhata-data-v1:guest", blob([]));
  assert.strictEqual(await findCachedIdentity(), null, "no account when only guest exists");
  assert.strictEqual(await showCachedIdentity("uid-nope"), false, "no data for unknown uid");

  // 4. already showing that identity: no-op
  store.clear(); sandbox.loadedIdentityRef.current = "uid-aaa";
  await storage.set("hisabkhata-data-v1:uid-aaa", blob([tx]));
  assert.strictEqual(await showCachedIdentity("uid-aaa"), false, "already showing");

  console.log("✓ offline cache: pointer, scan fallback, empty, and already-showing cases pass");
})();
