// Icon tests: Qard-e-Hasana pair + medium icons.
// - QardIcon (debts.js): receivable = coin-plant (giving grows), payable =
//   descending coins (taking a loan shrinks). No hand emoji anywhere.
// - MethodIcon (app.js): real logo images for bkash/nagad/rocket, clean
//   SVG marks for cash/bank/card, named-account logos via providerOf.
// - Dashboard wallet tiles must stay untouched.
// Run: node tests/icons.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

/* ---------------- mini React (same idea as ui-smoke) ---------------- */
const Fragment = Symbol("Fragment");
function h(type, props, ...kids) { props = props || {}; const children = kids.length === 1 ? kids[0] : kids; return { type, props: Object.assign({}, props, kids.length ? { children } : {}) }; }
const React = {
  createElement: h, Fragment,
  useState(init) { return [typeof init === "function" ? init() : init, () => {}]; },
  useRef(init) { return { current: init }; },
  useMemo(fn) { return fn(); },
  useCallback(fn) { return fn; },
  useEffect() {},
};
function expand(el) {
  if (el == null || el === false || el === true) return null;
  if (typeof el === "string" || typeof el === "number") return String(el);
  if (Array.isArray(el)) return { host: "list", kids: el.map(expand) };
  if (typeof el.type === "function") return { comp: el.type.name || "anon", kids: [expand(el.type(el.props))] };
  const ch = el.props.children;
  return { host: el.type === Fragment ? "frag" : el.type, props: el.props, kids: [].concat(ch == null ? [] : ch).map(expand) };
}
const text = (n) => (n == null ? "" : typeof n === "string" ? n : (n.kids || []).map(text).join(" "));
function find(n, pred, out = []) { if (!n || typeof n === "string") return out; if (pred(n)) out.push(n); (n.kids || []).forEach((k) => find(k, pred, out)); return out; }
const circles = (tree) => find(tree, (n) => n.host === "circle").map((n) => n.props.r);
const hasText = (tree, s) => text(tree).includes(s);

/* ---------------- load the real debts.js, take QardIcon + selIcon ---------------- */
const METHODS = [
  { key: "cash", label: "ক্যাশ" }, { key: "bank", label: "ব্যাংক" },
  { key: "bkash", label: "বিকাশ" }, { key: "nagad", label: "নগদ" },
  { key: "rocket", label: "রকেট" }, { key: "card", label: "কার্ড" },
];
const methodLabel = (m) => (METHODS.find((x) => x.key === m) || {}).label || m;
const styles = new Proxy({}, { get: () => ({}) });
const ModalShell = ({ children }) => h("div", null, children);
const debtsSandbox = {
  React, Fragment,
  useState: React.useState, useMemo: React.useMemo, useRef: React.useRef,
  useCallback: React.useCallback, useEffect: React.useEffect,
  styles, METHODS, methodLabel,
  todayStr: () => "2026-12-02", nowTimeStr: () => "13:00",
  formatTaka: (n) => String(n), formatDateBn: () => ({ full: "" }), formatTimeBn: () => "",
  debtRemaining: () => 0, debtDueInfo: () => null,
  Icon: () => null, AccountLogo: () => null, MethodIcon: () => null,
  ModalShell, console,
};
debtsSandbox.window = debtsSandbox;
vm.createContext(debtsSandbox);
const debtsSrc = fs.readFileSync(path.join(__dirname, "..", "js", "app", "debts.js"), "utf8");
vm.runInContext(debtsSrc + "\nthis.__QardIcon = QardIcon;\nthis.__selIcon = selIcon;", debtsSandbox);
const QardIcon = debtsSandbox.__QardIcon;
const selIcon = debtsSandbox.__selIcon;
assert(typeof QardIcon === "function", "QardIcon not found in debts.js");
assert(typeof selIcon === "function", "selIcon not found in debts.js");

