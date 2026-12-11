// Run: node tests/family-planning.test.js
"use strict";
const assert = require("assert");
const C = require("../js/family/family-planning-core.js");
let passed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log("  ✓", name); } catch (e) { console.error("  ✗", name, "\n   ", e.message); process.exitCode = 1; } };

console.log("plan() / contribution() / expense() constructors");
t("a fresh plan starts pending_approval, with no approver and empty logs", () => {
  const p = C.plan({ title: "Family Tour 2027", type: "travel", targetAmount: "60000", startDate: "2026-10-01", endDate: "2027-06-30", createdBy: "u1", createdByName: "রাকিব" });
  assert.strictEqual(p.status, "pending_approval");
  assert.strictEqual(p.approvedBy, null);
  assert.deepStrictEqual(p.contributions, []);
  assert.deepStrictEqual(p.expenses, []);
  assert.strictEqual(p.icon, "✈️");
});
t("an unknown plan type falls back to 'other' (and its icon), never crashes", () => {
  const p = C.plan({ title: "X", type: "not-a-real-type", targetAmount: 1000, startDate: "2026-01-01", endDate: "2026-02-01" });
  assert.strictEqual(p.type, "other");
  assert.strictEqual(p.icon, C.PLAN_TYPE_MAP.other.icon);
});
t("a contribution defaults to pending with no receivedAmount yet", () => {
  const c = C.contribution({ memberUid: "u1", memberName: "রাকিব", claimedAmount: "৫০০০", date: "2026-10-03" });
  assert.strictEqual(c.status, "pending");
  assert.strictEqual(c.claimedAmount, 5000); // Bengali digits parsed
  assert.strictEqual(c.receivedAmount, null);
});
t("an expense defaults to 'approved' status (expenseApprovalRequired off by default)", () => {
  const e = C.expense({ title: "Cement", amount: 25000, date: "2026-10-05" });
  assert.strictEqual(e.status, "approved");
});

console.log("validatePlanDraft()");
t("a complete, valid draft passes", () => {
  const v = C.validatePlanDraft({ title: "Family Tour 2027", type: "travel", targetAmount: "60000", startDate: "2026-10-01", endDate: "2027-06-30" });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.targetAmount, 60000);
});
t("rejects missing title / type / target / dates, one error each", () => {
  assert.ok(C.validatePlanDraft({ type: "travel", targetAmount: 1000, startDate: "2026-01-01", endDate: "2026-02-01" }).errors.some((e) => e.includes("নাম")));
  assert.ok(C.validatePlanDraft({ title: "X", targetAmount: 1000, startDate: "2026-01-01", endDate: "2026-02-01" }).errors.some((e) => e.includes("ধরন")));
  assert.ok(C.validatePlanDraft({ title: "X", type: "travel", startDate: "2026-01-01", endDate: "2026-02-01" }).errors.some((e) => e.includes("লক্ষ্য")));
  assert.ok(C.validatePlanDraft({ title: "X", type: "travel", targetAmount: 1000, endDate: "2026-02-01" }).errors.some((e) => e.includes("শুরুর")));
  assert.ok(C.validatePlanDraft({ title: "X", type: "travel", targetAmount: 1000, startDate: "2026-01-01" }).errors.some((e) => e.includes("শেষ তারিখ")));
});
t("end date before start date is rejected", () => {
  const v = C.validatePlanDraft({ title: "X", type: "travel", targetAmount: 1000, startDate: "2026-06-01", endDate: "2026-01-01" });
  assert.strictEqual(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes("আগে হতে পারে না")));
});
t("participantMode 'selected' with no uids chosen is rejected", () => {
  const v = C.validatePlanDraft({ title: "X", type: "travel", targetAmount: 1000, startDate: "2026-01-01", endDate: "2026-02-01", participantMode: "selected", participantUids: [] });
  assert.strictEqual(v.ok, false);
  assert.ok(v.errors.some((e) => e.includes("সদস্য")));
});
t("participantMode 'selected' with at least one uid passes", () => {
  const v = C.validatePlanDraft({ title: "X", type: "travel", targetAmount: 1000, startDate: "2026-01-01", endDate: "2026-02-01", participantMode: "selected", participantUids: ["u1"] });
  assert.strictEqual(v.ok, true);
});

