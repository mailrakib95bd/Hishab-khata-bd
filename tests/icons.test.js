// Icon tests: Qard-e-Hasana pair + medium icons.
// - QardIcon (debts.js): receivable = coin-plant (giving grows), payable =
//   descending coins (taking a loan shrinks). No hand emoji anywhere.
// - MethodIcon (app.js): real logo images for bkash/nagad/rocket, clean
//   SVG marks for cash/bank/card, named-account logos via providerOf.
// - Dashboard wallet tiles use MethodIcon (real logos / SVG marks).
// - Items 1-10 (2026-12-10): logo rows under the Planning contribution,
//   Bazar payment, entry-account and search-method selects; debt-repayment
//   rows show the medium logo; logo-less providers (Visa/Mastercard incl.)
//   get brand-coloured text marks instead of coloured circles; Bazar menu +
//   tabs, Planning action rows, Timeline transfer rows and the Settings sync
//   status use line-drawn SVG marks instead of emoji.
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
check(swSrc.includes('hisab-khata-v51'), "service worker cache must be v51 (live is already v50, so v51 forces phones to fetch the new JS)");

/* ---------------- load the real Icon + ICON_PATHS from app.js ---------------- */
const iconPathsStart = appSrc.indexOf("const ICON_PATHS = {");
assert(iconPathsStart !== -1, "ICON_PATHS not found in app.js");
const iconFnStart = appSrc.indexOf("function Icon(", iconPathsStart);
assert(iconFnStart !== -1, "Icon not found in app.js");
const iconFnEnd = appSrc.indexOf("\n}\n", iconFnStart);
assert(iconFnEnd !== -1, "Icon end not found");
const iconRegion = appSrc.slice(iconPathsStart, iconFnEnd + 3);
const iconSandbox = { React, Fragment, console };
iconSandbox.window = iconSandbox;
vm.createContext(iconSandbox);
vm.runInContext(iconRegion + "\nthis.__Icon = Icon;", iconSandbox);
const Icon = iconSandbox.__Icon;
assert(typeof Icon === "function", "Icon not found in app.js region");
vm.runInContext("this.__AccountLogo = AccountLogo;", appSandbox);
const AccountLogo = appSandbox.__AccountLogo;
assert(typeof AccountLogo === "function", "AccountLogo not found in app.js region");

/* ---------------- Icon: the new sync/transfer marks ---------------- */
const iconPath = (name) => { const t = expand(Icon({ name, size: 16 })); return t && t.host === "svg" ? t : null; };
check(iconPath("check") && find(iconPath("check"), (n) => n.host === "path" && String(n.props.d || "").startsWith("M20 6")).length === 1, "Icon(check) must be a checkmark svg");
check(iconPath("warn") && find(iconPath("warn"), (n) => n.host === "path" && String(n.props.d || "").includes("10.29")).length === 1, "Icon(warn) must be a warning-triangle svg");
check(iconPath("clock") && find(iconPath("clock"), (n) => n.host === "circle" && String(n.props.r) === "9").length === 1, "Icon(clock) must be a clock svg");
check(iconPath("cloud") && find(iconPath("cloud"), (n) => n.host === "path" && String(n.props.d || "").startsWith("M18 10")).length === 1, "Icon(cloud) must be a cloud svg");
check(iconPath("cloudOff") && find(iconPath("cloudOff"), (n) => n.host === "path" && String(n.props.d || "").includes("M22.61")).length === 1, "Icon(cloudOff) must be a cloud-off svg");
check(iconPath("transfer") && find(iconPath("transfer"), (n) => n.host === "path" && String(n.props.d || "").startsWith("M7 7")).length === 1, "Icon(transfer) must be the swap-arrows svg");