/* ---------------- load the real MethodIcon region from app.js ---------------- */
const appSrc = fs.readFileSync(path.join(__dirname, "..", "js", "app", "app.js"), "utf8");
const regionStart = appSrc.indexOf("const ACCOUNT_PROVIDERS = {");
assert(regionStart !== -1, "ACCOUNT_PROVIDERS not found in app.js");
const methodIconStart = appSrc.indexOf("function MethodIcon(", regionStart);
assert(methodIconStart !== -1, "MethodIcon not found in app.js");
const methodIconEnd = appSrc.indexOf("\n}\n", methodIconStart);
assert(methodIconEnd !== -1, "MethodIcon end not found");
const region = appSrc.slice(regionStart, methodIconEnd + 3);
const appSandbox = { React, Fragment, console };
appSandbox.window = appSandbox;
vm.createContext(appSandbox);
vm.runInContext(region + "\nthis.__MethodIcon = MethodIcon;\nthis.__providerOf = providerOf;", appSandbox);
const MethodIcon = appSandbox.__MethodIcon;
assert(typeof MethodIcon === "function", "MethodIcon not found in app.js region");

let checks = 0;
function check(cond, msg) { assert(cond, msg); checks += 1; }

/* ---------------- QardIcon: receivable = coin-plant ---------------- */
const plant = expand(QardIcon({ type: "receivable", size: 26 }));
check(plant.host === "svg" && plant.props.viewBox === "0 0 120 120", "plant must be an svg with viewBox 0 0 120 120");
check(plant.props.width === 26 && plant.props.height === 26, "plant size prop must set width/height");
check(circles(plant).includes(19), "plant must have a big fruit coin (r=19)");
check(find(plant, (n) => n.host === "path" && String(n.props.d || "").startsWith("M58 90")).length === 1, "plant must have its stem path");
check(hasText(plant, "৳"), "plant fruit coin must carry ৳");
check(find(plant, (n) => n.host === "polygon" && n.props.points === "100,8 94,18 106,18").length === 1, "plant must have the up arrowhead");
check(!text(plant).includes("🤲") && !text(plant).includes("🤝"), "plant must not contain hand emoji");

/* ---------------- QardIcon: payable = descending coins ---------------- */
const shrink = expand(QardIcon({ type: "payable", size: 26 }));
check(shrink.host === "svg", "debt icon must be an svg");
const rs = find(shrink, (n) => n.host === "circle" && n.props.fill === "#F9D658").map((n) => n.props.r);
check(rs.length === 3 && rs[0] === 19 && rs[1] === 13 && rs[2] === 9, "debt coins must shrink 19 -> 13 -> 9, got " + JSON.stringify(rs));
check(hasText(shrink, "৳"), "debt big coin must carry ৳");
check(find(shrink, (n) => n.host === "polygon" && n.props.points === "96,84 90,74 102,74").length === 1, "debt icon must have the down arrowhead");
check(!text(shrink).includes("🤲") && !text(shrink).includes("🤝"), "debt icon must not contain hand emoji");
const def = expand(QardIcon({ type: "payable" }));
check(def.props.width === 26, "QardIcon default size must be 26");

/* ---------------- selIcon resolves "m:" / "a:" selections ---------------- */
check(text(expand(selIcon("m:bkash", []))).includes("বিকাশ"), "selIcon m:bkash must resolve to the bkash label");
check(selIcon("m:nope", []) === null, "selIcon must return null for an unknown method");
check(selIcon("a:missing", []) === null, "selIcon must return null for a missing account");

/* ---------------- MethodIcon: real logos ---------------- */
for (const key of ["bkash", "nagad", "rocket"]) {
  const tree = expand(MethodIcon({ methodKey: key, label: key, size: 20 }));
  const imgs = find(tree, (n) => n.host === "img");
  check(imgs.length === 1 && imgs[0].props.src === "assets/logos/" + key + ".png", "MethodIcon(" + key + ") must show its real logo, got " + JSON.stringify(imgs.map((i) => i.props.src)));
}