console.log("validateContributionDraft() / validateExpenseDraft()");
t("a contribution needs a positive amount and a date", () => {
  assert.strictEqual(C.validateContributionDraft({ claimedAmount: "৫০০০", date: "2026-10-03" }).ok, true);
  assert.strictEqual(C.validateContributionDraft({ claimedAmount: "0", date: "2026-10-03" }).ok, false);
  assert.strictEqual(C.validateContributionDraft({ claimedAmount: "৫০০০" }).ok, false);
});
t("an expense needs a title, positive amount and a date", () => {
  assert.strictEqual(C.validateExpenseDraft({ title: "Cement", amount: 25000, date: "2026-10-05" }).ok, true);
  assert.strictEqual(C.validateExpenseDraft({ amount: 25000, date: "2026-10-05" }).ok, false);
});

console.log("money calculations — the heart of Owner Approval (sections 4-7 of the spec)");
function samplePlan() {
  return C.plan({
    title: "Family Tour 2027", type: "travel", targetAmount: 60000, startDate: "2026-10-01", endDate: "2027-06-30",
    contributions: [
      C.contribution({ memberUid: "u1", memberName: "রাকিব", claimedAmount: 15000, date: "2026-10-03", status: "approved", receivedAmount: 15000 }),
      C.contribution({ memberUid: "u2", memberName: "বাবা", claimedAmount: 10000, date: "2026-10-03", status: "pending" }),
      C.contribution({ memberUid: "u3", memberName: "ভাই", claimedAmount: 5000, date: "2026-10-02", status: "approved", receivedAmount: 5000 }),
      C.contribution({ memberUid: "u4", memberName: "বোন", claimedAmount: 3000, date: "2026-10-01", status: "approved", receivedAmount: 3000 }),
    ],
  });
}
t("Pending contributions are never counted toward the family's official collected total (Rule 4)", () => {
  const p = samplePlan();
  assert.strictEqual(C.approvedTotal(p), 23000); // 15000+5000+3000, the ৳10,000 pending excluded
  assert.strictEqual(C.pendingTotal(p), 10000);
});
t("a partial-approval credits only the Owner-confirmed received amount, not the member's claim (section 7)", () => {
  const p = C.plan({ targetAmount: 10000, contributions: [
    C.contribution({ memberUid: "u2", memberName: "বাবা", claimedAmount: 10000, date: "2026-10-03", status: "partial", receivedAmount: 8000 }),
  ] });
  assert.strictEqual(C.approvedTotal(p), 8000, "a ৳10,000 claim partially-approved at ৳8,000 must credit exactly ৳8,000");
});
t("a rejected contribution contributes nothing at all", () => {
  const p = C.plan({ targetAmount: 10000, contributions: [C.contribution({ claimedAmount: 10000, date: "2026-10-03", status: "rejected" })] });
  assert.strictEqual(C.approvedTotal(p), 0);
});
t("remainingTarget / progressPct match the worked example in section 6 of the spec (৳33,000 of ৳60,000 → ... wait, our sample is ৳23,000)", () => {
  const p = samplePlan();
  assert.strictEqual(C.remainingTarget(p), 60000 - 23000);
  assert.strictEqual(C.progressPct(p), Math.round((23000 / 60000) * 100));
});
t("progressPct never exceeds 100 even if collection overshoots the target", () => {
  const p = C.plan({ targetAmount: 1000, contributions: [C.contribution({ claimedAmount: 5000, date: "2026-10-03", status: "approved", receivedAmount: 5000 })] });
  assert.strictEqual(C.progressPct(p), 100);
  assert.strictEqual(C.remainingTarget(p), 0, "remaining never goes negative");
});
t("a plan with targetAmount 0 never divides by zero", () => {
  const p = C.plan({ targetAmount: 0 });
  assert.strictEqual(C.progressPct(p), 0);
});
t("spentTotal only counts approved expenses; remainingAfterSpend is collected minus spent (section 14)", () => {
  const p = C.plan({ targetAmount: 100000, contributions: [C.contribution({ claimedAmount: 100000, date: "2026-10-01", status: "approved", receivedAmount: 100000 })],
    expenses: [C.expense({ title: "Cement", amount: 25000, date: "2026-10-05" }), C.expense({ title: "Pending one", amount: 9999, date: "2026-10-06", status: "pending" })] });
  assert.strictEqual(C.spentTotal(p), 25000, "a still-pending expense must not count as spent yet");
  assert.strictEqual(C.remainingAfterSpend(p), 75000);
});
t("isTargetAchieved flips true exactly at 100% approved collection, not before", () => {
  const p = C.plan({ targetAmount: 80000, contributions: [C.contribution({ claimedAmount: 79999, date: "2026-10-01", status: "approved", receivedAmount: 79999 })] });
  assert.strictEqual(C.isTargetAchieved(p), false);
  p.contributions.push(C.contribution({ claimedAmount: 1, date: "2026-10-02", status: "approved", receivedAmount: 1 }));
  assert.strictEqual(C.isTargetAchieved(p), true);
});

