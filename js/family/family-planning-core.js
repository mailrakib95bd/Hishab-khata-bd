// হিসাব-খাতা — Family Planning: pure logic core.
//
// No React, no Firebase, no DOM — only data in, data out (same discipline as
// family-bazar-core.js, and unit-tested the same way: see
// family-planning.test.js). Loaded as a classic <script>; exposes
// window.FPCore (and module.exports under Node).
//
// এই ফাইলটা পরিবারের নিজস্ব permission/role ব্যবস্থা (owner/admin/member/
// viewer — family-bazar-core.js-এ আগে থেকেই আছে) পুনর্ব্যবহার করে, একটা
// সমান্তরাল নতুন সিস্টেম বানায়নি — তাই "Family Owner" মানে পরিবারের owner
// role, "Family Member" মানে member/admin, "Viewer" মানে viewer role।
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.FPCore = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";
  const BN2EN = { "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4", "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9" };
  function parseNum(v) {
    if (typeof v === "number") return isFinite(v) ? v : NaN;
    if (v == null) return NaN;
    const s = String(v).replace(/[০-৯]/g, (d) => BN2EN[d]).replace(/[,\s৳]/g, "").replace("।", ".");
    if (s === "" || !/^-?\d*\.?\d*$/.test(s)) return NaN;
    return parseFloat(s);
  }
  const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  const EN2BN = { "0": "০", "1": "১", "2": "২", "3": "৩", "4": "৪", "5": "৫", "6": "৬", "7": "৭", "8": "৮", "9": "৯" };
  // সংখ্যাকে বাংলা অঙ্কে, ভারতীয় গ্রুপিংয়ে (১০,০০,০০০) — toLocaleString("bn-BD")-এর মতো
  function toBn(n) {
    let s = String(Math.round(Number(n) || 0));
    const neg = s.startsWith("-");
    if (neg) s = s.slice(1);
    let out;
    if (s.length <= 3) out = s;
    else {
      const tail = s.slice(-3);
      let head = s.slice(0, -3);
      const parts = [];
      while (head.length > 2) { parts.unshift(head.slice(-2)); head = head.slice(0, -2); }
      if (head) parts.unshift(head);
      out = parts.join(",") + "," + tail;
    }
    return (neg ? "-" : "") + out.replace(/[0-9]/g, (d) => EN2BN[d]);
  }
  function randomId() {
    const a = "abcdefghijklmnopqrstuvwxyz0123456789";
    let s = "";
    for (let i = 0; i < 16; i++) s += a[Math.floor(Math.random() * a.length)];
    return s;
  }
  function isValidYmd(s) { return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + "T00:00:00").getTime()); }

  /* ------------------------------- constants ------------------------------ */
  const PLAN_TYPES = [
    { key: "travel", label: "ভ্রমণ", icon: "✈️" },
    { key: "home", label: "ঘর/মেরামত", icon: "🏠" },
    { key: "education", label: "শিক্ষা", icon: "🎓" },
    { key: "device", label: "ডিভাইস/ইলেকট্রনিক্স", icon: "💻" },
    { key: "vehicle", label: "যানবাহন", icon: "🚗" },
    { key: "livestock", label: "পশু/কুরবানি", icon: "🐄" },
    { key: "wedding", label: "বিবাহ", icon: "💍" },
    { key: "emergency", label: "জরুরি তহবিল", icon: "🏦" },
    { key: "device_family", label: "পরিবারের ডিভাইস", icon: "📱" },
    { key: "savings", label: "সঞ্চয়", icon: "💰" },
    { key: "other", label: "অন্যান্য", icon: "📌" },
  ];
  const PLAN_TYPE_MAP = {}; PLAN_TYPES.forEach((t) => (PLAN_TYPE_MAP[t.key] = t));

  // প্রতিটি স্ট্যাটাসের সাথে একটা রঙের ইঙ্গিত (UI pill-এর জন্য) — bg/fg আসল
  // CSS color না, শুধু semantic নাম; UI নিজের theme token-এ ম্যাপ করবে।
  const PLAN_STATUS = {
    pendingApproval: "pending_approval", changesRequested: "changes_requested", active: "active",
    targetAchieved: "target_achieved", completed: "completed", rejected: "rejected",
    paused: "paused", cancelled: "cancelled",
  };
  const PLAN_STATUS_LABEL = {
    pending_approval: { label: "পেন্ডিং", tone: "warn" },
    changes_requested: { label: "পরিবর্তন প্রয়োজন", tone: "warn" },
    active: { label: "সক্রিয়", tone: "ok" },
    target_achieved: { label: "লক্ষ্য পূর্ণ", tone: "ok" },
    completed: { label: "সম্পন্ন", tone: "neutral" },
    rejected: { label: "প্রত্যাখ্যাত", tone: "danger" },
    paused: { label: "স্থগিত", tone: "warn" },
    cancelled: { label: "বাতিল", tone: "danger" },
  };
  // "সব / সক্রিয় / পেন্ডিং / সম্পন্ন" ট্যাব (02_all_plans.png) — কোন
  // স্ট্যাটাসগুলো কোন ট্যাবে পড়ে
  const STATUS_TAB_GROUPS = {
    active: ["active", "target_achieved"],
    pending: ["pending_approval", "changes_requested"],
    completed: ["completed"],
  };

  const CONTRIBUTION_STATUS = { pending: "pending", approved: "approved", rejected: "rejected", partial: "partial" };
  const CONTRIBUTION_STATUS_LABEL = {
    pending: { label: "যাচাই অপেক্ষায়", tone: "warn" },
    approved: { label: "অনুমোদিত", tone: "ok" },
    rejected: { label: "প্রত্যাখ্যাত", tone: "danger" },
    partial: { label: "আংশিক পেয়েছি", tone: "warn" },
  };
  // পেমেন্ট মাধ্যম — মান (value) আর দেখানো নাম আলাদা: পুরোনো রেকর্ডে ক্যাশ
  // "নগদ" নামে জমা আছে, নতুন নগদ (Nagad) মাধ্যমের মান "নগদ (Nagad)" —
  // তাই তালিকায় "নগদ" দুইবার আসে না; ক্যাশ দেখায় "ক্যাশ", নগদ দেখায় "নগদ"।
  const PAYMENT_METHODS = ["ক্যাশ", "বিকাশ", "নগদ (Nagad)", "রকেট", "অন্যান্য"];
  const PAYMENT_METHOD_LABELS = {
    "ক্যাশ": "ক্যাশ",
    "নগদ": "ক্যাশ (নগদ)", // পুরোনো রেকর্ড: ক্যাশ "নগদ" নামে জমা আছে
    "বিকাশ": "বিকাশ",
    "নগদ (Nagad)": "নগদ",
    "রকেট": "রকেট",
    "ব্যাংক ট্রান্সফার": "ব্যাংক ট্রান্সফার", // পুরোনো রেকর্ড পড়ার জন্য; নতুন করে বাছা যায় না
    "অন্যান্য": "অন্যান্য",
  };
  function paymentMethodLabel(m) { return PAYMENT_METHOD_LABELS[m] || m || ""; }
  // payAccount ("m:cash" | "a:<id>") -> PAYMENT_METHODS value. The contribution
  // form has only ONE selector now (the account, labelled "পেমেন্ট মাধ্যম") —
  // the method is derived from it at save time, so the stored record and the
  // list display keep working exactly as before. A named account is matched
  // by its name hints (বিকাশ/নগদ/রকেট), the same words providerOf uses.
  const PAY_METHOD_OF_GENERIC = { cash: "ক্যাশ", bkash: "বিকাশ", nagad: "নগদ (Nagad)", rocket: "রকেট", bank: "ব্যাংক ট্রান্সফার" };
  function paymentMethodOfPayAccount(payAccount, payOptions) {
    const v = String(payAccount || "");
    if (v.indexOf("m:") === 0) return PAY_METHOD_OF_GENERIC[v.slice(2)] || "অন্যান্য";
    if (v.indexOf("a:") === 0) {
      const o = (payOptions || []).find((x) => x.value === v);
      const name = String((o && o.label) || "").toLowerCase();
      if (name.indexOf("bkash") !== -1 || name.indexOf("বিকাশ") !== -1) return "বিকাশ";
      if (name.indexOf("nagad") !== -1 || name.indexOf("নগদ") !== -1) return "নগদ (Nagad)";
      if (name.indexOf("rocket") !== -1 || name.indexOf("রকেট") !== -1) return "রকেট";
      return "অন্যান্য";
    }
    return "অন্যান্য";
  }
  const CONTRIBUTION_MODES = [
    { key: "monthly", label: "মাসিক", hint: "প্রতি মাসে একবার করে জমা দিতে হবে" },
    { key: "once", label: "একবারে", hint: "পুরো টাকা একবারেই জমা দিতে হবে" },
    { key: "both", label: "উভয়", hint: "মাসিক বা একবারে — যেকোনোভাবে জমা দেওয়া যাবে" },
  ];
  const PARTICIPANT_MODES = { all: "all", selected: "selected" };

  const EXPENSE_STATUS = { approved: "approved", pending: "pending" };

  /* --------------------------------- roles -------------------------------- */
  // পরিবারের বিদ্যমান owner/admin/member/viewer role-ব্যবস্থাই এখানে প্রযোজ্য
  const isOwnerRole = (role) => role === "owner";
  const canApprovePlan = (role) => role === "owner" || role === "admin"; // "Family Owner" অনুমোদন করে; admin-ও মালিকের প্রতিনিধি হিসেবে পারবে
  const canCreatePlan = (role) => role === "owner" || role === "admin" || role === "member"; // viewer বাদে সবাই
  const canContribute = (role) => role === "owner" || role === "admin" || role === "member";
  const isViewerRole = (role) => role === "viewer";

  /* ------------------------------ constructors ----------------------------- */
  function plan(row) {
    const r = row || {};
    return {
      id: r.id || randomId(),
      title: String(r.title || "").trim(),
      type: PLAN_TYPE_MAP[r.type] ? r.type : "other",
      icon: r.icon || (PLAN_TYPE_MAP[r.type] || PLAN_TYPE_MAP.other).icon,
      targetAmount: round2(parseNum(r.targetAmount) || 0),
      perMemberTarget: r.perMemberTarget != null && r.perMemberTarget !== "" ? round2(parseNum(r.perMemberTarget)) : null,
      startDate: r.startDate || null,
      endDate: r.endDate || null,
      description: String(r.description || "").trim(),
      participantMode: r.participantMode === PARTICIPANT_MODES.selected ? "selected" : "all",
      participantUids: Array.isArray(r.participantUids) ? r.participantUids.slice() : [],
      contributionMode: ["monthly", "once", "both"].includes(r.contributionMode) ? r.contributionMode : "both",
      expenseApprovalRequired: !!r.expenseApprovalRequired,
      status: r.status || PLAN_STATUS.pendingApproval,
      createdBy: r.createdBy || null, createdByName: r.createdByName || null, createdAt: r.createdAt || Date.now(),
      approvedBy: r.approvedBy || null, approvedByName: r.approvedByName || null, approvedAt: r.approvedAt || null,
      rejectedBy: r.rejectedBy || null, rejectedAt: r.rejectedAt || null, rejectionReason: r.rejectionReason || "",
      changesRequestedBy: r.changesRequestedBy || null, changesRequestedAt: r.changesRequestedAt || null, changesRequestNote: r.changesRequestNote || "",
      lastModifiedBy: r.lastModifiedBy || null, lastModifiedAt: r.lastModifiedAt || null,
      completedAt: r.completedAt || null,
      contributions: Array.isArray(r.contributions) ? r.contributions : [],
      expenses: Array.isArray(r.expenses) ? r.expenses : [],
      auditLog: Array.isArray(r.auditLog) ? r.auditLog : [],
    };
  }
  function contribution(row) {
    const r = row || {};
    return {
      id: r.id || randomId(),
      memberUid: r.memberUid || null, memberName: r.memberName || "",
      claimedAmount: round2(parseNum(r.claimedAmount) || 0),
      date: r.date || null, paymentMethod: r.paymentMethod || "", payAccount: r.payAccount || null, note: String(r.note || "").trim(),
      receiptName: r.receiptName || null,
      status: r.status || CONTRIBUTION_STATUS.pending,
      receivedAmount: r.receivedAmount != null ? round2(parseNum(r.receivedAmount)) : null,
      verifiedBy: r.verifiedBy || null, verifiedByName: r.verifiedByName || null, verifiedAt: r.verifiedAt || null,
      rejectionReason: r.rejectionReason || "",
      createdAt: r.createdAt || Date.now(),
    };
  }
  function expense(row) {
    const r = row || {};
    return {
      id: r.id || randomId(),
      title: String(r.title || "").trim(), amount: round2(parseNum(r.amount) || 0),
      date: r.date || null, note: String(r.note || "").trim(),
      addedBy: r.addedBy || null, addedByName: r.addedByName || "",
      status: r.status || EXPENSE_STATUS.approved,
      createdAt: r.createdAt || Date.now(),
    };
  }
  function auditEntry(actorUid, actorName, action, details) {
    return { id: randomId(), ts: Date.now(), actorUid: actorUid || null, actorName: actorName || "", action, details: details || "" };
  }
  // app.js-এর appendAudit()-এর ঠিক একই নিয়ম — ২০০-এ ক্যাপ করা, ঘূর্ণায়মান লগ
  function appendPlanAudit(log, entry) {
    const next = [...(log || []), entry];
    return next.length > 200 ? next.slice(next.length - 200) : next;
  }

  /* -------------------------------- validation ------------------------------ */
  function validatePlanDraft(draft, todayYmd) {
    const errors = [];
    const d = draft || {};
    const title = String(d.title || "").trim();
    if (!title) errors.push("পরিকল্পনার নাম লিখুন");
    else if (title.length > 60) errors.push("পরিকল্পনার নাম অনেক বড়");
    if (!PLAN_TYPE_MAP[d.type]) errors.push("ধরন বেছে নিন");
    const target = parseNum(d.targetAmount);
    if (!(target > 0)) errors.push("লক্ষ্য টাকা দিন");
    if (!isValidYmd(d.startDate)) errors.push("শুরুর তারিখ দিন");
    if (!isValidYmd(d.endDate)) errors.push("শেষ তারিখ দিন");
    if (isValidYmd(d.startDate) && isValidYmd(d.endDate) && d.endDate < d.startDate) errors.push("শেষ তারিখ শুরুর তারিখের আগে হতে পারে না");
    if (d.participantMode === PARTICIPANT_MODES.selected && (!Array.isArray(d.participantUids) || d.participantUids.length === 0))
      errors.push("অন্তত একজন সদস্য বেছে নিন");
    if (d.perMemberTarget != null && d.perMemberTarget !== "" && !(parseNum(d.perMemberTarget) > 0)) errors.push("সদস্য প্রতি লক্ষ্য সঠিক নয়");
    return { ok: errors.length === 0, errors, title, targetAmount: round2(target) };
  }
  // wallet দেওয়া থাকলে অ্যাকাউন্ট আর ব্যালেন্সও যাচাই হয় — লেখার সময়ই
  // সতর্কবার্তা দেখানোর জন্য UI এই একই ফাংশন চালায় (কার্ড ৪, ৫, A6)।
  // wallet না দিলে (পুরোনো কলার) শুধু টাকা আর তারিখ যাচাই হয়।
  function validateContributionDraft(draft) {
    const errors = [];
    const d = draft || {};
    const amt = parseNum(d.claimedAmount);
    if (!(amt > 0)) errors.push("টাকার পরিমাণ দিন");
    if (!isValidYmd(d.date)) errors.push("তারিখ দিন");
    if (d.wallet === null) errors.push("কোনো অ্যাকাউন্ট নেই — অবদান দিতে প্রথমে একটি অ্যাকাউন্ট যোগ করুন");
    else if (d.wallet) {
      if (!d.payAccount) errors.push("কোন অ্যাকাউন্ট থেকে টাকা যাবে বেছে নিন");
      else if (amt > 0) {
        const r = d.wallet.check(d.payAccount, round2(amt));
        if (r && !r.ok) errors.push(`${r.label} অ্যাকাউন্টে পর্যাপ্ত ব্যালেন্স নেই (আছে ৳${toBn(r.balance)}, লাগবে ৳${toBn(r.need)})।`);
      }
    }
    return { ok: errors.length === 0, errors, claimedAmount: round2(amt) };
  }
  // remaining দিলে (জমা − খরচ) খরচ সেই সীমার বেশি হতে পারে না — বাকি
  // কখনো মাইনাস হয় না (কার্ড ৭, A1)। remaining না দিলে আগের আচরণই থাকে।
  function validateExpenseDraft(draft, remaining) {
    const errors = [];
    const d = draft || {};
    const title = String(d.title || "").trim();
    if (!title) errors.push("খরচের নাম লিখুন");
    const amt = parseNum(d.amount);
    if (!(amt > 0)) errors.push("পরিমাণ দিন");
    if (!isValidYmd(d.date)) errors.push("তারিখ দিন");
    if (remaining != null && amt > 0 && amt > round2(remaining)) errors.push(`খরচ জমা টাকার বেশি হতে পারে না (বাকি ৳${toBn(remaining)})।`);
    return { ok: errors.length === 0, errors, title, amount: round2(amt) };
  }

  /* -------------------------------- money calcs ------------------------------ */
  // অনুমোদিত অবদান — receivedAmount থাকলে সেটাই (আংশিক অনুমোদনের বেলায়), নাহলে claimedAmount
  function contributionCredit(c) {
    if (c.status === CONTRIBUTION_STATUS.approved || c.status === CONTRIBUTION_STATUS.partial)
      return round2(c.receivedAmount != null ? c.receivedAmount : c.claimedAmount);
    return 0;
  }
  function approvedTotal(p) { return round2((p.contributions || []).reduce((s, c) => s + contributionCredit(c), 0)); }
  function pendingTotal(p) { return round2((p.contributions || []).filter((c) => c.status === CONTRIBUTION_STATUS.pending).reduce((s, c) => s + round2(c.claimedAmount), 0)); }
  function spentTotal(p) { return round2((p.expenses || []).filter((e) => e.status === EXPENSE_STATUS.approved).reduce((s, e) => s + round2(e.amount), 0)); }
  function remainingTarget(p) { return round2(Math.max(0, p.targetAmount - approvedTotal(p))); }
  function remainingAfterSpend(p) { return round2(approvedTotal(p) - spentTotal(p)); }
  function progressPct(p) { return p.targetAmount > 0 ? Math.min(100, Math.round((approvedTotal(p) / p.targetAmount) * 100)) : 0; }
  // অগ্রগতির দেখানো লেখা — ১%-এর কম হলেও ০% দেখায় না (কার্ড ১১, B3):
  // কিছু জমা থাকলে "<১%", কিছুই না থাকলে "০%"
  function progressDisplay(p) {
    const total = approvedTotal(p);
    if (!(p.targetAmount > 0) || total <= 0) return "০%";
    const exact = (total / p.targetAmount) * 100;
    if (exact < 1) return "<১%";
    return toBn(Math.round(exact)) + "%";
  }
  // আংশিক যাচাইয়ে দাবির কতটা বাকি (কার্ড ১১, A5): দাবি ২০০৳, পেয়েছি ৩০৳ → ১৭০৳
  function contributionRemainder(c) {
    if (!c) return null;
    if (c.status === CONTRIBUTION_STATUS.partial) return round2(round2(c.claimedAmount) - round2(c.receivedAmount != null ? c.receivedAmount : 0));
    if (c.status === CONTRIBUTION_STATUS.approved) return 0;
    return null;
  }
  // মালিক অনুমোদন (বা আংশিক অনুমোদন) দিলে অবদানকারীকে জানানোর রেকর্ড
  // (N1) — Firestore-এ families/{f}/notifications-এ জমা হয়, ফিড UI পরে আসবে।
  // পেন্ডিং/প্রত্যাখ্যাত অবদানে কোনো নোটিফিকেশন হয় না।
  function contributionApprovedNotification(plan, contribution, verifierName) {
    const c = contribution || {};
    if (c.status !== CONTRIBUTION_STATUS.approved && c.status !== CONTRIBUTION_STATUS.partial) return null;
    const received = round2(c.receivedAmount != null ? c.receivedAmount : c.claimedAmount);
    const who = verifierName ? `${verifierName} অনুমোদন করেছেন` : "অনুমোদিত হয়েছে";
    return {
      toUid: c.memberUid || null,
      type: "contribution_approved",
      title: "অবদান জমা হয়েছে",
      body: `✅ "${(plan && plan.title) || "পরিকল্পনা"}" পরিকল্পনায় আপনার ৳${toBn(received)} অবদান ${who}।`,
      planId: (plan && plan.id) || null,
      contributionId: c.id || null,
      amount: received,
      read: false,
      createdAt: Date.now(),
    };
  }
  // তারিখের ঘরের লেখা (B8): "দিন/মাস/বছর" লিখলে, পেস্ট করলে বা
  // YYYY-MM-DD এলেও একইভাবে চলে; ভুল তারিখ বা ২৭৫৭৬০ সালের মতো ভাঙা
  // মান কখনো বৈধ হয় না।
  function parseDateInput(str) {
    if (str == null) return null;
    const s = String(str).trim().replace(/[০-৯]/g, (d) => BN2EN[d]);
    let y, m, d;
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; }
    else {
      const digits = s.replace(/[^\d]/g, "");
      if (digits.length !== 8) return null;
      d = +digits.slice(0, 2); m = +digits.slice(2, 4); y = +digits.slice(4);
    }
    if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  function formatDateInput(ymd) {
    if (!isValidYmd(ymd)) return "";
    const parts = ymd.split("-");
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  // সদস্য প্রতি লক্ষ্য × সদস্য সংখ্যা = মোট হিসাব (কার্ড ১৫, B10)
  function perMemberTotal(perMemberTarget, memberCount) {
    const per = round2(parseNum(perMemberTarget));
    const count = Math.floor(Number(memberCount) || 0);
    if (!(per > 0) || count <= 0) return null;
    return { per, count, total: round2(per * count) };
  }
  function isTargetAchieved(p) { return p.targetAmount > 0 && approvedTotal(p) >= p.targetAmount; }

  // ৬নং পাতা (সদস্যদের অবদান): প্রতি সদস্যের দাবি/পেন্ডিং/অনুমোদিত সারাংশ
  function memberContributionRows(p, members) {
    const byUid = {};
    (p.contributions || []).forEach((c) => {
      const k = c.memberUid || c.memberName;
      const live = (members || []).find((m) => m.uid === c.memberUid);
      if (!byUid[k]) byUid[k] = { uid: c.memberUid, name: (live && live.name) || c.memberName, claimed: 0, pending: 0, approved: 0 };
      byUid[k].claimed = round2(byUid[k].claimed + round2(c.claimedAmount));
      if (c.status === CONTRIBUTION_STATUS.pending) byUid[k].pending = round2(byUid[k].pending + round2(c.claimedAmount));
      if (c.status === CONTRIBUTION_STATUS.approved || c.status === CONTRIBUTION_STATUS.partial) byUid[k].approved = round2(byUid[k].approved + contributionCredit(c));
    });
    // আংশিক যাচাইয়ে বাকি টাকা: দাবি − অনুমোদিত − পেন্ডিং (A5)
    Object.values(byUid).forEach((r) => { r.remaining = round2(r.claimed - r.approved - r.pending); });
    return Object.values(byUid).sort((a, b) => b.approved - a.approved);
  }

  /* ------------------------------ status transitions -------------------------- */
  function approvePlan(p, actorUid, actorName) {
    return Object.assign({}, p, {
      status: PLAN_STATUS.active, approvedBy: actorUid, approvedByName: actorName, approvedAt: Date.now(),
      auditLog: appendPlanAudit(p.auditLog, auditEntry(actorUid, actorName, "plan_approved", `"${p.title}" অনুমোদন করেছেন`)),
    });
  }
  function rejectPlan(p, actorUid, actorName, reason) {
    return Object.assign({}, p, {
      status: PLAN_STATUS.rejected, rejectedBy: actorUid, rejectedAt: Date.now(), rejectionReason: reason || "",
      auditLog: appendPlanAudit(p.auditLog, auditEntry(actorUid, actorName, "plan_rejected", reason ? `প্রত্যাখ্যান করেছেন: ${reason}` : "প্রত্যাখ্যান করেছেন")),
    });
  }
  function requestPlanChanges(p, actorUid, actorName, note) {
    return Object.assign({}, p, {
      status: PLAN_STATUS.changesRequested, changesRequestedBy: actorUid, changesRequestedAt: Date.now(), changesRequestNote: note || "",
      auditLog: appendPlanAudit(p.auditLog, auditEntry(actorUid, actorName, "changes_requested", note ? `পরিবর্তন চাওয়া হয়েছে: ${note}` : "পরিবর্তন চাওয়া হয়েছে")),
    });
  }
  // পরিবর্তন করে আবার জমা দিলে পেন্ডিং-এ ফিরে যায়
  function resubmitPlan(p, actorUid, actorName) {
    return Object.assign({}, p, {
      status: PLAN_STATUS.pendingApproval, changesRequestedBy: null, changesRequestedAt: null, changesRequestNote: "",
      auditLog: appendPlanAudit(p.auditLog, auditEntry(actorUid, actorName, "plan_resubmitted", "পরিবর্তন করে আবার জমা দিয়েছেন")),
    });
  }
  function completePlan(p, actorUid, actorName) {
    return Object.assign({}, p, {
      status: PLAN_STATUS.completed, completedAt: Date.now(),
      auditLog: appendPlanAudit(p.auditLog, auditEntry(actorUid, actorName, "plan_completed", "পরিকল্পনা সম্পন্ন হিসেবে চিহ্নিত করেছেন")),
    });
  }
  // প্রতিবার টাকা সংগ্রহ বাড়ার পর কল করা হয় — লক্ষ্য পূরণ হলে স্বয়ংক্রিয়ভাবে status আপডেট (completed নয়, completed owner নিজে করেন)
  function refreshAchievedStatus(p) {
    if (p.status === PLAN_STATUS.active && isTargetAchieved(p)) return Object.assign({}, p, { status: PLAN_STATUS.targetAchieved });
    if (p.status === PLAN_STATUS.targetAchieved && !isTargetAchieved(p)) return Object.assign({}, p, { status: PLAN_STATUS.active }); // যেমন partial-approve কমিয়ে দিলে
    return p;
  }

  /* --------------------------------- filters --------------------------------- */
  function plansInStatusTab(plans, tab) {
    if (!tab || tab === "all") return plans || [];
    const group = STATUS_TAB_GROUPS[tab];
    return (plans || []).filter((p) => group && group.includes(p.status));
  }
  function searchPlans(plans, q) {
    const s = String(q || "").trim().toLowerCase();
    if (!s) return plans || [];
    return (plans || []).filter((p) => p.title.toLowerCase().includes(s) || (p.description || "").toLowerCase().includes(s));
  }
  function sortPlansNewest(plans) { return [...(plans || [])].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); }

  function isParticipant(p, uid) { return p.participantMode === "all" || (p.participantUids || []).includes(uid); }
  function plansCreatedBy(plans, uid) { return (plans || []).filter((p) => p.createdBy === uid); }
  function plansParticipatingIn(plans, uid) { return (plans || []).filter((p) => isParticipant(p, uid) && p.createdBy !== uid); }
  function pendingApprovalPlans(plans) { return (plans || []).filter((p) => p.status === PLAN_STATUS.pendingApproval); }
  function pendingVerificationContributions(plans) {
    const out = [];
    (plans || []).forEach((p) => (p.contributions || []).forEach((c) => { if (c.status === CONTRIBUTION_STATUS.pending) out.push({ plan: p, contribution: c }); }));
    return out;
  }
  function dashboardTotals(plans) {
    const list = plans || [];
    const activeLike = list.filter((p) => [PLAN_STATUS.active, PLAN_STATUS.targetAchieved].includes(p.status));
    return {
      totalPlans: list.length,
      activePlans: activeLike.length,
      totalTarget: round2(list.reduce((s, p) => s + p.targetAmount, 0)),
      totalApprovedCollection: round2(list.reduce((s, p) => s + approvedTotal(p), 0)),
      pendingContributions: round2(list.reduce((s, p) => s + pendingTotal(p), 0)),
      remaining: round2(list.reduce((s, p) => s + remainingTarget(p), 0)),
    };
  }

  return {
    PLAN_TYPES, PLAN_TYPE_MAP, PLAN_STATUS, PLAN_STATUS_LABEL, STATUS_TAB_GROUPS,
    CONTRIBUTION_STATUS, CONTRIBUTION_STATUS_LABEL, PAYMENT_METHODS, PAYMENT_METHOD_LABELS, paymentMethodLabel, paymentMethodOfPayAccount, CONTRIBUTION_MODES, PARTICIPANT_MODES, EXPENSE_STATUS,
    isOwnerRole, canApprovePlan, canCreatePlan, canContribute, isViewerRole,
    plan, contribution, expense, auditEntry, appendPlanAudit,
    validatePlanDraft, validateContributionDraft, validateExpenseDraft,
    contributionCredit, approvedTotal, pendingTotal, spentTotal, remainingTarget, remainingAfterSpend, progressPct, progressDisplay, contributionRemainder, contributionApprovedNotification, isTargetAchieved, memberContributionRows,
    parseDateInput, formatDateInput, perMemberTotal,
    approvePlan, rejectPlan, requestPlanChanges, resubmitPlan, completePlan, refreshAchievedStatus,
    plansInStatusTab, searchPlans, sortPlansNewest, isParticipant, plansCreatedBy, plansParticipatingIn, pendingApprovalPlans, pendingVerificationContributions, dashboardTotals,
    parseNum, round2, toBn, randomId, isValidYmd,
  };
});
