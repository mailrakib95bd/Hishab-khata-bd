const assert = require("assert"), fs = require("fs"), vm = require("vm");
const src = fs.readFileSync(__dirname + "/../js/app/app.js", "utf8");
const grab = (n) => { const i = src.indexOf("function " + n + "("); let d = 0, j = src.indexOf("{", i); for (let k = j; k < src.length; k++) { if (src[k] === "{") d++; if (src[k] === "}" && --d === 0) return src.slice(i, k + 1); } };
const payFieldsOf = (pay) => (String(pay || "").indexOf("a:") === 0 ? { method: "cash", accountId: String(pay).slice(2) } : { method: String(pay || "m:cash").replace(/^m:/, "") || "cash", accountId: null });
const ctx = { payFieldsOf }; vm.createContext(ctx); vm.runInContext(grab("applyPlanContributionsToTransactions"), ctx);
const f = ctx.applyPlanContributionsToTransactions; let n = 0; const mk = () => "id" + ++n;
const plan = (st, extra) => [{ title: "ঈদ", contributions: [Object.assign({ id: "c1", memberUid: "me", claimedAmount: 500, date: "2026-11-01", payAccount: "a:dbbl", status: st }, extra)] }];
const old = [{ id: "x", type: "income", amount: 9 }];
let t = f(old, plan("pending"), "me", "family_plan", mk, 1); assert.strictEqual(t, old, "pending: no change");
t = f(old, plan("approved"), "me", "family_plan", mk, 1); assert.strictEqual(t.length, 2); assert.strictEqual(t[1].amount, 500); assert.strictEqual(t[1].accountId, "dbbl");
const t2 = f(t, plan("approved"), "me", "family_plan", mk, 1); assert.strictEqual(t2, t, "idempotent");
const t3 = f(t, plan("partial", { receivedAmount: 300 }), "me", "family_plan", mk, 1); assert.strictEqual(t3[1].amount, 300);
const t4 = f(t, plan("rejected"), "me", "family_plan", mk, 1); assert.strictEqual(t4.length, 1, "rejected refunds"); assert.strictEqual(t4[0], old[0]);
assert.strictEqual(f(old, plan("approved"), "other", "k", mk, 1), old, "others' contributions ignored");
assert.strictEqual(f(old, plan("approved", { payAccount: null }), "me", "k", mk, 1), old, "old contributions untouched");
console.log("plan-wallet: 7 passed");

/* N2 — Planning account dropdowns must never offer bank accounts (2026-12-09):
 * makeFamilyWallet gains planningOptions: every wallet option EXCEPT the
 * generic "m:bank" medium and every named account whose type is "bank"
 * (DBBL, Basic Bank, ...). The plain options list (Family Bazar etc.) is
 * untouched — only Planning uses planningOptions. */
const cstOf = (name) => { const a = src.indexOf("const " + name + " ="); assert(a !== -1, name + " not found"); const b = src.indexOf("\n];", a); const c = src.indexOf(";\n", a); return src.slice(a, (src.slice(a, a + 40).includes("[") && b !== -1 && b < c + 400 ? b + 3 : c + 2)); };
const wctx = {}; vm.createContext(wctx);
vm.runInContext([cstOf("METHODS"), cstOf("toPaisa"), cstOf("hasEnough"), cstOf("payValueOfTx"), cstOf("payFieldsOf"), grab("methodLabel"),
  grab("computeAccountBalances"), grab("computeDynamicAccountBalances"), grab("legacyWalletBalance"), grab("dynamicWalletBalance"), grab("computeWalletTotal"), grab("makeFamilyWallet"),
  "this.api = { computeAccountBalances, computeDynamicAccountBalances, makeFamilyWallet };"].join("\n"), wctx);
const W = wctx.api;
const userAccounts = [
  { id: "dbbl", name: "DBBL", type: "bank", openingBalance: 68000, active: true },
  { id: "basicbank", name: "Basic Bank", type: "bank", openingBalance: 5000, active: true },
  { id: "bkashp", name: "বিকাশ পার্সোনাল", type: "mfs", provider: "bkash", openingBalance: 1000, active: true },
  { id: "nagad2", name: "নগদ ২", type: "mfs", provider: "nagad", openingBalance: 1000, active: true },
];
const opening = { cash: 1154, bkash: 10530, nagad: 8400, rocket: 10010, bank: 0, card: 0 };
const w = W.makeFamilyWallet({
  accounts: W.computeAccountBalances([], opening, [], [], userAccounts),
  dynamicBalances: W.computeDynamicAccountBalances([], userAccounts, [], []),
  accountOpening: opening, transactions: [], transfers: [], debts: [], userAccounts,
});
const optValues = w.options.map((o) => o.value);
assert.ok(optValues.includes("m:bank"), "the plain options list still offers the bank medium (Bazar etc. unchanged)");
assert.ok(optValues.includes("a:dbbl") && optValues.includes("a:basicbank"), "the plain options list still offers the named bank accounts");
assert.strictEqual(w.options.find((o) => o.value === "a:dbbl").balance, 68000, "DBBL balance is ৳68,000 in the plain list");
const planValues = w.planningOptions.map((o) => o.value);
assert.ok(!planValues.includes("m:bank"), "planningOptions must not offer the generic bank medium");
assert.ok(!planValues.includes("a:dbbl") && !planValues.includes("a:basicbank"), "planningOptions must not offer any bank-type named account");
["m:cash", "m:bkash", "m:nagad", "m:rocket", "m:card", "a:bkashp", "a:nagad2"].forEach((v) => assert.ok(planValues.includes(v), "planningOptions must still offer " + v));
assert.strictEqual(w.planningOptions.find((o) => o.value === "a:bkashp").balance, 1000);
console.log("plan-wallet: N2 planningOptions (no bank accounts in Planning) passed");