console.log("memberContributionRows() — section 6's table");
t("sums claimed/pending/approved per member, sorted by approved amount descending", () => {
  const rows = C.memberContributionRows(samplePlan());
  assert.strictEqual(rows.length, 4);
  assert.strictEqual(rows[0].name, "রাকিব"); assert.strictEqual(rows[0].approved, 15000); assert.strictEqual(rows[0].pending, 0);
  const baba = rows.find((r) => r.name === "বাবা");
  assert.strictEqual(baba.claimed, 10000); assert.strictEqual(baba.pending, 10000); assert.strictEqual(baba.approved, 0);
});

console.log("status transitions — the lifecycle in section 11 / 18");
t("approvePlan moves pending_approval → active, stamps approver, logs an audit entry", () => {
  const p = C.plan({ title: "X", status: "pending_approval" });
  const after = C.approvePlan(p, "owner1", "Owner");
  assert.strictEqual(after.status, "active");
  assert.strictEqual(after.approvedBy, "owner1");
  assert.strictEqual(after.auditLog.length, 1);
  assert.strictEqual(after.auditLog[0].action, "plan_approved");
});
t("rejectPlan moves to rejected and records the reason", () => {
  const after = C.rejectPlan(C.plan({ title: "X" }), "owner1", "Owner", "বাজেট মিলছে না");
  assert.strictEqual(after.status, "rejected");
  assert.strictEqual(after.rejectionReason, "বাজেট মিলছে না");
});
t("requestPlanChanges → changes_requested; resubmitPlan sends it back to pending_approval and clears the request", () => {
  const p1 = C.requestPlanChanges(C.plan({ title: "X" }), "owner1", "Owner", "তারিখ ঠিক করুন");
  assert.strictEqual(p1.status, "changes_requested");
  assert.strictEqual(p1.changesRequestNote, "তারিখ ঠিক করুন");
  const p2 = C.resubmitPlan(p1, "u1", "Creator");
  assert.strictEqual(p2.status, "pending_approval");
  assert.strictEqual(p2.changesRequestedBy, null);
  assert.strictEqual(p2.auditLog.length, 2, "both the request and the resubmit are logged");
});
t("refreshAchievedStatus flips active → target_achieved once collection reaches target, and back if it drops (e.g. a verified amount gets corrected down)", () => {
  const p = samplePlan();
  p.status = "active";
  p.contributions.push(C.contribution({ claimedAmount: 37000, date: "2026-10-04", status: "approved", receivedAmount: 37000 })); // 23000+37000=60000
  const achieved = C.refreshAchievedStatus(p);
  assert.strictEqual(achieved.status, "target_achieved");
  achieved.contributions[achieved.contributions.length - 1].receivedAmount = 30000; // corrected down, no longer 100%
  const back = C.refreshAchievedStatus(achieved);
  assert.strictEqual(back.status, "active");
});
t("completePlan sets status completed and stamps completedAt", () => {
  const after = C.completePlan(C.plan({ title: "X", status: "target_achieved" }), "owner1", "Owner");
  assert.strictEqual(after.status, "completed");
  assert.ok(after.completedAt > 0);
});

