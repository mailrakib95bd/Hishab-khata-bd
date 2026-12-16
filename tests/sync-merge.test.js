// v52: 3-way merge — web and app edit the same account; nothing is lost or resurrected.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const src = fs.readFileSync(path.join(__dirname, "..", "js", "app", "app.js"), "utf8");
const a = src.indexOf("function syncBaseKey(uid) {");
const b = src.indexOf("async function loadSyncBase(uid) {");
const ctx = {}; vm.createContext(ctx);
vm.runInContext(src.slice(a, b) + "\nthis.merge = mergeUserData; this.dir = null;", ctx);
const dirSrc = src.slice(src.indexOf("function resolveSyncDirection({"), src.indexOf("// v52 — 3-way merge sync."));
vm.runInContext(dirSrc.slice(0, dirSrc.lastIndexOf("// ----")) + "\nthis.dir = resolveSyncDirection;", ctx);
const J = (x) => JSON.parse(JSON.stringify(x));
const t = (id, amount) => ({ id, type: "expense", amount });
const base = { transactions: [t("a", 10), t("b", 20), t("c", 30)], budget: 100, debts: [{ id: "d1", repayments: [{ id: "r1" }] }], readNoticeIds: ["n1"] };
// app adds x, deletes b; web adds y, edits c, repays d1, changes budget
const app = J(base); app.transactions = [t("a", 10), t("c", 30), t("x", 5)];
const web = J(base); web.transactions = [t("a", 10), t("b", 20), t("c", 99), t("y", 7)]; web.budget = 150;
web.debts[0].repayments.push({ id: "r2" }); web.readNoticeIds.push("n2");
const m = J(ctx.merge(base, app, web));
const ids = m.transactions.map((x) => x.id).sort().join(",");
assert.strictEqual(ids, "a,c,x,y", "adds from both kept, delete on app kept deleted");
assert.strictEqual(m.transactions.find((x) => x.id === "c").amount, 99, "web edit kept");
assert.strictEqual(m.budget, 150);
assert.strictEqual(m.debts[0].repayments.length, 2);
assert.strictEqual(m.readNoticeIds.length, 2);
// symmetric: merging from the web side gives the same records
const m2 = J(ctx.merge(base, web, app));
assert.strictEqual(m2.transactions.map((x) => x.id).sort().join(","), "a,c,x,y");
// edit beats delete
const e1 = J(base); e1.transactions = [t("a", 10), t("c", 30)];
const e2 = J(base); e2.transactions[1] = t("b", 21);
assert.ok(J(ctx.merge(base, e1, e2)).transactions.some((x) => x.id === "b" && x.amount === 21), "edit beats delete");
// clock independence
assert.strictEqual(ctx.dir({ localUpdatedAt: 9e12, cloudUpdatedAt: 1, hasLocalData: true, hasBase: true, localDirty: false, cloudChanged: true }), "pull");
assert.strictEqual(ctx.dir({ hasLocalData: true, hasBase: true, localDirty: true, cloudChanged: true }), "merge");
assert.strictEqual(ctx.dir({ hasLocalData: true, hasBase: true, localDirty: false, cloudChanged: false }), "same");
console.log("sync-merge: all checks pass");
