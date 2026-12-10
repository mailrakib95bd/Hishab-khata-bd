// দেনা-পাওনা ও ট্রান্সফার — তালিকা, ফর্ম, বিস্তারিত, ট্রান্সফার ইতিহাস
//
// app.js থেকে আলাদা করা অংশ। এটি সাধারণ <script> (module নয়), তাই app.js-এর সব
// global (styles, Icon, ModalShell, formatTaka, useState …) এখানেও সরাসরি ব্যবহার করা
// যায় — সেগুলো শুধু কল হওয়ার সময় লাগে, লোডের সময় নয়।
// লোড ক্রম (index.html): styles.js → admin.js → debts.js → tax.js → settings.js →
//   calendar-tasks.js → reports-search.js → app.js (সবার শেষে; ওটাই <App/> রেন্ডার করে)
// এই ফাইলের কম্পোনেন্ট: DebtsView, DebtForm, DebtDetail, TransferForm, TransferHistoryModal
"use strict";

function debtStatus(d) {
    const remaining = debtRemaining(d);
    if (remaining <= 0)
        return "paid";
    if (d.repayments.length > 0)
        return "partial";
    return "pending";
}
const STATUS_LABEL = { paid: "পরিশোধ সম্পন্ন", partial: "আংশিক পরিশোধ", pending: "বাকি আছে" };
const STATUS_COLOR = { paid: "var(--hk-success)", partial: "var(--hk-gold)", pending: "var(--hk-danger)" };
// করজে হাসানা / প্রাপ্য হকের নিজস্ব চিহ্ন — হাতের ইমোজির বদলে আঁকা SVG।
// পাওনা (receivable): কয়েন-গাছ — বীজ-কয়েন থেকে গাছ গজিয়ে বড় কয়েন ফলেছে (দান করলে বাড়ে)।
// দেনা (payable): ছোট হতে থাকা কয়েন — বড় থেকে ছোট (ঋণ নিলে কমে)।
// রং: সবুজ (#0B6B3A) আর সোনালি (#C9A227/#F9D658)। viewBox 120x120।
function QardIcon({ type, size }) {
    const sz = size || 26;
    const common = { width: sz, height: sz, viewBox: "0 0 120 120", style: { flexShrink: 0, display: "block" } };
    if (type === "receivable") {
        return (React.createElement("svg", common,
            React.createElement("circle", { cx: 58, cy: 102, r: 12, fill: "#F9D658", stroke: "#C9A227", strokeWidth: 2 }),
            React.createElement("path", { d: "M58 90 Q60 70 64 52", fill: "none", stroke: "#0B6B3A", strokeWidth: 3.5, strokeLinecap: "round" }),
            React.createElement("polygon", { points: "60,74 50,64 44,68 54,76", fill: "#0B6B3A" }),
            React.createElement("polygon", { points: "62,64 70,54 78,58 68,68", fill: "#0B6B3A" }),
            React.createElement("circle", { cx: 66, cy: 34, r: 19, fill: "#F9D658", stroke: "#C9A227", strokeWidth: 2.5 }),
            React.createElement("circle", { cx: 66, cy: 34, r: 14, fill: "none", stroke: "#C9A227", strokeWidth: 1 }),
            React.createElement("text", { x: 66, y: 40, textAnchor: "middle", fontSize: 15, fontWeight: "bold", fill: "#0B6B3A" }, "৳"),
            React.createElement("path", { d: "M100 32 V14", stroke: "#0B6B3A", strokeWidth: 3.5, strokeLinecap: "round" }),
            React.createElement("polygon", { points: "100,8 94,18 106,18", fill: "#0B6B3A" })));
    }
    return (React.createElement("svg", common,
        React.createElement("circle", { cx: 52, cy: 26, r: 19, fill: "#F9D658", stroke: "#C9A227", strokeWidth: 2.5 }),
        React.createElement("circle", { cx: 52, cy: 26, r: 14, fill: "none", stroke: "#C9A227", strokeWidth: 1 }),
        React.createElement("text", { x: 52, y: 32, textAnchor: "middle", fontSize: 15, fontWeight: "bold", fill: "#0B6B3A" }, "৳"),
        React.createElement("circle", { cx: 46, cy: 62, r: 13, fill: "#F9D658", stroke: "#C9A227", strokeWidth: 2 }),
        React.createElement("circle", { cx: 40, cy: 92, r: 9, fill: "#F9D658", stroke: "#C9A227", strokeWidth: 2 }),
        React.createElement("path", { d: "M96 44 V76", stroke: "#0B6B3A", strokeWidth: 3.5, strokeLinecap: "round" }),
        React.createElement("polygon", { points: "96,84 90,74 102,74", fill: "#0B6B3A" })));
}
// "m:cash" / "a:<id>" মান থেকে বেছে নেওয়া মাধ্যম/অ্যাকাউন্টের চিহ্ন + নাম
// (ড্রপডাউনের নিচে দেখানোর জন্য — <select>-এর ভেতরে ছবি বসে না)।
function selIcon(sel, userAccounts) {
    if (!sel)
        return null;
    if (sel.indexOf("a:") === 0) {
        const acc = (userAccounts || []).find((a) => a.id === sel.slice(2));
        if (!acc)
            return null;
        return React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 6 } }, React.createElement(AccountLogo, { account: acc, size: 20 }), acc.name);
    }
    const m = METHODS.find((x) => x.key === sel.slice(2));
    if (!m)
        return null;
    return React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 6 } }, React.createElement(MethodIcon, { methodKey: m.key, label: m.label, size: 20 }), m.label);
}
function DebtsView({ debts, onOpenDebt, onAddDebt }) {
    const [filter, setFilter] = useState("all");
    const filtered = useMemo(() => {
        let list = [...debts];
        if (filter === "receivable")
            list = list.filter((d) => d.type === "receivable");
        if (filter === "payable")
            list = list.filter((d) => d.type === "payable");
        return list.sort((a, b) => {
            const sa = debtStatus(a) === "paid" ? 1 : 0;
            const sb = debtStatus(b) === "paid" ? 1 : 0;
            if (sa !== sb)
                return sa - sb;
            return b.createdAt - a.createdAt;
        });
    }, [debts, filter]);
    const totals = useMemo(() => {
        let receivable = 0, payable = 0;
        for (const d of debts) {
            const r = debtRemaining(d);
            if (r <= 0)
                continue;
            if (d.type === "receivable")
                receivable += r;
            else
                payable += r;
        }
        return { receivable, payable };
    }, [debts]);
    return (React.createElement("div", { style: styles.pageLedger },
        React.createElement("div", { style: styles.summaryCard },
            React.createElement("div", { style: styles.summaryRow },
                React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 6 } }, React.createElement(QardIcon, { type: "receivable", size: 18 }), "মোট প্রাপ্য হক"),
                React.createElement("span", { style: { color: "var(--hk-success)", fontFamily: "'JetBrains Mono', monospace" } }, formatTaka(totals.receivable))),
            React.createElement("div", { style: styles.summaryRow },
                React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 6 } }, React.createElement(QardIcon, { type: "payable", size: 18 }), "মোট করজে হাসানা"),
                React.createElement("span", { style: { color: "var(--hk-danger)", fontFamily: "'JetBrains Mono', monospace" } }, formatTaka(totals.payable)))),
        React.createElement("div", { style: styles.rangeRow }, [
            { key: "all", label: "সব" },
            { key: "receivable", label: "পাওনা (প্রাপ্য হক)" },
            { key: "payable", label: "দেনা (করজে হাসানা)" },
        ].map((f) => (React.createElement("button", { key: f.key, onClick: () => setFilter(f.key), style: Object.assign(Object.assign({}, styles.rangeChip), (filter === f.key ? styles.rangeChipActive : {})) }, f.label)))),
        filtered.length === 0 ? (React.createElement(EmptyState, { text: "\u098F\u0996\u09A8\u09CB \u0995\u09CB\u09A8\u09CB \u09A6\u09C7\u09A8\u09BE-\u09AA\u09BE\u0993\u09A8\u09BE\u09B0 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF \u09A8\u09C7\u0987\u0964 + \u09AC\u09BE\u099F\u09A8\u09C7 \u099A\u09C7\u09AA\u09C7 \u09AF\u09CB\u0997 \u0995\u09B0\u09C1\u09A8\u0964" })) : (React.createElement("div", { style: styles.txList }, filtered.map((d) => {
            const remaining = debtRemaining(d);
            const status = debtStatus(d);
            const dueInfo = debtDueInfo(d);
            return (React.createElement("button", { key: d.id, style: styles.debtRow, onClick: () => onOpenDebt(d) },
                React.createElement("div", { style: styles.txIcon }, React.createElement(QardIcon, { type: d.type, size: 26 })),
                React.createElement("div", { style: styles.txMid },
                    React.createElement("div", { style: styles.txCat },
                        d.person,
                        " ",
                        React.createElement("span", { style: { color: d.type === "receivable" ? "var(--hk-success)" : "var(--hk-danger)", fontWeight: 600 } },
                            "\u00B7 ",
                            d.type === "receivable" ? "প্রাপ্য হক" : "করজে হাসানা")),
                    d.dueDate && React.createElement("div", { style: styles.txMeta },
                        "\u09AB\u09C7\u09B0\u09A4: ",
                        formatDateBn(d.dueDate).full),
                    dueInfo && (dueInfo.key === "overdue" || dueInfo.key === "today" || dueInfo.key === "soon") && (React.createElement("div", { style: Object.assign(Object.assign({}, styles.dueBadge), { color: dueInfo.color, borderColor: dueInfo.color }) }, dueInfo.label))),
                React.createElement("div", { style: { textAlign: "right" } },
                    React.createElement("div", { style: { fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, color: d.type === "receivable" ? "var(--hk-success)" : "var(--hk-danger)" } }, formatTaka(remaining)),
                    React.createElement("div", { style: { fontSize: 10.5, color: STATUS_COLOR[status] } }, STATUS_LABEL[status]))));
        })))));
}
function DebtForm({ initial, onClose, onSave, onDelete, userAccounts, checkPrincipalBalance }) {
    const [person, setPerson] = useState((initial === null || initial === void 0 ? void 0 : initial.person) || "");
    const [type, setType] = useState((initial === null || initial === void 0 ? void 0 : initial.type) || "receivable");
    const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
    const [date, setDate] = useState((initial === null || initial === void 0 ? void 0 : initial.date) || todayStr());
    const [time, setTime] = useState((initial === null || initial === void 0 ? void 0 : initial.time) || nowTimeStr());
    const [dueDate, setDueDate] = useState((initial === null || initial === void 0 ? void 0 : initial.dueDate) || "");
    // "m:cash" = সাধারণ মাধ্যম, "a:<id>" = নামযুক্ত অ্যাকাউন্ট — পরিশোধ ফর্মের মতোই একটি ড্রপডাউন।
    // মূল ধারও Wallet-এর সঙ্গে যুক্ত: ধার নিলে এখানে টাকা ঢোকে, ধার দিলে এখান থেকে বেরোয়।
    // মাধ্যম এখন আয়-ব্যয়ের মতো চিপ; তার নিচে ওই মাধ্যমের ঐচ্ছিক অ্যাকাউন্ট (থাকলে)
    const standaloneList = standaloneAccounts(userAccounts, initial && initial.accountId);
    const [chip, setChip] = useState(() => {
        if (initial && initial.accountId) {
            if (standaloneList.some((a) => a.id === initial.accountId))
                return "a:" + initial.accountId;
            const all = (userAccounts || []).map((a) => Object.assign({}, a, { active: true }));
            const m = METHODS.find((x) => accountsForMethod(all, x.key).some((a) => a.id === initial.accountId));
            return m ? m.key : "cash";
        }
        return (initial && initial.method) || "cash";
    });
    const [subAcc, setSubAcc] = useState((initial && initial.accountId && !standaloneList.some((a) => a.id === initial.accountId)) ? initial.accountId : "");
    const baseSub = chip.indexOf("a:") === 0 ? [] : accountsForMethod(userAccounts, chip);
    const subList = baseSub.concat((userAccounts || []).filter((a) => chip.indexOf("a:") !== 0 && a.id === subAcc && !baseSub.some((x) => x.id === a.id)));
    const walletSel = chip.indexOf("a:") === 0 ? chip : (subAcc ? `a:${subAcc}` : `m:${chip}`);
    const [note, setNote] = useState((initial === null || initial === void 0 ? void 0 : initial.note) || "");
    const [err, setErr] = useState("");
    const handleSave = () => {
        if (!person.trim()) {
            setErr("নাম লিখুন");
            return;
        }
        const num = parseFloat(amount);
        if (!num || num <= 0) {
            setErr("সঠিক পরিমাণ লিখুন");
            return;
        }
        const reps = (initial && initial.repayments) || [];
        if (initial && reps.length > 0) {
            if (type !== initial.type) {
                setErr("পরিশোধ যোগ করা থাকলে ধরন (পাওনা/দেনা) বদলানো যাবে না");
                return;
            }
            const paid = reps.reduce((s, r) => s + r.amount, 0);
            if (num < paid) {
                setErr(`এ পর্যন্ত ${formatTaka(paid)} পরিশোধ হয়েছে — এর কম পরিমাণ লেখা যাবে না`);
                return;
            }
        }
        const isAcct = walletSel.startsWith("a:");
        const method = isAcct ? null : walletSel.slice(2);
        const accountId = isAcct ? walletSel.slice(2) : null;
        // ধার দিলে (পাওনা) আসল টাকা বেরোয় — উৎসে এত টাকা আছে কিনা দেখা হয়
        if (checkPrincipalBalance && !checkPrincipalBalance(type, method, accountId, num, initial ? initial.id : null)) {
            setErr("⚠️ এই মাধ্যম/অ্যাকাউন্টে এত টাকা নেই");
            return;
        }
        onSave({
            person: person.trim(),
            type,
            amount: num,
            date,
            time: time || null,
            dueDate: dueDate || null,
            method,
            accountId,
            note: note.trim(),
        });
    };
    return (React.createElement(ModalShell, { onClose: onClose, title: initial ? "দেনা-পাওনা সম্পাদনা" : "নতুন দেনা-পাওনা" },
        React.createElement("div", { style: styles.typeToggle },
            React.createElement("button", { onClick: () => setType("receivable"), style: Object.assign(Object.assign({}, styles.typeToggleBtn, { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }), (type === "receivable" ? { background: "var(--hk-success-mid)", color: "var(--hk-text-on-dark)" } : {})) }, React.createElement(QardIcon, { type: "receivable", size: 20 }), "প্রাপ্য হক"),
            React.createElement("button", { onClick: () => setType("payable"), style: Object.assign(Object.assign({}, styles.typeToggleBtn, { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 }), (type === "payable" ? { background: "var(--hk-danger-mid)", color: "var(--hk-text-on-dark)" } : {})) }, React.createElement(QardIcon, { type: "payable", size: 20 }), "করজে হাসানা")),
        React.createElement("div", { style: styles.formLabel }, "\u09A8\u09BE\u09AE"),
        React.createElement("input", { style: styles.textInput, type: "text", placeholder: "\u09AF\u09C7\u09AE\u09A8: \u09B0\u09B9\u09BF\u09AE \u09AD\u09BE\u0987", value: person, onChange: (e) => setPerson(e.target.value) }),
        React.createElement("div", { style: Object.assign({}, styles.amountWrap, { padding: "4px 14px", marginBottom: 10 }) },
            React.createElement("span", { style: Object.assign({}, styles.amountSign, { fontSize: 20 }) }, "\u09F3"),
            React.createElement("input", { style: Object.assign({}, styles.amountInput, { fontSize: 22 }), type: "number", inputMode: "decimal", placeholder: "\u09E6", value: amount, onChange: (e) => setAmount(e.target.value) })),
        React.createElement("div", { style: styles.formLabel }, "\u09A4\u09BE\u09B0\u09BF\u0996 \u0993 \u09B8\u09AE\u09AF\u09BC"),
        React.createElement("div", { style: styles.filterRow },
            React.createElement("input", { style: styles.textInput, type: "date", value: date, max: todayStr(), onChange: (e) => setDate(e.target.value) }),
            React.createElement("input", { style: styles.textInput, type: "time", value: time, onChange: (e) => setTime(e.target.value) })),
        React.createElement("div", { style: styles.formLabel }, "\u09AB\u09C7\u09B0\u09A4 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE\u09B0 \u09B8\u09AE\u09CD\u09AD\u09BE\u09AC\u09CD\u09AF \u09A4\u09BE\u09B0\u09BF\u0996 (\u0990\u099A\u09CD\u099B\u09BF\u0995)"),
        React.createElement("input", { style: Object.assign({}, styles.textInput, { padding: "6px 12px", marginBottom: 10 }), type: "date", value: dueDate, onChange: (e) => setDueDate(e.target.value) }),
        React.createElement("div", { style: styles.formLabel }, type === "payable" ? "কোন মাধ্যম/অ্যাকাউন্টে টাকা পেলাম" : "কোন মাধ্যম/অ্যাকাউন্ট থেকে টাকা দিলাম"),
        React.createElement("div", { style: styles.methodRow }, (initial && initial.method === "other" ? DEBT_METHODS : METHODS).map((m) => React.createElement("button", { key: m.key, onClick: () => { setChip(m.key); setSubAcc(""); }, style: Object.assign(Object.assign({}, styles.methodChip), (chip === m.key ? styles.methodChipActive : {})) }, React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 5 } }, React.createElement(MethodIcon, { methodKey: m.key, label: m.label, size: 18 }), m.label))),
            standaloneList.map((a) => React.createElement("button", { key: "a:" + a.id, onClick: () => { setChip("a:" + a.id); setSubAcc(""); }, style: Object.assign(Object.assign({}, styles.methodChip), (chip === "a:" + a.id ? styles.methodChipActive : {})) }, React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 5 } }, React.createElement(AccountLogo, { account: a, size: 18 }), a.name)))),
        subList.length > 0 && React.createElement("div", null,
            React.createElement("div", { style: styles.formLabel }, "নির্দিষ্ট অ্যাকাউন্ট (ঐচ্ছিক)"),
            React.createElement("div", { style: styles.methodRow }, subList.map((a) => React.createElement("button", { key: a.id, onClick: () => setSubAcc(subAcc === a.id ? "" : a.id), style: Object.assign(Object.assign({}, styles.methodChip), (subAcc === a.id ? styles.methodChipActive : {})) }, React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 5 } }, React.createElement(AccountLogo, { account: a, size: 18 }), a.name))))),
        React.createElement("div", { style: styles.formLabel }, "\u09A8\u09CB\u099F / \u0995\u09BE\u09B0\u09A3 (\u0990\u099A\u09CD\u099B\u09BF\u0995)"),
        React.createElement("input", { style: styles.textInput, type: "text", placeholder: "\u09AF\u09C7\u09AE\u09A8: \u0995\u09B0\u099C\u09C7 \u09B9\u09BE\u09B8\u09BE\u09A8\u09BE", value: note, onChange: (e) => setNote(e.target.value) }),
        err ? React.createElement("div", { style: styles.formErr }, err) : null,
        React.createElement("div", { style: styles.formActions },
            onDelete ? React.createElement("button", { style: styles.deleteBtn, onClick: onDelete }, "\u09AE\u09C1\u099B\u09C7 \u09AB\u09C7\u09B2\u09C1\u09A8") : null,
            React.createElement("button", { style: styles.saveBtn, onClick: handleSave }, "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u0995\u09B0\u09C1\u09A8"))));
}
function DebtDetail({ debt, onClose, onUpdate, onDelete, onAddRepayment, onUpdateRepayment, onDeleteRepayment, onRegisterBackHandler, userAccounts, checkRepaymentBalance, checkDynamicRepaymentBalance, checkPrincipalBalance }) {
    const [showEdit, setShowEdit] = useState(false);
    const [showRepay, setShowRepay] = useState(false);
    const [repayAmount, setRepayAmount] = useState("");
    const [repayDate, setRepayDate] = useState(todayStr());
    const [repayTime, setRepayTime] = useState(nowTimeStr());
    const [repayNote, setRepayNote] = useState("");
    const [repayMethod, setRepayMethod] = useState("m:cash");
    const [repayErr, setRepayErr] = useState("");
    const [editingRepaymentId, setEditingRepaymentId] = useState(null);
    const [repayDeleteConfirmId, setRepayDeleteConfirmId] = useState(null);
    const [showStatement, setShowStatement] = useState(false);
    // let App's hardware-back handler know: if the edit-form, repayment
    // form, or statement view has replaced this detail view, a back-press
    // should return to the detail view (not close the whole debt entry)
    useEffect(() => {
        if (!onRegisterBackHandler)
            return;
        onRegisterBackHandler(() => {
            if (showStatement) {
                setShowStatement(false);
                return true;
            }
            if (showRepay) {
                setShowRepay(false);
                return true;
            }
            if (showEdit) {
                setShowEdit(false);
                return true;
            }
            return false;
        });
        return () => onRegisterBackHandler(null);
    }, [showEdit, showRepay, showStatement, onRegisterBackHandler]);
    const remaining = debtRemaining(debt);
    const status = debtStatus(debt);
    const paidTotal = debt.amount - remaining;
    const startEditRepayment = (r) => {
        setEditingRepaymentId(r.id);
        setRepayAmount(String(r.amount));
        setRepayDate(r.date);
        setRepayTime(r.time || nowTimeStr());
        setRepayNote(r.note || "");
        setRepayMethod(r.accountId ? `a:${r.accountId}` : `m:${r.method || "cash"}`);
        setShowRepay(true);
    };
    const cancelRepayForm = () => {
        setShowRepay(false);
        setEditingRepaymentId(null);
        setRepayAmount("");
        setRepayNote("");
        setRepayMethod("m:cash");
        setRepayErr("");
    };
    const submitRepay = () => {
        const num = parseFloat(repayAmount);
        if (!num || num <= 0) {
            setRepayErr("সঠিক পরিমাণ লিখুন");
            return;
        }
        // editing replaces the old repayment rather than adding to it, so
        // the ceiling is "remaining as if this repayment didn't exist yet" —
        // otherwise editing a repayment down would wrongly seem to free up
        // room it already had, and editing it up would wrongly seem blocked
        // by its own old amount
        const oldAmount = editingRepaymentId ? ((debt.repayments.find((r) => r.id === editingRepaymentId) || {}).amount || 0) : 0;
        const ceiling = remaining + oldAmount;
        if (num > ceiling) {
            setRepayErr(`অবশিষ্ট (${formatTaka(ceiling)}) এর বেশি লেখা যাবে না`);
            return;
        }
        // same "m:"/"a:" prefixed-selector convention as TransferForm — one
        // dropdown, either a legacy method or a dynamic account, never both
        const isAcct = repayMethod.startsWith("a:");
        const method = isAcct ? null : repayMethod.slice(2);
        const accountId = isAcct ? repayMethod.slice(2) : null;
        // payable repayments spend real money — check the source actually
        // has it, excluding this repayment's own old effect when editing.
        // receivable repayments (collecting money) are never blocked.
        if (isAcct) {
            if (checkDynamicRepaymentBalance && !checkDynamicRepaymentBalance(debt.type, accountId, num, debt.id, editingRepaymentId)) {
                setRepayErr("⚠️ এই অ্যাকাউন্টে এত টাকা নেই");
                return;
            }
        }
        else if (checkRepaymentBalance && !checkRepaymentBalance(debt.type, method, num, editingRepaymentId)) {
            setRepayErr("⚠️ এই মাধ্যমে এত টাকা নেই");
            return;
        }
        const payload = { amount: num, date: repayDate, time: repayTime || null, note: repayNote.trim(), method, accountId };
        if (editingRepaymentId) {
            onUpdateRepayment(editingRepaymentId, payload);
        }
        else {
            onAddRepayment(payload);
        }
        cancelRepayForm();
    };
    const statementText = useMemo(() => {
        const lines = [];
        lines.push(`${debt.person} — ${debt.type === "receivable" ? "প্রাপ্য হকের হিসাব" : "করজে হাসানার হিসাব"}`);
        lines.push(`মূল পরিমাণ: ${formatTaka(debt.amount)} (${formatDateBn(debt.date).full}${debt.time ? `, ${formatTimeBn(debt.time)}` : ""})`);
        if (debt.dueDate)
            lines.push(`ফেরতের তারিখ: ${formatDateBn(debt.dueDate).full}`);
        if (debt.note)
            lines.push(`কারণ: ${debt.note}`);
        lines.push("");
        lines.push("পরিশোধের ইতিহাস:");
        if (debt.repayments.length === 0)
            lines.push("(এখনো কোনো পরিশোধ হয়নি)");
        debt.repayments.forEach((r) => {
            lines.push(`- ${formatDateBn(r.date).full}${r.time ? `, ${formatTimeBn(r.time)}` : ""}: ${formatTaka(r.amount)}${r.note ? " — " + r.note : ""}`);
        });
        lines.push("");
        lines.push(`মোট পরিশোধ: ${formatTaka(paidTotal)}`);
        lines.push(`অবশিষ্ট: ${formatTaka(remaining)}`);
        return lines.join("\n");
    }, [debt, paidTotal, remaining]);
    const shareStatement = async () => {
        if (navigator.share) {
            try {
                await navigator.share({ title: `${debt.person} — হিসাব`, text: statementText });
            }
            catch (e) {
                // user cancelled share — no action needed
            }
        }
        else {
            setShowStatement(true);
        }
    };
    if (showEdit) {
        return (React.createElement(DebtForm, { initial: debt, userAccounts: userAccounts, checkPrincipalBalance: checkPrincipalBalance, onClose: () => setShowEdit(false), onSave: (patch) => {
                onUpdate(patch);
                setShowEdit(false);
            }, onDelete: () => {
                onDelete();
            } }));
    }
    return (React.createElement(ModalShell, { onClose: onClose, title: debt.person },
        React.createElement("div", { style: styles.debtDetailHeader },
            React.createElement("span", { style: { color: STATUS_COLOR[status], fontWeight: 700 } }, STATUS_LABEL[status]),
            React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 6, color: "var(--hk-label)" } }, React.createElement(QardIcon, { type: debt.type, size: 18 }), debt.type === "receivable" ? "প্রাপ্য হক" : "করজে হাসানা")),
        (() => {
            const dueInfo = debtDueInfo(debt);
            return dueInfo && (dueInfo.key === "overdue" || dueInfo.key === "today" || dueInfo.key === "soon") ? (React.createElement("div", { style: Object.assign(Object.assign({}, styles.dueBadge), { color: dueInfo.color, borderColor: dueInfo.color, marginBottom: 10 }) }, dueInfo.label)) : null;
        })(),
        React.createElement("div", { style: styles.summaryCard },
            React.createElement("div", { style: styles.summaryRow },
                React.createElement("span", null, "\u09AE\u09C2\u09B2 \u09AA\u09B0\u09BF\u09AE\u09BE\u09A3"),
                React.createElement("span", { style: { fontFamily: "'JetBrains Mono', monospace" } }, formatTaka(debt.amount))),
            React.createElement("div", { style: styles.summaryRow },
                React.createElement("span", null, "\u09AA\u09B0\u09BF\u09B6\u09CB\u09A7\u09BF\u09A4"),
                React.createElement("span", { style: { fontFamily: "'JetBrains Mono', monospace", color: "var(--hk-success)" } }, formatTaka(paidTotal))),
            React.createElement("div", { style: styles.summaryDivider }),
            React.createElement("div", { style: styles.summaryRow },
                React.createElement("span", { style: { fontWeight: 700 } }, "\u0985\u09AC\u09B6\u09BF\u09B7\u09CD\u099F"),
                React.createElement("span", { style: { fontWeight: 700, fontFamily: "'JetBrains Mono', monospace", color: "var(--hk-danger)" } }, formatTaka(remaining)))),
        React.createElement("div", { style: styles.formHint },
            formatDateBn(debt.date).full,
            debt.time ? `, ${formatTimeBn(debt.time)}` : "",
            " \u09A4\u09BE\u09B0\u09BF\u0996\u09C7 ",
            debt.accountId ? (((userAccounts || []).find((a) => a.id === debt.accountId) || {}).name || "মুছে ফেলা অ্যাকাউন্ট") : methodLabel(debt.method),
            "-\u098F",
            debt.dueDate ? ` · ফেরতের সম্ভাব্য তারিখ: ${formatDateBn(debt.dueDate).full}` : "",
            debt.note ? ` · কারণ: ${debt.note}` : ""),
        React.createElement("div", { style: styles.formLabel }, "\u09AA\u09B0\u09BF\u09B6\u09CB\u09A7\u09C7\u09B0 \u0987\u09A4\u09BF\u09B9\u09BE\u09B8"),
        // remaining balance shown per repayment row — always recomputed
        // fresh from debt.amount and the full repayments array on every
        // render (never stored/cached), so editing or deleting any past
        // repayment instantly and correctly recalculates every later row —
        // there is no stale/incorrect balance state to go out of sync.
        debt.repayments.length === 0 ? (React.createElement("div", { style: styles.taskEmpty }, "\u098F\u0996\u09A8\u09CB \u0995\u09CB\u09A8\u09CB \u09AA\u09B0\u09BF\u09B6\u09CB\u09A7 \u09AF\u09CB\u0997 \u0995\u09B0\u09BE \u09B9\u09AF\u09BC\u09A8\u09BF\u0964")) : (React.createElement("div", { style: { marginBottom: 10 } }, (() => {
            const asc = [...debt.repayments].sort((a, b) => a.date === b.date ? (a.createdAt || 0) - (b.createdAt || 0) : (a.date < b.date ? -1 : 1));
            let cumulative = 0;
            const withRemaining = asc.map((r) => {
                cumulative += r.amount;
                return Object.assign(Object.assign({}, r), { remainingAfter: debt.amount - cumulative });
            });
            const desc = [...withRemaining].sort((a, b) => a.date === b.date ? (b.createdAt || 0) - (a.createdAt || 0) : (a.date < b.date ? 1 : -1));
            return desc.map((r) => (React.createElement("div", { key: r.id, style: styles.calSpecialEditRow },
                React.createElement("div", null,
                    React.createElement("div", null,
                        formatDateBn(r.date).full,
                        r.time ? `, ${formatTimeBn(r.time)}` : "",
                        " \u2014 ",
                        formatTaka(r.amount),
                        (r.accountId || r.method) ? React.createElement("span", { style: { display: "inline-flex", alignItems: "center", gap: 4 } }, " · ", selIcon(r.accountId ? `a:${r.accountId}` : `m:${r.method || "cash"}`, userAccounts) || (r.accountId ? "মুছে ফেলা অ্যাকাউন্ট" : methodLabel(r.method))) : "",
                        r.note ? ` (${r.note})` : ""),
                    React.createElement("div", { style: { fontSize: 11.5, color: "var(--hk-text-muted)", marginTop: 2 } }, "\u098F\u0987 \u09AA\u09B0\u09BF\u09B6\u09CB\u09A7\u09C7\u09B0 \u09AA\u09B0 \u0985\u09AC\u09B6\u09BF\u09B7\u09CD\u099F: ", formatTaka(r.remainingAfter))),
                React.createElement("div", { style: { display: "flex", gap: 4 } },
                    React.createElement("button", { style: styles.taskDelete, onClick: () => startEditRepayment(r) }, React.createElement(Icon, { name: "edit", size: 13 })),
                    repayDeleteConfirmId === r.id
                        ? React.createElement("button", { style: Object.assign(Object.assign({}, styles.taskDelete), { color: "var(--hk-danger)", fontWeight: 700 }), onClick: () => { onDeleteRepayment(r.id); setRepayDeleteConfirmId(null); } }, "\u09A8\u09BF\u09B6\u09CD\u099A\u09BF\u09A4?")
                        : React.createElement("button", { style: styles.taskDelete, onClick: () => setRepayDeleteConfirmId(r.id) }, "\u2715")))));
        })())),
        remaining > 0 && !showRepay && (React.createElement("button", { style: styles.saveBtn, onClick: () => setShowRepay(true) }, "+ \u09AA\u09B0\u09BF\u09B6\u09CB\u09A7 \u09AF\u09CB\u0997 \u0995\u09B0\u09C1\u09A8")),
        showRepay && (React.createElement("div", { style: { marginTop: 8 } },
            React.createElement("div", { style: { fontWeight: 600, marginBottom: 6 } }, editingRepaymentId ? "\u09AA\u09B0\u09BF\u09B6\u09CB\u09A7 \u09B8\u09AE\u09CD\u09AA\u09BE\u09A6\u09A8\u09BE" : "\u09A8\u09A4\u09C1\u09A8 \u09AA\u09B0\u09BF\u09B6\u09CB\u09A7"),
            React.createElement("div", { style: styles.amountWrap },
                React.createElement("span", { style: styles.amountSign }, "\u09F3"),
                React.createElement("input", { style: styles.amountInput, type: "number", inputMode: "decimal", placeholder: "\u09E6", value: repayAmount, onChange: (e) => setRepayAmount(e.target.value) })),
            React.createElement("div", { style: styles.filterRow },
                React.createElement("input", { style: styles.textInput, type: "date", value: repayDate, max: todayStr(), onChange: (e) => setRepayDate(e.target.value) }),
                React.createElement("input", { style: styles.textInput, type: "time", value: repayTime, onChange: (e) => setRepayTime(e.target.value) })),
            React.createElement("input", { style: styles.textInput, type: "text", placeholder: "\u09A8\u09CB\u099F (\u0990\u099A\u09CD\u099B\u09BF\u0995)", value: repayNote, onChange: (e) => setRepayNote(e.target.value) }),
            React.createElement("div", { style: styles.formLabel }, debt.type === "receivable" ? "\u0995\u09CB\u09A8 \u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F\u09C7 \u099C\u09AE\u09BE \u09B9\u09B2\u09CB" : "\u0995\u09CB\u09A8 \u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F \u09A5\u09C7\u0995\u09C7 \u09A6\u09C7\u0993\u09AF\u09BC\u09BE \u09B9\u09B2\u09CB"),
            React.createElement("select", { style: styles.textInput, value: repayMethod, onChange: (e) => setRepayMethod(e.target.value) },
                React.createElement("optgroup", { label: "\u09AE\u09BE\u09A7\u09CD\u09AF\u09AE" }, METHODS.map((m) => React.createElement("option", { key: `m:${m.key}`, value: `m:${m.key}` }, m.label))),
                (userAccounts || []).filter((a) => a.active !== false).length > 0 && React.createElement("optgroup", { label: "\u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F" }, (userAccounts || []).filter((a) => a.active !== false).map((a) => React.createElement("option", { key: `a:${a.id}`, value: `a:${a.id}` }, a.name)))),
            selIcon(repayMethod, userAccounts) && (React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 6, marginTop: 6, marginBottom: 10, fontSize: 12.5, color: "var(--hk-text-muted)" } }, "বেছে নেওয়া হয়েছে: ", selIcon(repayMethod, userAccounts))),
            repayErr ? React.createElement("div", { style: styles.formErr }, repayErr) : null,
            React.createElement("div", { style: styles.formActions },
                React.createElement("button", { style: styles.deleteBtn, onClick: cancelRepayForm }, "\u09AC\u09BE\u09A4\u09BF\u09B2"),
                React.createElement("button", { style: styles.saveBtn, onClick: submitRepay }, "\u09B8\u0982\u09B0\u0995\u09CD\u09B7\u09A3 \u0995\u09B0\u09C1\u09A8")))),
        React.createElement("div", { style: { height: 12 } }),
        React.createElement("button", { style: styles.settingsRow, onClick: shareStatement },
            React.createElement("span", null,
                React.createElement(Icon, { name: "reports", size: 15, style: { verticalAlign: "-3px", marginRight: 5 } }),
                " \u09B8\u09CD\u099F\u09C7\u099F\u09AE\u09C7\u09A8\u09CD\u099F \u09B6\u09C7\u09AF\u09BC\u09BE\u09B0/\u09A6\u09C7\u0996\u09C1\u09A8"),
            React.createElement("span", { style: styles.settingsRowValue }, "\u203A")),
        showStatement && (React.createElement("div", null,
            React.createElement("textarea", { readOnly: true, style: styles.exportBox, value: statementText, onFocus: (e) => e.target.select() }))),
        React.createElement("div", { style: { height: 8 } }),
        React.createElement("button", { style: styles.settingsRow, onClick: () => setShowEdit(true) },
            React.createElement("span", null,
                React.createElement(Icon, { name: "edit", size: 15, style: { verticalAlign: "-3px", marginRight: 5 } }),
                " \u09A4\u09A5\u09CD\u09AF \u09B8\u09AE\u09CD\u09AA\u09BE\u09A6\u09A8\u09BE \u0995\u09B0\u09C1\u09A8"),
            React.createElement("span", { style: styles.settingsRowValue }, "\u203A")),
        React.createElement("div", { style: { height: 8 } }),
        React.createElement("button", { style: styles.dangerLink, onClick: onDelete }, "\u098F\u0987 \u098F\u09A8\u09CD\u099F\u09CD\u09B0\u09BF\u099F\u09BF \u09AE\u09C1\u099B\u09C7 \u09AB\u09C7\u09B2\u09C1\u09A8")));
}
function TransferForm({ initial, onClose, onSave, onDelete, onCheckBalance, onCheckDynamicBalance, userAccounts }) {
    // combined selector values are prefixed so one dropdown can offer both
    // systems without ambiguity: "m:cash" = legacy method, "a:<id>" =
    // dynamic account. Defaults match the old cash→bank default exactly,
    // so anyone not using dynamic accounts sees no behavior change at all.
    // Editing seeds from whichever side each field actually used —
    // accountId takes precedence when present, exactly mirroring how
    // TransferHistoryModal decides which label to show.
    // সম্পাদনার সময় এই স্থানান্তরের অ্যাকাউন্ট নিষ্ক্রিয় হলেও তালিকায় থাকে (নইলে ড্রপডাউন ফাঁকা দেখাতো)
    const activeAccounts = (userAccounts || []).filter((a) => a.active !== false || (initial && (initial.fromAccountId === a.id || initial.toAccountId === a.id)));
    const selFor = (accId, method, fallback) => accId ? `a:${accId}` : method ? `m:${method}` : fallback;
    const [fromSel, setFromSel] = useState(() => selFor(initial === null || initial === void 0 ? void 0 : initial.fromAccountId, initial === null || initial === void 0 ? void 0 : initial.fromMethod, "m:cash"));
    const [toSel, setToSel] = useState(() => selFor(initial === null || initial === void 0 ? void 0 : initial.toAccountId, initial === null || initial === void 0 ? void 0 : initial.toMethod, "m:bank"));
    const [amount, setAmount] = useState(initial ? String(initial.amount) : "");
    const [date, setDate] = useState((initial === null || initial === void 0 ? void 0 : initial.date) || todayStr());
    const [time, setTime] = useState((initial === null || initial === void 0 ? void 0 : initial.time) || nowTimeStr());
    const [note, setNote] = useState((initial === null || initial === void 0 ? void 0 : initial.note) || "");
    const [err, setErr] = useState("");
    const parseSel = (sel) => sel.startsWith("a:") ? { accountId: sel.slice(2) } : { method: sel.slice(2) };
    const selLabel = (sel) => {
        const p = parseSel(sel);
        if (p.accountId)
            return ((userAccounts || []).find((a) => a.id === p.accountId) || {}).name || p.accountId;
        return methodLabel(p.method);
    };
    // সম্পাদনার সময় এই স্থানান্তরের নিজের আগের প্রভাব বাদ দিয়ে হিসাব হয় —
    // নইলে পুরনো ডেবিট নতুন অঙ্কের সঙ্গে দু'বার গোনা হতো (লাইভ ও সংরক্ষণ — দুই যাচাইতেই)।
    const excludeId = (initial === null || initial === void 0 ? void 0 : initial.id) || null;
    // লাইভ সতর্কতা: সংরক্ষণ চাপলে যে ব্যালেন্স যাচাই হয়, সেটাই প্রতিটি
    // অক্ষর লিখলেই মূল্যায়ন হয় — তাই সতর্কতা টাইপ করার সাথে সাথেই আসে।
    // সংরক্ষণ বোতাম আগের মতোই আটকায়; এটা শুধু সতর্কতাটা আগে দেখায়।
    // (parseSel/selLabel-এর নিচে রাখা হয়েছে — ওপরে রাখলে টাইপ করার
    // সময়ই ক্র্যাশ করত, কারণ useMemo-র ভেতর থেকে ওগুলো তখনো তৈরি হয়নি।)
    const liveErr = useMemo(() => {
        const num = parseFloat(amount);
        if (!num || num <= 0)
            return "";
        const from = parseSel(fromSel);
        if (from.accountId) {
            if (onCheckDynamicBalance && !onCheckDynamicBalance(from.accountId, num, excludeId))
                return `⚠️ ${selLabel(fromSel)}-এ এত টাকা নেই`;
        }
        else if (onCheckBalance && !onCheckBalance(from.method, num, excludeId)) {
            return `⚠️ ${selLabel(fromSel)}-এ এত টাকা নেই`;
        }
        return "";
    }, [amount, fromSel, excludeId, onCheckBalance, onCheckDynamicBalance, userAccounts]);
    const shownErr = err || liveErr;
    const handleSave = () => {
        const num = parseFloat(amount);
        if (!num || num <= 0) {
            setErr("সঠিক পরিমাণ লিখুন");
            return;
        }
        if (fromSel === toSel) {
            setErr("উৎস ও গন্তব্য একই হতে পারবে না");
            return;
        }
        const from = parseSel(fromSel);
        const to = parseSel(toSel);
        if (from.accountId) {
            if (onCheckDynamicBalance && !onCheckDynamicBalance(from.accountId, num, excludeId)) {
                setErr(`⚠️ ${selLabel(fromSel)}-এ এত টাকা নেই`);
                return;
            }
        }
        else if (onCheckBalance && !onCheckBalance(from.method, num, excludeId)) {
            setErr(`⚠️ ${selLabel(fromSel)}-এ এত টাকা নেই`);
            return;
        }
        onSave({
            // legacy fields — null when that side is a dynamic account, so
            // computeAccountBalances (legacy) naturally skips it, never
            // double-counting alongside computeDynamicAccountBalances
            fromMethod: from.method || null,
            toMethod: to.method || null,
            fromAccountId: from.accountId || null,
            toAccountId: to.accountId || null,
            amount: num, date, time: time || null, note: note.trim(),
            // এই ফর্ম শুধু সফল স্থানান্তরই সংরক্ষণ করে (অপর্যাপ্ত ব্যালেন্সে উপরেই আটকে যায়, কিছু কাটে না) — অবস্থা: সফল
            status: "success",
        });
    };
    return (React.createElement(ModalShell, { onClose: onClose, title: initial ? "\u09B8\u09CD\u09A5\u09BE\u09A8\u09BE\u09A8\u09CD\u09A4\u09B0 \u09B8\u09AE\u09CD\u09AA\u09BE\u09A6\u09A8\u09BE" : "\u099F\u09BE\u0995\u09BE \u09B8\u09CD\u09A5\u09BE\u09A8\u09BE\u09A8\u09CD\u09A4\u09B0" },
        React.createElement("div", { style: styles.transferRow },
            React.createElement("div", { style: { flex: 1 } },
                React.createElement("div", { style: styles.formLabel }, "\u09A5\u09C7\u0995\u09C7"),
                React.createElement("select", { style: styles.methodSelect, value: fromSel, onChange: (e) => setFromSel(e.target.value) },
                    React.createElement("optgroup", { label: "\u09AE\u09BE\u09A7\u09CD\u09AF\u09AE" }, METHODS.map((m) => (React.createElement("option", { key: `m:${m.key}`, value: `m:${m.key}` }, m.label)))),
                    activeAccounts.length > 0 && React.createElement("optgroup", { label: "\u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F" }, activeAccounts.map((a) => (React.createElement("option", { key: `a:${a.id}`, value: `a:${a.id}` }, a.name))))),
                selIcon(fromSel, userAccounts) && (React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 6, marginTop: 6, fontSize: 12.5, color: "var(--hk-text-muted)" } }, selIcon(fromSel, userAccounts)))),
            React.createElement("div", { style: styles.transferArrow }, "\u2192"),
            React.createElement("div", { style: { flex: 1 } },
                React.createElement("div", { style: styles.formLabel }, "\u098F"),
                React.createElement("select", { style: styles.methodSelect, value: toSel, onChange: (e) => setToSel(e.target.value) },
                    React.createElement("optgroup", { label: "\u09AE\u09BE\u09A7\u09CD\u09AF\u09AE" }, METHODS.map((m) => (React.createElement("option", { key: `m:${m.key}`, value: `m:${m.key}` }, m.label)))),
                    activeAccounts.length > 0 && React.createElement("optgroup", { label: "\u0985\u09CD\u09AF\u09BE\u0995\u09BE\u0989\u09A8\u09CD\u099F" }, activeAccounts.map((a) => (React.createElement("option", { key: `a:${a.id}`, value: `a:${a.id}` }, a.name))))),
                selIcon(toSel, userAccounts) && (React.createElement("div", { style: { display: "flex", alignItems: "center", gap: 6, marginTop: 6, fontSize: 12.5, color: "var(--hk-text-muted)" } }, selIcon(toSel, userAccounts))))),
        React.createElement("div", { style: styles.amountWrap },
            React.createElement("span", { style: styles.amountSign }, "\u09F3"),
            React.createElement("input", { style: styles.amountInput, type: "number", inputMode: "decimal", placeholder: "\u09E6", value: amount, onChange: (e) => setAmount(e.target.value) })),
        React.createElement("div", { style: styles.formLabel }, "\u09A4\u09BE\u09B0\u09BF\u0996 \u0993 \u09B8\u09AE\u09AF\u09BC"),
        React.createElement("div", { style: styles.filterRow },
            React.createElement("input", { style: styles.textInput, type: "date", value: date, max: todayStr(), onChange: (e) => setDate(e.target.value) }),
            React.createElement("input", { style: styles.textInput, type: "time", value: time, onChange: (e) => setTime(e.target.value) })),
        React.createElement("div", { style: styles.formLabel }, "\u09A8\u09CB\u099F (\u0990\u099A\u09CD\u099B\u09BF\u0995)"),
        React.createElement("input", { style: styles.textInput, type: "text", placeholder: "\u09AF\u09C7\u09AE\u09A8: \u098F\u099F\u09BF\u098F\u09AE \u09A5\u09C7\u0995\u09C7 \u09A4\u09CB\u09B2\u09BE", value: note, onChange: (e) => setNote(e.target.value) }),
        shownErr ? React.createElement("div", { style: styles.formErr }, shownErr) : null,
        React.createElement("div", { style: styles.formActions },
            onDelete ? React.createElement("button", { style: styles.deleteBtn, onClick: onDelete }, "\u09AE\u09C1\u099B\u09C7 \u09AB\u09C7\u09B2\u09C1\u09A8") : null,
            React.createElement("button", { style: styles.saveBtn, onClick: handleSave }, "\u09B8\u09CD\u09A5\u09BE\u09A8\u09BE\u09A8\u09CD\u09A4\u09B0 \u0995\u09B0\u09C1\u09A8"))));
}
function TransferHistoryModal({ transfers, onClose, onDelete, onEdit, userAccounts }) {
    const sorted = useMemo(() => [...transfers].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : b.date < a.date ? -1 : 1)), [transfers]);
    // resolves either side of a transfer to a display label — a dynamic
    // account (by accountId) if the transfer used one, otherwise the
    // legacy method label exactly as before. Old transfers (no accountId
    // field at all) fall straight through to methodLabel, unaffected.
    const sideLabel = (tr, prefix) => {
        const accId = tr[`${prefix}AccountId`];
        if (accId) {
            const acc = (userAccounts || []).find((a) => a.id === accId);
            return acc ? acc.name : "মুছে ফেলা অ্যাকাউন্ট";
        }
        return methodLabel(tr[`${prefix}Method`]);
    };
    // ইতিহাসের সারিতে নামের পাশে মাধ্যম/অ্যাকাউন্টের চিহ্ন
    const sideIcon = (tr, prefix) => {
        const accId = tr[`${prefix}AccountId`];
        if (accId) {
            const acc = (userAccounts || []).find((a) => a.id === accId);
            return acc ? React.createElement(AccountLogo, { account: acc, size: 16 }) : null;
        }
        const m = tr[`${prefix}Method`];
        return m ? React.createElement(MethodIcon, { methodKey: m, size: 16 }) : null;
    };
    return (React.createElement(ModalShell, { onClose: onClose, title: "\u09B8\u09CD\u09A5\u09BE\u09A8\u09BE\u09A8\u09CD\u09A4\u09B0\u09C7\u09B0 \u0987\u09A4\u09BF\u09B9\u09BE\u09B8" }, sorted.length === 0 ? (React.createElement(EmptyState, { text: "\u098F\u0996\u09A8\u09CB \u0995\u09CB\u09A8\u09CB \u099F\u09BE\u0995\u09BE \u09B8\u09CD\u09A5\u09BE\u09A8\u09BE\u09A8\u09CD\u09A4\u09B0 \u0995\u09B0\u09BE \u09B9\u09AF\u09BC\u09A8\u09BF\u0964" })) : (React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: 8 } }, sorted.map((tr) => (React.createElement("div", { key: tr.id, style: styles.transferHistoryRow },
        React.createElement("div", { style: styles.transferMid },
            React.createElement("div", { style: Object.assign({}, styles.txCat, { display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }) },
                sideIcon(tr, "from"),
                sideLabel(tr, "from"),
                React.createElement("span", { style: { color: "var(--hk-label)" } }, "→"),
                sideIcon(tr, "to"),
                sideLabel(tr, "to")),
            React.createElement("div", { style: styles.txMeta },
                formatDateBn(tr.date).full,
                tr.time ? `, ${formatTimeBn(tr.time)}` : "",
                tr.note ? ` · ${tr.note}` : "")),
        React.createElement("div", { style: { textAlign: "right" } },
            React.createElement("div", { style: { fontFamily: "'JetBrains Mono', monospace", fontWeight: 700, color: "var(--hk-text)" } }, formatTaka(tr.amount)),
            React.createElement("div", { style: { display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 2 } },
                React.createElement("button", { style: styles.transferDeleteLink, onClick: () => onEdit(tr) }, "\u09B8\u09AE\u09CD\u09AA\u09BE\u09A6\u09A8\u09BE"),
                React.createElement("button", { style: styles.transferDeleteLink, onClick: () => onDelete(tr.id) }, "\u09AE\u09C1\u099B\u09C1\u09A8"))))))))));
}