console.log("roles — Family Owner / Family Member / Viewer (section/screen 18)");
t("only owner and admin can approve plans — member and viewer cannot", () => {
  assert.strictEqual(C.canApprovePlan("owner"), true);
  assert.strictEqual(C.canApprovePlan("admin"), true);
  assert.strictEqual(C.canApprovePlan("member"), false);
  assert.strictEqual(C.canApprovePlan("viewer"), false);
});
t("owner/admin/member can all create plans and contribute (Rule 1) — viewer can do neither", () => {
  ["owner", "admin", "member"].forEach((r) => { assert.strictEqual(C.canCreatePlan(r), true); assert.strictEqual(C.canContribute(r), true); });
  assert.strictEqual(C.canCreatePlan("viewer"), false);
  assert.strictEqual(C.canContribute("viewer"), false);
});
t("isViewerRole / isOwnerRole are exact, not fuzzy", () => {
  assert.strictEqual(C.isViewerRole("viewer"), true);
  assert.strictEqual(C.isViewerRole("admin"), false);
  assert.strictEqual(C.isOwnerRole("owner"), true);
  assert.strictEqual(C.isOwnerRole("admin"), false);
});

console.log("filters / dashboards — screens 01, 02, 10, 11");
function threePlans() {
  return [
    C.plan({ id: "p1", title: "Family Tour", status: "active", createdBy: "u1", createdAt: 3 }),
    C.plan({ id: "p2", title: "House Repair", status: "pending_approval", createdBy: "u2", createdAt: 1, participantMode: "selected", participantUids: ["u1"] }),
    C.plan({ id: "p3", title: "Laptop Fund", status: "completed", createdBy: "u1", createdAt: 2 }),
  ];
}
t("plansInStatusTab groups active+target_achieved under 'active', pending_approval+changes_requested under 'pending'", () => {
  assert.strictEqual(C.plansInStatusTab(threePlans(), "active").length, 1);
  assert.strictEqual(C.plansInStatusTab(threePlans(), "pending").length, 1);
  assert.strictEqual(C.plansInStatusTab(threePlans(), "completed").length, 1);
  assert.strictEqual(C.plansInStatusTab(threePlans(), "all").length, 3);
});
t("searchPlans matches title or description, case-insensitively", () => {
  assert.strictEqual(C.searchPlans(threePlans(), "tour").length, 1);
  assert.strictEqual(C.searchPlans(threePlans(), "REPAIR").length, 1);
  assert.strictEqual(C.searchPlans(threePlans(), "nonexistent").length, 0);
});
t("sortPlansNewest orders by createdAt descending", () => {
  const sorted = C.sortPlansNewest(threePlans());
  assert.deepStrictEqual(sorted.map((p) => p.id), ["p1", "p3", "p2"]);
});
t("plansCreatedBy vs plansParticipatingIn (My Planning, screen 10) never double-counts the creator as a participant", () => {
  const plans = threePlans();
  assert.strictEqual(C.plansCreatedBy(plans, "u1").length, 2); // p1, p3
  const participating = C.plansParticipatingIn(plans, "u1");
  assert.strictEqual(participating.length, 1); // p2 (selected, u1 is a participant but NOT the creator)
  assert.strictEqual(participating[0].id, "p2");
});
t("pendingApprovalPlans / pendingVerificationContributions feed the Owner Approval Center (screen 11)", () => {
  assert.strictEqual(C.pendingApprovalPlans(threePlans()).length, 1);
  const withContribs = [C.plan({ id: "p1", status: "active", contributions: [C.contribution({ claimedAmount: 5000, date: "2026-10-03", status: "pending" })] })];
  assert.strictEqual(C.pendingVerificationContributions(withContribs).length, 1);
});
t("dashboardTotals matches the worked Home-screen example (screen 01 / section 8)", () => {
  const plans = [
    C.plan({ targetAmount: 100000, status: "active", contributions: [C.contribution({ claimedAmount: 75000, date: "2026-10-01", status: "approved", receivedAmount: 75000 })] }),
    C.plan({ targetAmount: 60000, status: "active", contributions: [C.contribution({ claimedAmount: 35000, date: "2026-10-01", status: "approved", receivedAmount: 35000 })] }),
    C.plan({ targetAmount: 80000, status: "active", contributions: [C.contribution({ claimedAmount: 20000, date: "2026-10-01", status: "approved", receivedAmount: 20000 })] }),
    C.plan({ targetAmount: 110000, status: "active", contributions: [C.contribution({ claimedAmount: 80000, date: "2026-10-01", status: "approved", receivedAmount: 80000 })] }),
    C.plan({ targetAmount: 50000, status: "pending_approval" }),
  ];
  const t = C.dashboardTotals(plans);
  assert.strictEqual(t.totalPlans, 5);
  assert.strictEqual(t.activePlans, 4);
  assert.strictEqual(t.totalTarget, 400000);
  assert.strictEqual(t.totalApprovedCollection, 210000);
});