/* ---------------- MethodIcon: SVG marks for cash/bank/card ---------------- */
const cashTree = expand(MethodIcon({ methodKey: "cash", size: 20 }));
check(cashTree.host === "svg" && find(cashTree, (n) => n.host === "rect").length === 1, "MethodIcon(cash) must be a banknote svg");
const bankTree = expand(MethodIcon({ methodKey: "bank", size: 20 }));
check(bankTree.host === "svg" && find(bankTree, (n) => n.host === "path" && String(n.props.d || "").startsWith("M3 9.5")).length === 1, "MethodIcon(bank) must be a building svg");
const cardTree = expand(MethodIcon({ methodKey: "card", size: 20 }));
check(cardTree.host === "svg" && find(cardTree, (n) => n.host === "rect").length === 1, "MethodIcon(card) must be a card svg");
check(MethodIcon({ methodKey: "other", size: 20 }) === null, "MethodIcon(other) must be null");

/* ---------------- MethodIcon: named accounts resolve via providerOf ---------------- */
const bkashAcc = expand(MethodIcon({ account: { name: "বিকাশ পার্সোনাল", type: "mfs", provider: "bkash" }, size: 20 }));
check(find(bkashAcc, (n) => n.host === "img" && n.props.src === "assets/logos/bkash.png").length === 1, "named bKash account must show the bkash logo");
const dbblAcc = expand(MethodIcon({ account: { name: "DBBL", type: "bank", provider: "dbbl" }, size: 20 }));
check(find(dbblAcc, (n) => n.host === "img" && n.props.src === "assets/logos/dbbl.png").length === 1, "named DBBL account must show the dbbl logo");
const unknownAcc = expand(MethodIcon({ account: { name: "অজানা অ্যাকাউন্ট" }, size: 20 }));
check(hasText(unknownAcc, "💰"), "unknown account must fall back to the 💰 mark");

/* ---------------- dashboard tiles: real logos, not coloured circles ---------------- */
const bkashTile = expand(MethodIcon({ methodKey: "bkash", label: "বিকাশ", size: 30 }));
check(find(bkashTile, (n) => n.host === "img" && n.props.src === "assets/logos/bkash.png").length === 1, "dashboard bkash tile must show the real bkash logo");
const tileWrap = find(bkashTile, (n) => n.host === "span" && n.props.style && n.props.style.height === 30);
check(tileWrap.length === 1, "dashboard logo chip must be 30 tall like the named-account tiles");
const cashTile = expand(MethodIcon({ methodKey: "cash", label: "ক্যাশ", size: 30 }));
check(cashTile.host === "svg" && cashTile.props.width === 30, "dashboard cash tile must show the banknote mark at 30");

/* ---------------- static checks: no hand emoji left in debt UI ---------------- */
check(!debtsSrc.includes("🤲") && !debtsSrc.includes("🤝"), "debts.js must not contain 🤲/🤝 anymore");
check(appSrc.includes('React.createElement(QardIcon, { type: tx.debtType'), "TxRow debt entries must use QardIcon");
check(!appSrc.includes('tx.debtType === "receivable" ? "🤲"'), "TxRow must not use 🤲 for debt entries");
check(appSrc.includes('React.createElement(MethodIcon, { methodKey: a.key, label: a.label, size: 30 })'), "dashboard generic tiles must use MethodIcon");
check(!appSrc.includes("ACCOUNT_ICONS"), "ACCOUNT_ICONS (coloured-circle emoji) must be gone");
const searchSrc = fs.readFileSync(path.join(__dirname, "..", "js", "app", "reports-search.js"), "utf8");
check(searchSrc.includes("React.createElement(MethodIcon, { methodKey: m.key"), "search quick-filter chips must use MethodIcon");
const swSrc = fs.readFileSync(path.join(__dirname, "..", "sw.js"), "utf8");
check(swSrc.includes('hisab-khata-v47'), "service worker cache must be v47 (v46 belongs to the deferred planning zip)");

console.log("✓ icons: Qard pair + medium logos (" + checks + " checks)");