/* ---------------- AccountLogo: logo-less providers get text marks ---------------- */
const visaTree = expand(AccountLogo({ account: { name: "ভিসা কার্ড", type: "card", provider: "visa" }, size: 30 }));
check(hasText(visaTree, "VISA"), "Visa account must show the VISA wordmark");
check(visaTree.props.style && visaTree.props.style.color === "#1A1F71" && !visaTree.props.style.borderRadius, "Visa wordmark must be navy text, not a coloured circle");
const mcTree = expand(AccountLogo({ account: { name: "মাস্টারকার্ড", type: "card", provider: "master" }, size: 30 }));
const mcFills = find(mcTree, (n) => n.host === "circle").map((n) => n.props.fill);
check(mcFills.includes("#EB001B") && mcFills.includes("#F79E1B"), "Mastercard must show the red + yellow circles, got " + JSON.stringify(mcFills));
const siblTree = expand(AccountLogo({ account: { name: "SIBL", type: "bank", provider: "sibl" }, size: 30 }));
check(hasText(siblTree, "SIBL"), "logo-less bank must show its abbreviation as text");
check(siblTree.props.style && !siblTree.props.style.borderRadius && !siblTree.props.style.background, "logo-less bank text mark must not be a coloured circle");
const amexTree = expand(AccountLogo({ account: { name: "আমেরিকান এক্সপ্রেস", type: "card", provider: "amex" }, size: 30 }));
check(find(amexTree, (n) => n.host === "img" && n.props.src === "assets/logos/amex.png").length === 1, "Amex (has a logo file) must still show its real logo");

/* ---------------- items 1+8: Planning contribution form + action rows ---------------- */
const planningSrc = fs.readFileSync(path.join(__dirname, "..", "js", "family", "family-planning.js"), "utf8");
check(!planningSrc.includes("const pmIcon = fpMethodIcon(paymentMethod);"), "planning contribution form must not have a separate payment-method selector any more (one selector: the account, labelled পেমেন্ট মাধ্যম)");
check(!planningSrc.includes("setPaymentMethod"), "planning contribution form must not keep paymentMethod state — the method is derived at save time");
check(planningSrc.includes('h("label", { style: S.label }, "পেমেন্ট মাধ্যম")'), "planning contribution form's only payment field must be labelled পেমেন্ট মাধ্যম");
check(planningSrc.includes("FPCore.paymentMethodOfPayAccount(payAccount, payOptions)"), "planning contribution form must derive the stored method from the chosen account at save time");
check(!planningSrc.includes('h("label", { style: S.label }, "কোন অ্যাকাউন্ট থেকে টাকা যাবে")'), "planning contribution form must not show the old 'কোন অ্যাকাউন্ট থেকে টাকা যাবে' label any more");
check(planningSrc.includes("const paIcon = wallet ? fpSelIcon(payAccount, payOptions) : null;"), "planning contribution form must resolve the pay-account logo from payOptions (bank-filtered)");
check(planningSrc.includes("h(FPMark, { name: icon, size: 18 })"), "planning action rows must render FPMark");
check(planningSrc.includes('{ icon: "people", label: "সদস্যদের অবদান"'), "planning members row must use the people mark");
check(planningSrc.includes('{ icon: "receipt", label: "খরচের হিসাব"'), "planning expenses row must use the receipt mark");
check(planningSrc.includes('{ icon: "list", label: "ইতিহাস / অডিট লগ"'), "planning history row must use the list mark");
check(planningSrc.includes('{ icon: "check", label: "অনুমোদন করুন"'), "planning approve row must use the check mark");
check(planningSrc.includes('{ icon: "star", label: "সম্পন্ন করুন"'), "planning complete row must use the star mark");
check(planningSrc.includes('{ icon: "edit", label: "সম্পাদনা"'), "planning edit row must use the pencil mark");
check(planningSrc.includes('{ icon: "bell", label: "অনুমোদন কেন্দ্র"'), "planning approval-centre row must use the bell mark");
check(planningSrc.includes('{ icon: "shield", label: `অবদান যাচাই'), "planning verify-contributions row must use the shield mark");
check(planningSrc.includes("bell: [h(\"path\", { d: \"M18 8A6 6"), "FPMark must define a bell mark");
check(planningSrc.includes("shield: [h(\"path\", { d: \"M12 22s8-4 8-10"), "FPMark must define a shield mark");
check(!planningSrc.includes('{ icon: "👨‍👩‍👧", label: "সদস্যদের অবদান"'), "planning action rows must not use the family emoji anymore");