console.log("audit log — section 3 & 16: capped at 200, nothing ever silently lost before the cap");
t("appendPlanAudit caps at 200 entries, dropping the oldest first (rolling log)", () => {
  let log = [];
  for (let i = 0; i < 205; i++) log = C.appendPlanAudit(log, C.auditEntry("u1", "U", "x", String(i)));
  assert.strictEqual(log.length, 200);
  assert.strictEqual(log[0].details, "5"); // entries 0-4 rolled off
  assert.strictEqual(log[199].details, "204");
});

console.log("audit log — section 3 & 16: capped at 200, nothing ever silently lost before the cap");
t("appendPlanAudit caps at 200 entries, dropping the oldest first (rolling log)", () => {
  let log = [];
  for (let i = 0; i < 205; i++) log = C.appendPlanAudit(log, C.auditEntry("u1", "U", "x", String(i)));
  assert.strictEqual(log.length, 200);
  assert.strictEqual(log[0].details, "5"); // entries 0-4 rolled off
  assert.strictEqual(log[199].details, "204");
});

/* ================= Planning fixes Batch A + B (2026-12-09) ================= */
console.log("A1 — plan expense funds check (card 7)");
t("an expense bigger than the collected funds is rejected, with the remaining amount in the error", () => {
  const collected = C.plan({ targetAmount: 100000, contributions: [C.contribution({ claimedAmount: 100, date: "2026-12-01", status: "approved", receivedAmount: 100 })] });
  const remaining = C.remainingAfterSpend(collected); // 100 collected, 0 spent
  assert.strictEqual(remaining, 100);
  const over = C.validateExpenseDraft({ title: "টেস্ট খরচ", amount: 110, date: "2026-12-02" }, remaining);
  assert.strictEqual(over.ok, false);
  assert.ok(over.errors.some((e) => e.includes("বাকি")), "error must name the remaining funds: " + over.errors.join("|"));
  assert.strictEqual(C.validateExpenseDraft({ title: "টেস্ট খরচ", amount: 100, date: "2026-12-02" }, remaining).ok, true, "exactly the remaining amount is allowed");
  assert.strictEqual(C.validateExpenseDraft({ title: "টেস্ট খরচ", amount: 10, date: "2026-12-02" }, 0).ok, false, "with 0 collected, no expense at all is allowed");
});
t("validateExpenseDraft without a remaining amount keeps its old behaviour (backward compatible)", () => {
  assert.strictEqual(C.validateExpenseDraft({ title: "X", amount: 10, date: "2026-12-02" }).ok, true);
});

console.log("A2 + A6 — contribution live check: balance warning, zero block, wallet required");
const fakeWallet = (balances) => ({
  check(pay, amt) {
    const balance = balances[pay] != null ? balances[pay] : 0;
    const label = { "m:cash": "ক্যাশ", "m:bkash": "বিকাশ" }[pay] || pay;
    return { ok: balance >= amt, payment: pay, label, balance, need: amt };
  },
});
t("99,999৳ against Cash 1,154৳ warns live with the account name and both amounts", () => {
  const r = C.validateContributionDraft({ claimedAmount: "99999", date: "2026-12-02", payAccount: "m:cash", wallet: fakeWallet({ "m:cash": 1154 }) });
  assert.strictEqual(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes("ক্যাশ") && e.includes("১,১৫৪") && e.includes("৯৯,৯৯৯")), "live warning must name the account and both amounts: " + r.errors.join("|"));
});
t("0৳ is blocked live, and a sufficient balance passes", () => {
  const w = fakeWallet({ "m:cash": 1154 });
  assert.strictEqual(C.validateContributionDraft({ claimedAmount: "0", date: "2026-12-02", payAccount: "m:cash", wallet: w }).ok, false);
  assert.strictEqual(C.validateContributionDraft({ claimedAmount: "০", date: "2026-12-02", payAccount: "m:cash", wallet: w }).ok, false);
  assert.strictEqual(C.validateContributionDraft({ claimedAmount: "500", date: "2026-12-02", payAccount: "m:cash", wallet: w }).ok, true);
});
t("a contribution without a wallet/account is blocked — it could never be deducted (A6)", () => {
  const noWallet = C.validateContributionDraft({ claimedAmount: "500", date: "2026-12-02", payAccount: null, wallet: null });
  assert.strictEqual(noWallet.ok, false);
  assert.ok(noWallet.errors.some((e) => e.includes("অ্যাকাউন্ট")), "must demand an account: " + noWallet.errors.join("|"));
  const noChoice = C.validateContributionDraft({ claimedAmount: "500", date: "2026-12-02", payAccount: "", wallet: fakeWallet({ "m:cash": 1154 }) });
  assert.strictEqual(noChoice.ok, false);
  assert.ok(noChoice.errors.some((e) => e.includes("বেছে নিন")));
});
t("validateContributionDraft without a wallet argument keeps its old behaviour (backward compatible)", () => {
  assert.strictEqual(C.validateContributionDraft({ claimedAmount: "500", date: "2026-12-02" }).ok, true);
});

