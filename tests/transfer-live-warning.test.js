// Regression test: TransferForm live balance warning (bug 6 fix).
// Typing an amount larger than the source balance must show the warning
// immediately — and must NOT crash the form. A useMemo placed above the
// parseSel/selLabel definitions crashes on the first keystroke that makes
// the amount positive (TDZ ReferenceError), blanking the whole app —
// exactly what the 2026-12-02 phone video showed. Run:
// node tests/transfer-live-warning.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

/* ---------------- mini React (same idea as ui-smoke) ---------------- */
const Fragment = Symbol("Fragment");
let root = null, dirty = false, tree = null;
const store = new Map();
let cur = null;
function h(type, props, ...kids) { props = props || {}; const children = kids.length === 1 ? kids[0] : kids; return { type, props: Object.assign({}, props, kids.length ? { children } : {}) }; }
function slot() { const s = cur.slots; const i = cur.i++; return { s, i }; }
function same(a, b) { return a && b && a.length === b.length && a.every((x, k) => Object.is(x, b[k])); }
const React = {
  createElement: h, Fragment,
  useState(init) { const { s, i } = slot(); if (!(i in s)) s[i] = typeof init === "function" ? init() : init; const fiber = cur;
    return [s[i], (v) => { const nv = typeof v === "function" ? v(s[i]) : v; if (nv !== s[i]) { s[i] = nv; schedule(); } }]; },
  useRef(init) { const { s, i } = slot(); if (!(i in s)) s[i] = { current: init }; return s[i]; },
  useMemo(fn, deps) { const { s, i } = slot(); if (!s[i] || !same(s[i].deps, deps)) s[i] = { v: fn(), deps }; return s[i].v; },
  useCallback(fn, deps) { const { s, i } = slot(); if (!s[i] || !same(s[i].deps, deps)) s[i] = { v: fn, deps }; return s[i].v; },
  useEffect(fn, deps) { const { s, i } = slot(); if (!s[i] || !deps || !same(s[i].deps, deps)) { s[i] = { deps }; pending.push(fn); } },
};
const pending = [];
function schedule() { if (!dirty) { dirty = true; Promise.resolve().then(() => { dirty = false; render(); }); } }
function expand(el, p) {
  if (el == null || el === false || el === true) return null;
  if (typeof el === "string" || typeof el === "number") return String(el);
  if (Array.isArray(el)) return { host: "list", kids: el.map((k, n) => expand(k, p + "." + n)) };
  if (typeof el.type === "function") {
    const pk = p + "#" + (el.type.name || "anon"); let f = store.get(pk); if (!f) store.set(pk, (f = { slots: [] }));
    const prev = cur; cur = f; f.i = 0;
    let out; try { out = el.type(el.props); } finally { cur = prev; }
    return { comp: el.type.name, kids: [expand(out, p + "/c")] };
  }
  const ch = el.props.children;
  return { host: el.type === Fragment ? "frag" : el.type, props: el.props, kids: [].concat(ch == null ? [] : ch).map((k, n) => expand(k, p + "/" + n)) };
}
function render() { store.forEach((f) => (f.seen = false)); tree = expand(root, "r"); while (pending.length) { const fn = pending.shift(); fn(); } }
const text = (n) => (n == null ? "" : typeof n === "string" ? n : (n.kids || []).map(text).join(" "));
function find(n, pred, out = []) { if (!n || typeof n === "string") return out; if (pred(n)) out.push(n); (n.kids || []).forEach((k) => find(k, pred, out)); return out; }
async function tick(n = 6) { for (let i = 0; i < n; i++) { await new Promise((r) => setTimeout(r, 0)); } render(); }

/* ---------------- globals TransferForm needs ---------------- */
const METHODS = [
  { key: "cash", label: "ক্যাশ" }, { key: "bank", label: "ব্যাংক" },
  { key: "bkash", label: "বিকাশ" }, { key: "nagad", label: "নগদ" },
  { key: "rocket", label: "রকেট" }, { key: "card", label: "কার্ড" },
];
const methodLabel = (m) => (METHODS.find((x) => x.key === m) || {}).label || m;
const styles = new Proxy({}, { get: () => ({}) });
const ModalShell = ({ children }) => h("div", null, children);
// debts.js calls these app.js globals at render time (selIcon shows the
// chosen medium/account's logo beside the transfer selects) — in the real
// app app.js is loaded before anything renders; here they are stubs.
const AccountLogo = ({ account }) => h("span", null, (account || {}).name || "");
const MethodIcon = ({ methodKey, label }) => h("span", null, label || methodKey || "");
const sandbox = {
  React, Fragment,
  useState: React.useState, useMemo: React.useMemo, useRef: React.useRef,
  useCallback: React.useCallback, useEffect: React.useEffect,
  styles, METHODS, methodLabel,
  todayStr: () => "2026-12-02", nowTimeStr: () => "13:00",
  ModalShell, AccountLogo, MethodIcon,
  console,
};
sandbox.window = sandbox;
vm.createContext(sandbox);

/* ---------------- load the real debts.js, take TransferForm ---------------- */
const src = fs.readFileSync(path.join(__dirname, "..", "js", "app", "debts.js"), "utf8");
vm.runInContext(src + "\nthis.__TransferForm = TransferForm;", sandbox);
const TransferForm = sandbox.__TransferForm;
assert(typeof TransferForm === "function", "TransferForm not found in debts.js");

/* ---------------- render + type ---------------- */
(async () => {
  // cash balance 1,154 — the check the form itself uses on save
  const onCheckBalance = (method, amount) => amount <= 1154;
  const onCheckDynamicBalance = () => true;
  root = h(TransferForm, { onClose: () => {}, onSave: () => {}, onCheckBalance, onCheckDynamicBalance, userAccounts: [] });
  render();

  const amountInput = () => find(tree, (x) => x.host === "input" && x.props.type === "number")[0];
  assert(amountInput(), "amount input not found");

  // a small amount fits — no warning, no crash
  amountInput().props.onChange({ target: { value: "4" } });
  await tick();
  assert(!text(tree).includes("এত টাকা নেই"), "warning shown for affordable amount");

  // an amount larger than the balance warns LIVE, before any save tap
  amountInput().props.onChange({ target: { value: "99999" } });
  await tick();
  assert(text(tree).includes("ক্যাশ-এ এত টাকা নেই"), "live warning missing for 99999 from cash 1154:\n" + text(tree).slice(0, 600));

  // back to an affordable amount clears it again
  amountInput().props.onChange({ target: { value: "100" } });
  await tick();
  assert(!text(tree).includes("এত টাকা নেই"), "warning stuck after amount fixed");

  console.log("✓ transfer live-warning: no crash on typing, warning appears live and clears");
})();