/* ---------------- items 2+7: Bazar payment dropdown, menu + tabs ---------------- */
const bazarSrc = fs.readFileSync(path.join(__dirname, "..", "js", "family", "family-bazar.js"), "utf8");
check(bazarSrc.includes("fbSelIcon(payment, payOptions)"), "bazar payment dropdown must show the selected-account logo row");
check(bazarSrc.includes("h(FBMark, { name: ic, size: 24 })"), "bazar menu must render FBMark");
check(bazarSrc.includes("h(FBMark, { name: ic, size: 19 })"), "bazar bottom tabs must render FBMark");
check(bazarSrc.includes('["box", "পণ্য তালিকা"'), "bazar menu must use the box mark for products");
check(bazarSrc.includes('["tag", "ক্যাটাগরি"'), "bazar menu must use the tag mark for categories");
check(bazarSrc.includes('["coin", "মাসিক বাজেট"'), "bazar menu must use the coin mark for budget");
check(bazarSrc.includes('[["home", "home", "হোম"], ["bazar", "cart", "বাজার"], ["reports", "chart", "রিপোর্ট"], ["family", "people", "পরিবার"], ["more", "gear", "আরও"]]'), "bazar tabs must use mark keys, not emoji");
check(!bazarSrc.includes('["📦", "পণ্য তালিকা"'), "bazar menu must not use the 📦 emoji anymore");
check(!bazarSrc.includes('[["home", "🏠", "হোম"]'), "bazar tabs must not use the 🏠 emoji anymore");

/* ---------------- item 3: debt repayment rows show the medium logo ---------------- */
check(debtsSrc.includes('selIcon(r.accountId ? `a:${r.accountId}` : `m:${r.method || "cash"}`, userAccounts)'), "debt repayment rows must show the medium logo via selIcon");

/* ---------------- item 4: entry-form account select shows the logo ---------------- */
check(appSrc.includes("const selectedAcc = accountId ? (methodAccounts || []).find((a) => a.id === accountId) || null : null;"), "entry form must resolve the selected account");
check(appSrc.includes("React.createElement(AccountLogo, { account: selectedAcc, size: 20 })"), "entry-form account select must show the selected account logo");

/* ---------------- item 5: search method dropdown shows the logo ---------------- */
check(searchSrc.includes("React.createElement(MethodIcon, { methodKey: method, size: 16 })"), "search method dropdown must show the selected medium logo");
check(searchSrc.includes('method !== "all" && (React.createElement("div"'), "search logo row must appear only when a medium is chosen");

/* ---------------- item 6: no coloured abbr circles left ---------------- */
check(!appSrc.includes('borderRadius: "50%", background: p.color'), "AccountLogo must not render the coloured abbr circle anymore");

/* ---------------- item 9: timeline transfer rows use the transfer mark ---------------- */
check(appSrc.includes('React.createElement(Icon, { name: "transfer", size: 20 })'), "timeline transfer rows must use the transfer mark");
check(!appSrc.includes('styles.txIcon }, "🔁"'), "timeline transfer rows must not use the 🔁 emoji");

/* ---------------- item 10: settings sync status uses Icon marks ---------------- */
const settingsSrc = fs.readFileSync(path.join(__dirname, "..", "js", "app", "settings.js"), "utf8");
check(settingsSrc.includes('React.createElement(Icon, { name: "cloudOff", size: 13 })'), "sync status must show a cloud-off mark when offline");
check(settingsSrc.includes('React.createElement(Icon, { name: "warn", size: 13 })'), "sync status must show a warning mark on failure");
check(settingsSrc.includes('React.createElement(Icon, { name: "clock", size: 13 })'), "sync status must show a clock mark while pending");
check(settingsSrc.includes('React.createElement(Icon, { name: "check", size: 13 })'), "sync status must show a check mark when synced");
check(!settingsSrc.includes("📴 অফলাইন"), "sync status must not use the 📴 emoji");
check(!settingsSrc.includes("☁️ সিঙ্ক হচ্ছে"), "sync status must not use the ☁️ emoji");
check(!settingsSrc.includes("⏳ অপেক্ষমাণ"), "sync status must not use the ⏳ emoji");
check(!settingsSrc.includes("✓ সিঙ্ক সম্পন্ন"), "sync status must not use the ✓ text mark");

console.log("✓ icons: Qard pair + medium logos + items 1-10 (" + checks + " checks)");