console.log("A5 — partial verification remainder (card 11: Ihj 200 claimed, 30 received, 170 remaining)");
t("contributionRemainder shows the missing remainder only for partial approvals", () => {
  assert.strictEqual(C.contributionRemainder(C.contribution({ claimedAmount: 200, date: "2026-12-01", status: "partial", receivedAmount: 30 })), 170);
  assert.strictEqual(C.contributionRemainder(C.contribution({ claimedAmount: 200, date: "2026-12-01", status: "approved", receivedAmount: 200 })), 0);
  assert.strictEqual(C.contributionRemainder(C.contribution({ claimedAmount: 200, date: "2026-12-01", status: "pending" })), null);
  assert.strictEqual(C.contributionRemainder(C.contribution({ claimedAmount: 200, date: "2026-12-01", status: "rejected" })), null);
});
t("memberContributionRows carries the per-member remainder (claimed − approved − pending)", () => {
  const p = C.plan({ contributions: [
    C.contribution({ memberUid: "u1", memberName: "A", claimedAmount: 200, date: "2026-12-01", status: "partial", receivedAmount: 30 }),
    C.contribution({ memberUid: "u2", memberName: "B", claimedAmount: 100, date: "2026-12-01", status: "pending" }),
  ] });
  const rows = C.memberContributionRows(p);
  assert.strictEqual(rows.find((r) => r.name === "A").remaining, 170);
  assert.strictEqual(rows.find((r) => r.name === "B").remaining, 0);
});

console.log("B3 — progress below 1% must not display as 0% (card 11)");
t("progressDisplay shows <১% for a tiny but real collection, ০% only for nothing", () => {
  assert.strictEqual(C.progressDisplay(C.plan({ targetAmount: 69980, contributions: [C.contribution({ claimedAmount: 30, date: "2026-12-01", status: "approved", receivedAmount: 30 })] })), "<১%");
  assert.strictEqual(C.progressDisplay(C.plan({ targetAmount: 1000 })), "০%");
  assert.strictEqual(C.progressDisplay(C.plan({ targetAmount: 60000, contributions: [C.contribution({ claimedAmount: 23000, date: "2026-12-01", status: "approved", receivedAmount: 23000 })] })), "৩৮%");
  assert.strictEqual(C.progressDisplay(C.plan({ targetAmount: 0 })), "০%");
});
t("progressPct itself is unchanged (integer, capped at 100) — only the display changes", () => {
  assert.strictEqual(C.progressPct(C.plan({ targetAmount: 69980, contributions: [C.contribution({ claimedAmount: 30, date: "2026-12-01", status: "approved", receivedAmount: 30 })] })), 0);
});

console.log("B6 — distinct payment-method labels (card 10: নগদ cash vs নগদ Nagad)");
t("PAYMENT_METHODS no longer has two 'নগদ' entries and no bank transfer; every label is distinct", () => {
  assert.strictEqual(C.PAYMENT_METHODS[0], "ক্যাশ");
  assert.ok(!C.PAYMENT_METHODS.includes("ব্যাংক ট্রান্সফার"), "bank transfer is not a Planning payment method any more");
  const labels = C.PAYMENT_METHODS.map((m) => C.paymentMethodLabel(m));
  assert.strictEqual(new Set(labels).size, labels.length, "labels must be unique: " + labels.join(", "));
  assert.ok(labels.includes("ক্যাশ") && labels.includes("নগদ") && labels.includes("বিকাশ"));
});
t("paymentMethodLabel keeps old stored values readable (নগদ stored = cash)", () => {
  assert.strictEqual(C.paymentMethodLabel("নগদ"), "ক্যাশ (নগদ)");
  assert.strictEqual(C.paymentMethodLabel("নগদ (Nagad)"), "নগদ");
  assert.strictEqual(C.paymentMethodLabel("বিকাশ"), "বিকাশ");
  assert.strictEqual(C.paymentMethodLabel("ব্যাংক ট্রান্সফার"), "ব্যাংক ট্রান্সফার");
  assert.strictEqual(C.paymentMethodLabel(""), "");
});

console.log("single payment selector — method derived from the chosen account");
t("generic payAccounts map to their PAYMENT_METHODS values", () => {
  assert.strictEqual(C.paymentMethodOfPayAccount("m:cash"), "ক্যাশ");
  assert.strictEqual(C.paymentMethodOfPayAccount("m:bkash"), "বিকাশ");
  assert.strictEqual(C.paymentMethodOfPayAccount("m:nagad"), "নগদ (Nagad)");
  assert.strictEqual(C.paymentMethodOfPayAccount("m:rocket"), "রকেট");
  assert.strictEqual(C.paymentMethodOfPayAccount("m:bank"), "ব্যাংক ট্রান্সফার");
  assert.strictEqual(C.paymentMethodOfPayAccount("m:card"), "অন্যান্য");
  assert.strictEqual(C.paymentMethodOfPayAccount("m:other"), "অন্যান্য");
});
t("named accounts resolve by name hint — বিকাশ পার্সোনাল, নগদ ২, Rocket", () => {
  const opts = [
    { value: "a:1", label: "বিকাশ পার্সোনাল", balance: 1000 },
    { value: "a:2", label: "নগদ ২", balance: 1000 },
    { value: "a:3", label: "Rocket", balance: 1000 },
    { value: "a:4", label: "আমার ওয়ালেট", balance: 1000 },
  ];
  assert.strictEqual(C.paymentMethodOfPayAccount("a:1", opts), "বিকাশ");
  assert.strictEqual(C.paymentMethodOfPayAccount("a:2", opts), "নগদ (Nagad)");
  assert.strictEqual(C.paymentMethodOfPayAccount("a:3", opts), "রকেট");
  assert.strictEqual(C.paymentMethodOfPayAccount("a:4", opts), "অন্যান্য");
  assert.strictEqual(C.paymentMethodOfPayAccount("a:1", opts), C.paymentMethodOfPayAccount("m:bkash"), "named bkash account and generic bkash must store the same method");
});
t("unknown / missing payAccount never crashes — always 'অন্যান্য'", () => {
  assert.strictEqual(C.paymentMethodOfPayAccount("a:9", []), "অন্যান্য");
  assert.strictEqual(C.paymentMethodOfPayAccount("a:9"), "অন্যান্য");
  assert.strictEqual(C.paymentMethodOfPayAccount(""), "অন্যান্য");
  assert.strictEqual(C.paymentMethodOfPayAccount(null), "অন্যান্য");
  assert.strictEqual(C.paymentMethodOfPayAccount(undefined), "অন্যান্য");
});

console.log("B8 — date fields: typing, paste and calendar picks (card 1)");
t("parseDateInput accepts DD/MM/YYYY, DD-MM-YYYY and YYYY-MM-DD, Bengali digits included", () => {
  assert.strictEqual(C.parseDateInput("30/06/2027"), "2027-06-30");
  assert.strictEqual(C.parseDateInput("৩০/০৬/২০২৭"), "2027-06-30");
  assert.strictEqual(C.parseDateInput("30-06-2027"), "2027-06-30");
  assert.strictEqual(C.parseDateInput("2027-06-30"), "2027-06-30");
  assert.strictEqual(C.parseDateInput("2028-02-29"), "2028-02-29", "leap day is valid");
});
t("parseDateInput rejects impossible dates and the corrupted 275760 year", () => {
  assert.strictEqual(C.parseDateInput("31/02/2026"), null, "February has no 31st");
  assert.strictEqual(C.parseDateInput("32/01/2026"), null);
  assert.strictEqual(C.parseDateInput("15/13/2026"), null);
  assert.strictEqual(C.parseDateInput("31/12/275760"), null, "the corrupted year from the live bug must never validate");
  assert.strictEqual(C.parseDateInput("2026-02-29"), null, "2026 is not a leap year");
  assert.strictEqual(C.parseDateInput(""), null);
  assert.strictEqual(C.parseDateInput("30/06/27"), null, "two-digit years are not accepted");
});
t("formatDateInput renders YYYY-MM-DD as DD/MM/YYYY for the text field", () => {
  assert.strictEqual(C.formatDateInput("2027-06-30"), "30/06/2027");
  assert.strictEqual(C.formatDateInput(""), "");
  assert.strictEqual(C.formatDateInput(null), "");
});

console.log("B10 — contribution mode and per-member target show a computed effect (card 15)");
t("perMemberTotal multiplies the per-member target by the member count", () => {
  assert.deepStrictEqual(C.perMemberTotal(1000, 14), { per: 1000, count: 14, total: 14000 });
  assert.deepStrictEqual(C.perMemberTotal("১০০০", 14), { per: 1000, count: 14, total: 14000 });
  assert.strictEqual(C.perMemberTotal("", 14), null);
  assert.strictEqual(C.perMemberTotal(0, 14), null);
  assert.strictEqual(C.perMemberTotal(1000, 0), null);
});
t("every contribution mode carries a hint explaining what changes", () => {
  assert.strictEqual(C.CONTRIBUTION_MODES.length, 3);
  C.CONTRIBUTION_MODES.forEach((m) => assert.ok(typeof m.hint === "string" && m.hint.length > 0, m.key + " needs a hint"));
  assert.strictEqual(new Set(C.CONTRIBUTION_MODES.map((m) => m.hint)).size, 3, "hints must be distinct");
});

console.log("N1 — notification on approval: the contributor must be told their money landed");
t("contributionApprovedNotification builds the record for an approved contribution", () => {
  const p = C.plan({ id: "pl1", title: "টেস্ট — প্ল্যানিং চেক", targetAmount: 1000 });
  const c = C.contribution({ id: "c1", memberUid: "u2", memberName: "আব্বু", claimedAmount: 60000, date: "2026-12-02", status: "approved", receivedAmount: 60000 });
  const n = C.contributionApprovedNotification(p, c, "রাকিব");
  assert.strictEqual(n.toUid, "u2");
  assert.strictEqual(n.type, "contribution_approved");
  assert.strictEqual(n.planId, "pl1");
  assert.strictEqual(n.contributionId, "c1");
  assert.strictEqual(n.amount, 60000);
  assert.strictEqual(n.read, false);
  assert.ok(n.body.includes("৬০,০০০"), "body must show the amount in Bengali numerals: " + n.body);
  assert.ok(n.body.includes("টেস্ট — প্ল্যানিং চেক"), "body must name the plan");
});
t("a partial approval notifies the received amount, pending/rejected notify nobody", () => {
  const p = C.plan({ id: "pl1", title: "ইহজ", targetAmount: 69980 });
  const partial = C.contribution({ id: "c2", memberUid: "u2", claimedAmount: 200, date: "2026-12-02", status: "partial", receivedAmount: 30 });
  const n = C.contributionApprovedNotification(p, partial, "রাকিব");
  assert.strictEqual(n.amount, 30);
  assert.ok(n.body.includes("৩০"), "partial notification is about the ৳30 actually received");
  assert.strictEqual(C.contributionApprovedNotification(p, C.contribution({ memberUid: "u2", claimedAmount: 200, date: "2026-12-02", status: "pending" }), "রাকিব"), null);
  assert.strictEqual(C.contributionApprovedNotification(p, C.contribution({ memberUid: "u2", claimedAmount: 200, date: "2026-12-02", status: "rejected" }), "রাকিব"), null);
});

console.log("B5 — submit feedback must not stick silently (card 2): covered by the slow-submit check in tests/ui-smoke.test.js");

console.log("toBn — Bengali numeral formatting for messages");
t("toBn formats with Bengali digits and comma grouping", () => {
  assert.strictEqual(C.toBn(99999), "৯৯,৯৯৯");
  assert.strictEqual(C.toBn(1154), "১,১৫৪");
  assert.strictEqual(C.toBn(0), "০");
  assert.strictEqual(C.toBn(1000000), "১০,০০,০০০");
});

console.log(`\n${passed} passed${process.exitCode ? " — WITH FAILURES" : ""}`);
