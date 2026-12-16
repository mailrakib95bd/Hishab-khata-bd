// হিসাব-খাতা — optional cloud account / backup layer.
//
// This is a native ES module (loaded via <script type="module">), so it can
// use `import` straight from a CDN URL — no bundler, no Babel. It sets up
// window.FB with the small set of methods the app already expects, then
// fires a "fb-ready" event. If there's no internet or the CDN is
// unreachable, the imports below simply fail and window.FB is never set —
// the app already treats that as "local-only mode" and keeps working.
//
// Firestore data model (kept intentionally simple — one document per user,
// matching how the app already treats all of its data as a single local
// blob): users/{uid} → { transactions, budget, tasks, specialDays, debts,
// expenseCats, incomeCats, categoryBudgets, accountOpening, transfers,
// updatedAt }. The device PIN is deliberately never synced.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  initializeFirestore,
  doc,
  getDoc,
  setDoc as _setDoc,
  collection,
  getDocs as _getDocs,
  updateDoc as _updateDoc,
  deleteDoc as _deleteDoc,
  query,
  orderBy,
  writeBatch as _writeBatch,
  where,
  limit,
  increment,
  arrayUnion,
  arrayRemove,
  onSnapshot,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
// the whole namespace too, so the offline-cache helpers below are optional
// (a missing export must never break the module's static link)
import * as FSNS from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCdP50tFbtAH5vPT8fAr6c6H0DUY6TrJk0",
  authDomain: "rakib-hossen-55e03.firebaseapp.com",
  projectId: "rakib-hossen-55e03",
  storageBucket: "rakib-hossen-55e03.firebasestorage.app",
  messagingSenderId: "387454418900",
  appId: "1:387454418900:web:4872a9d1b17caba6b46041",
  measurementId: "G-TSDY7NXNQX",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// Firestore's default streaming transport (WebChannel/gRPC-Web) is built
// for real browsers and can silently fail inside an Android WebView (writes
// still go through, since those use a simpler request, but reads never
// sync — exactly "নতুন ট্রানজেকশন যোগ হয় কিন্তু পুরোনো ইতিহাস/ডেটা আসে না",
// which only ever showed up in the packaged APK, never on the web). Forcing
// long-polling here is the documented fix for Firestore inside WebViews —
// it's a bit chattier than streaming but works reliably everywhere,
// browser included, so this is safe to always turn on rather than only for
// native builds.
let db;
try {
  // OFFLINE SUPPORT: keep a persistent copy of everything the person has
  // opened (family, members, plans, shopping lists, purchases…) on the device
  // (IndexedDB). With it, reads keep working with no internet and every write
  // is queued locally and uploaded automatically when the connection returns.
  // Falls back to the plain (memory-only) cache if the browser/WebView can't
  // do persistence.
  const baseOpts = { experimentalAutoDetectLongPolling: true };
  let opts = baseOpts;
  try {
    if (FSNS.persistentLocalCache) {
      opts = Object.assign({}, baseOpts, {
        localCache: FSNS.persistentLocalCache(FSNS.persistentMultipleTabManager ? { tabManager: FSNS.persistentMultipleTabManager() } : {}),
      });
    }
  } catch (e) { opts = baseOpts; }
  db = initializeFirestore(app, opts);
} catch (e) {
  // initializeFirestore throws if something (e.g. a hot-reload in dev)
  // already initialized Firestore for this app — fall back to the
  // already-initialized instance rather than crash the whole module.
  db = getFirestore(app);
}

// Offline-safe writes. With the persistent cache a write is applied locally
// at once and snapshot listeners already show it, but the write PROMISE only
// settles after the server acknowledges — which never happens while offline,
// so every "Save" button would hang forever. settle() lets the caller carry on
// when the device is offline (or the server is slow): the write stays queued
// and uploads by itself later. Real errors (e.g. permission-denied) that come
// back while we are still waiting are still thrown to the caller.
const SETTLE_MS = 4000;
function settle(p) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) { p.catch(() => {}); return Promise.resolve(); }
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, SETTLE_MS);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
// গুরুত্বপূর্ণ লেখা (Invitation পাঠানো/গ্রহণ) settle()-এর মতো ৪ সেকেন্ডে "সফল" ধরে নেয় না — সার্ভারের নিশ্চিতকরণ পর্যন্ত
// অপেক্ষা করে। ধীর নেটওয়ার্কে rules-এর প্রত্যাখ্যান ৪ সেকেন্ডের পরে এলে আগে ব্যবহারকারী "পাঠানো হয়েছে ✅" দেখত অথচ
// Invitation সার্ভারে যেতই না। এখন প্রত্যাখ্যান/টাইমআউট স্পষ্ট ত্রুটি হয়ে ফেরে।
function strict(p, ms = 20000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error("সার্ভার সাড়া দিচ্ছে না — ইন্টারনেট দেখে আবার চেষ্টা করুন"), { code: "timeout" })), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
// Every one-shot collection read goes through here. A plain getDocs() can wait
// forever when the server never answers (blocked/slow network, exhausted quota,
// WebView long-polling stuck) — the family screen then showed "loading" for ever
// with no error and no retry. Now: ask the server with a 12s limit; if it does
// not answer, fall back to the device's saved copy; with neither, a clear error.
async function getDocs(q) {
  try {
    return await strict(FSNS.getDocsFromServer ? FSNS.getDocsFromServer(q) : _getDocs(q), 12000);
  } catch (e) {
    if (e && e.code === "permission-denied") throw e;
    try {
      if (FSNS.getDocsFromCache) {
        const c = await FSNS.getDocsFromCache(q);
        if (c && !c.empty) return c;
      }
    } catch (e2) { /* no saved copy */ }
    throw e;
  }
}
const setDoc = (...a) => settle(_setDoc(...a));
const updateDoc = (...a) => settle(_updateDoc(...a));
const deleteDoc = (...a) => settle(_deleteDoc(...a));
// addDoc waits for the server too; make the id locally instead (same result)
const addDoc = async (colRef, data) => { const ref = doc(colRef); await setDoc(ref, data); return ref; };
const writeBatch = (d) => { const b = _writeBatch(d); const commit = b.commit.bind(b); b.commit = () => settle(commit()); return b; };

async function signInGoogle() {
  const provider = new GoogleAuthProvider();
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    // popups are blocked in some mobile in-app browsers — fall back to a
    // full-page redirect flow instead of failing outright
    if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) {
      await signInWithRedirect(auth, provider);
    } else {
      throw e;
    }
  }
}

let famCache = { at: 0, uid: null, ids: [] };

window.FB = {
  onAuthChange(cb) {
    return onAuthStateChanged(auth, cb);
  },
  signInGoogle,
  async signInEmail(email, password) {
    await signInWithEmailAndPassword(auth, email, password);
  },
  async signUpEmail(email, password) {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    // Invitation পেতে ইমেইল যাচাই লাগে — তাই সাইন-আপের সাথেই যাচাই-ইমেইল পাঠানো হয় (ব্যর্থ হলে সাইন-আপ আটকায় না)
    try { await sendEmailVerification(cred.user); } catch (e) { /* পরে "যাচাই-ইমেইল পাঠান" বোতাম থেকে আবার পাঠানো যাবে */ }
  },
  // ইমেইল/পাসওয়ার্ড অ্যাকাউন্টের যাচাই-লিংক (Google অ্যাকাউন্ট আগে থেকেই যাচাইকৃত)
  async sendVerificationEmail() {
    const u = auth.currentUser;
    if (!u) throw new Error("auth/no-user");
    await sendEmailVerification(u);
  },
  // লিংকে ক্লিক করার পর নতুন অবস্থা টানে — emailVerified ও Firestore rules-এর টোকেন দুটোই আপডেট হয়
  async refreshVerification() {
    const u = auth.currentUser;
    if (!u) return false;
    await u.reload();
    if (u.emailVerified) await u.getIdToken(true);
    return !!u.emailVerified;
  },
  async resetPassword(email) {
    await sendPasswordResetEmail(auth, email);
  },
  async logOut() {
    await signOut(auth);
  },
  // v51: the personal blob is the account's only copy in the cloud, so it
  // must NOT use settle() — settle resolves after 4s even when the server
  // never acknowledged, which made the app clear its pending-sync flag and
  // show "সিঙ্ক সম্পন্ন" for pushes that never landed (2026-12-11: a restore
  // showed synced locally while Firestore still held the old copy).
  // loadCloudData is server-first for the same reason: plain getDoc can
  // return the persistent-cache copy and hide that the server copy differs.
  // Cache is only a fallback when the device is actually offline.
  async loadCloudData(uid) {
    const ref = doc(db, "users", uid);
    try {
      const snap = FSNS.getDocFromServer ? await strict(FSNS.getDocFromServer(ref)) : await getDoc(ref);
      return snap.exists() ? snap.data() : null;
    } catch (e) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        const snap = await getDoc(ref);
        return snap.exists() ? snap.data() : null;
      }
      throw e;
    }
  },
  // Resolves ONLY after the server acknowledges the write AND a server
  // read-back shows updatedAt >= the stamp we sent; otherwise it throws
  // (timeout / sync-not-verified) so callers keep the pending-sync flag
  // and show an error instead of "synced". A caller-provided updatedAt is
  // respected (app.js stamps max(now, local+1, cloud+1) so a push always
  // wins the next timestamp comparison); otherwise stamp now. Returns
  // the stamp. Family/planning writes keep settle() — only this
  // whole-account blob is verified.
  async saveCloudData(uid, data) {
    const stamp = data && typeof data.updatedAt === "number" && Number.isFinite(data.updatedAt) ? data.updatedAt : Date.now();
    const ref = doc(db, "users", uid);
    await strict(_setDoc(ref, { ...data, updatedAt: stamp }));
    if (FSNS.getDocFromServer) {
      const snap = await strict(FSNS.getDocFromServer(ref));
      const serverTs = snap.exists() && typeof snap.data().updatedAt === "number" ? snap.data().updatedAt : 0;
      if (!snap.exists() || serverTs < stamp) {
        throw Object.assign(new Error("সিঙ্ক যাচাই হয়নি — ডেটা সার্ভারে পৌঁছেছে কিনা নিশ্চিত হওয়া যায়নি"), { code: "sync-not-verified" });
      }
    }
    return stamp;
  },
  // ---- admin-managed global collections: notices, dailyMessages,
  // adminSpecialDays. Reads are allowed for any signed-in user; writes are
  // rejected server-side by firestore.rules unless request.auth.uid matches
  // the primary admin UID — the isAdmin() check the UI does before calling
  // these is only for hiding the buttons, never the actual security
  // boundary. See firestore.rules for the enforced rule.
  async listCollection(name) {
    const snap = await getDocs(query(collection(db, name), orderBy("createdAt", "desc")));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async addDocTo(name, data) {
    const ref = await addDoc(collection(db, name), { ...data, createdAt: Date.now() });
    return ref.id;
  },
  async updateDocIn(name, id, patch) {
    await updateDoc(doc(db, name, id), { ...patch, updatedAt: Date.now() });
  },
  async deleteDocFrom(name, id) {
    await deleteDoc(doc(db, name, id));
  },
  // bulk-import special days in one atomic batch (max 500 per Firestore
  // batch — the caller chunks larger imports)
  async batchAddTo(name, items) {
    const batch = writeBatch(db);
    items.forEach((item) => {
      const ref = doc(collection(db, name));
      batch.set(ref, { ...item, createdAt: Date.now() });
    });
    await batch.commit();
  },

  // ---- Family Bazar ----------------------------------------------------
  // Thin data layer. The SECURITY BOUNDARY is firestore.rules — nothing here
  // is trusted. All money maths / write planning lives in family-bazar-core.js
  // (pure + unit-tested); this file only turns a plan into Firestore writes.
  //
  //   families/{f}                      name, ownerId, memberUids[], photoURL …
  //   families/{f}/members/{uid}        role, permissions, relation …
  //   invitations/{id}                  top level: an invitee finds theirs by e-mail
  //   families/{f}/purchases/{id}       one doc per shopping trip; items[] embedded
  //   families/{f}/priceHistory/{p_i}   one row per item, id = purchaseId_itemId
  //   families/{f}/locations/{id}       latest price per product × place × unit
  //   families/{f}/memberMonthly/{u_m}  per-member monthly totals (+ per day)
  //   families/{f}/memberCategoryMonthly/{u_m}
  //   families/{f}/products | categories | budgets

  currentUser() {
    return auth.currentUser;
  },
  // invitations are only honoured for a verified e-mail (Google sign-in)
  emailVerified() {
    return !!(auth.currentUser && auth.currentUser.emailVerified);
  },

  async myFamilies() {
    const uid = auth.currentUser.uid;
    const snap = await getDocs(query(collection(db, "families"), where("memberUids", "array-contains", uid)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  // family doc + the owner's own member doc in ONE batch (the rules check them together)
  async createFamily(name, icon) {
    const u = auth.currentUser;
    const now = Date.now();
    const fref = doc(collection(db, "families"));
    const batch = writeBatch(db);
    batch.set(fref, {
      name: String(name).trim(), photoURL: null, ownerId: u.uid, memberUids: [u.uid],
      active: true, settings: { icon: icon || "🏠" }, createdAt: now, updatedAt: now,
    });
    batch.set(doc(db, "families", fref.id, "members", u.uid), {
      uid: u.uid, name: u.displayName || (u.email || "").split("@")[0] || "আমি", email: u.email || "",
      photoURL: u.photoURL || null, relation: "self", role: "owner",
      permissions: window.FBCore.permissionPreset("owner"), status: "active", joinedAt: now, updatedAt: now,
    });
    await batch.commit();
    return fref.id;
  },

  // live family document (name / icon / settings) for everyone in the family
  subscribeFamily(familyId, cb) {
    return onSnapshot(doc(db, "families", familyId), (snap) => { if (snap.exists()) cb({ id: snap.id, ...snap.data() }); }, () => {});
  },

  async updateFamily(familyId, patch) {
    const allowed = {};
    ["name", "photoURL", "settings"].forEach((k) => { if (k in patch && patch[k] !== undefined) allowed[k] = patch[k]; });
    if (allowed.settings) allowed.settings = JSON.parse(JSON.stringify(allowed.settings)); // drops any undefined inside
    await updateDoc(doc(db, "families", familyId), { ...allowed, updatedAt: Date.now() });
  },

  // owner only. Family data is removed collection by collection (Firestore has
  // no recursive delete from a client); members' docs go first, the family doc
  // next, and the owner's own member doc last.
  async deleteFamily(familyId) {
    const uid = auth.currentUser.uid;
    const wipe = async (refs) => {
      for (let i = 0; i < refs.length; i += 400) {
        const b = writeBatch(db);
        refs.slice(i, i + 400).forEach((r) => b.delete(r));
        await b.commit();
      }
    };
    for (const name of ["purchases", "priceHistory", "locations", "memberMonthly", "memberCategoryMonthly", "memberOtherMonthly", "products", "categories", "budgets"]) {
      const snap = await getDocs(collection(db, "families", familyId, name));
      await wipe(snap.docs.map((d) => d.ref));
    }
    const inv = await getDocs(query(collection(db, "invitations"), where("invitedBy", "==", uid), where("familyId", "==", familyId)));
    await wipe(inv.docs.map((d) => d.ref));
    const mem = await getDocs(collection(db, "families", familyId, "members"));
    await wipe(mem.docs.filter((d) => d.id !== uid).map((d) => d.ref));
    await deleteDoc(doc(db, "families", familyId));
    await deleteDoc(doc(db, "families", familyId, "members", uid));
  },

  async familyMembers(familyId) {
    const snap = await getDocs(collection(db, "families", familyId, "members"));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  // live member list — so a name (or phone/role/permission) change is seen
  // by every other family member immediately, not just on next reload
  subscribeFamilyMembers(familyId, cb) {
    return onSnapshot(collection(db, "families", familyId, "members"), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, () => cb(null)); // null = the listener failed (e.g. no longer a member) — distinct from a real empty list
  },

  // manager changing role / permissions / relation, or a person editing
  // their own name/photo/relation/phone; the family OWNER may additionally
  // edit ANY member's name/photo/relation/phone (not just role/permissions)
  async updateFamilyMember(familyId, memberUid, patch) {
    const allowed = {};
    // শুধু এই ফিল্ডগুলো বদলায় — uid ও email কখনোই নয়, তাই সদস্যের পরিচয় অপরিবর্তিত থাকে
    ["role", "permissions", "relation", "name", "photoURL", "phone"].forEach((k) => { if (k in patch) allowed[k] = patch[k]; });
    if ("name" in allowed) {
      const n = String(allowed.name || "").replace(/\s+/g, " ").trim();
      if (!n) throw new Error("নাম খালি রাখা যাবে না");
      allowed.name = n.slice(0, 60);
    }
    await updateDoc(doc(db, "families", familyId, "members", memberUid), { ...allowed, updatedAt: Date.now() });
  },

  // 🔒 মালিক/এডমিনের ব্যক্তিগত ডাকনাম: families/{f}/memberAliases/{uid} — rules-এ শুধু মালিক ও এডমিন পড়তে/লিখতে পারেন।
  // সদস্যের নিজের নাম (members/{uid}.name) অপরিবর্তিত থাকে, তাই বাকি সবাই সেটাই দেখেন।
  subscribeMemberAliases(familyId, cb) {
    return onSnapshot(collection(db, "families", familyId, "memberAliases"), (snap) => {
      const map = {};
      snap.docs.forEach((d) => { const a = d.data() && d.data().alias; if (a) map[d.id] = a; });
      cb(map);
    }, () => cb({}));
  },
  async setMemberAlias(familyId, memberUid, alias) {
    const ref = doc(db, "families", familyId, "memberAliases", memberUid);
    const a = String(alias || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!a) { await deleteDoc(ref); return; }
    await setDoc(ref, { alias: a, setBy: auth.currentUser.uid, updatedAt: Date.now() });
  },

  // আমার নাম বদলালে আমি যে সব পরিবারে আছি সেখানকার সদস্য-তথ্যেও একই নতুন নাম যায় (সবাই লাইভ দেখে)।
  // নাম ছাড়া আর কিছু ছোঁয়া হয় না। ব্যর্থ হলেও মূল কাজ আটকায় না (best-effort)।
  async syncMyNameToFamilies(name) {
    const u = auth.currentUser;
    const n = String(name || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!u || !n) return 0;
    let done = 0;
    const fams = await this.myFamilies();
    for (const f of fams) {
      try { await updateDoc(doc(db, "families", f.id, "members", u.uid), { name: n, updatedAt: Date.now() }); done++; } catch (e) { /* ignore this family */ }
    }
    return done;
  },

  // remove someone (manager) or leave (memberUid === me): member doc + memberUids in one batch
  async removeFamilyMember(familyId, memberUid) {
    const batch = writeBatch(db);
    batch.update(doc(db, "families", familyId), { memberUids: arrayRemove(memberUid), lastRemovedUid: memberUid, updatedAt: Date.now() });
    batch.delete(doc(db, "families", familyId, "members", memberUid));
    await batch.commit();
  },

  // ---- invitations ----
  async sendInvitation({ familyId, familyName, invitedEmail, relation, role, permissions, phone }) {
    const now = Date.now();
    const ref = doc(collection(db, "invitations"));
    await strict(_setDoc(ref, {
      familyId, familyName, invitedBy: auth.currentUser.uid,
      invitedByName: auth.currentUser.displayName || auth.currentUser.email || "",
      invitedEmail: String(invitedEmail).trim().toLowerCase(), relation, role,
      permissions: window.FBCore.normalizePermissions(permissions),
      phone: String(phone || "").trim().slice(0, 20),
      status: "pending", createdAt: now, expiresAt: now + 7 * 24 * 60 * 60 * 1000,
    }));
    return ref.id;
  },

  // pending, unexpired invitations addressed to MY verified e-mail
  async myIncomingInvitations() {
    const u = auth.currentUser;
    const email = (u.email || "").toLowerCase();
    if (!email) return [];
    // ক্যাশ করা ইউজার-অবজেক্টে emailVerified পুরনো থাকতে পারে — আগে নতুন অবস্থা টানি
    // (rules-এ Invitation "দেখা" যাচাই ছাড়াই চলে; যাচাই লাগে শুধু গ্রহণ করতে — তাই এখানে আর খালি তালিকা ফেরানো হয় না)
    if (!u.emailVerified) { try { await u.reload(); } catch (e) { /* অফলাইন */ } }
    const run = () => getDocs(query(collection(db, "invitations"), where("invitedEmail", "==", email)));
    let snap;
    try { snap = await run(); }
    catch (e) {
      // টোকেনে email_verified পুরনো (false) থাকলে rules আটকায় — টোকেন নতুন করে একবার আবার চেষ্টা
      if (e && /permission-denied/i.test(e.code || e.message || "")) { await u.getIdToken(true); snap = await run(); }
      else throw e;
    }
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .filter((i) => i.status === "pending" && i.expiresAt > Date.now())
      .sort((a, b) => b.createdAt - a.createdAt);
  },
  // লাইভ: আমার ইমেইলে আসা অপেক্ষমাণ Invitation — কেউ পাঠালেই রিলোড ছাড়া সাথে সাথে চলে আসে।
  // পুরনো টোকেনে permission-denied এলে টোকেন নতুন করে একবার আবার চেষ্টা করে।
  subscribeIncomingInvitations(cb, onErr) {
    const u = auth.currentUser;
    const email = u ? (u.email || "").toLowerCase() : "";
    if (!email) { cb([]); return () => {}; }
    let off = null, dead = false, retried = false;
    const start = () => {
      off = onSnapshot(query(collection(db, "invitations"), where("invitedEmail", "==", email)), (snap) => {
        if (dead) return;
        cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))
          .filter((i) => i.status === "pending" && i.expiresAt > Date.now())
          .sort((a, b) => b.createdAt - a.createdAt));
      }, (e) => {
        if (dead) return;
        if (!retried && e && /permission-denied/i.test(e.code || e.message || "")) {
          retried = true;
          u.getIdToken(true).then(() => { if (!dead) start(); }).catch(() => onErr && onErr(e));
        } else if (onErr) onErr(e);
      });
    };
    start();
    return () => { dead = true; if (off) off(); };
  },
  // 🔔 নিচের ট্যাবের সংখ্যার উৎস — আমার সব পরিবার ধরে লাইভ:
  //   plans: অন্য কেউ সাবমিট করেছেন, এখনো অনুমোদনের অপেক্ষায়, এবং আমি অংশগ্রহণকারী অথবা মালিক/এডমিন — আইডির তালিকা
  //   lists: আমাকে বাজার করতে দেওয়া চলমান বাজার-তালিকার আইডির তালিকা
  // "দেখা হয়েছে কি না" ক্লায়েন্টে (FBSeen) ঠিক হয়; এখানে শুধু কী কী আছে তা জানানো হয়।
  subscribeFamilyAlerts(cb) {
    const u = auth.currentUser;
    if (!u) { cb({ plans: [], lists: [] }); return () => {}; }
    const offs = [];
    let dead = false;
    const per = {};
    const emit = () => {
      if (dead) return;
      const out = { plans: [], lists: [] };
      Object.keys(per).forEach((k) => { out.plans = out.plans.concat(per[k].plans); out.lists = out.lists.concat(per[k].lists); });
      cb(out);
    };
    getDocs(query(collection(db, "families"), where("memberUids", "array-contains", u.uid))).then((snap) => {
      if (dead) return;
      snap.docs.slice(0, 8).forEach((fd) => {
        const fid = fd.id;
        let plans = [], lists = [], role = "";
        const calc = () => {
          const admin = role === "owner" || role === "admin";
          per[fid] = {
            plans: plans.filter((p) => p.status === "pending_approval" && p.createdBy !== u.uid &&
              (admin || p.participantMode === "all" || (p.participantUids || []).includes(u.uid))).map((p) => p.id),
            lists: lists.filter((l) => l.status === "in_progress" && l.assignedToUid === u.uid).map((l) => l.id),
          };
          emit();
        };
        offs.push(onSnapshot(doc(db, "families", fid, "members", u.uid), (m) => { role = m.exists() ? (m.data().role || "") : ""; calc(); }, () => {}));
        offs.push(onSnapshot(collection(db, "families", fid, "plans"), (ps) => { plans = ps.docs.map((d) => Object.assign({}, d.data(), { id: d.id })); calc(); }, () => {}));
        offs.push(onSnapshot(collection(db, "families", fid, "shoppingLists"), (ls) => { lists = ls.docs.map((d) => Object.assign({}, d.data(), { id: d.id })); calc(); }, () => {}));
      });
      emit();
    }).catch(() => {});
    return () => { dead = true; offs.forEach((f) => { try { f(); } catch (e) { /* ignore */ } }); };
  },
  // লাইভ: আমার পাঠানো Invitation (এক পরিবারের) — গৃহীত/প্রত্যাখ্যাত হলে সাথে সাথে বদলায়
  subscribeSentInvitations(familyId, cb, onErr) {
    return onSnapshot(query(collection(db, "invitations"), where("invitedBy", "==", auth.currentUser.uid), where("familyId", "==", familyId)),
      (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt - a.createdAt)),
      (e) => { if (onErr) onErr(e); });
  },
  // সমস্যা ধরার জন্য: কোন ইমেইলে, কোন পদ্ধতিতে লগইন, যাচাই আছে কি না
  authInfo() {
    const u = auth.currentUser;
    if (!u) return null;
    return { email: u.email || "", verified: !!u.emailVerified, providers: (u.providerData || []).map((p) => p.providerId) };
  },

  // invitations I sent for one family (pending / accepted / …)
  async familySentInvitations(familyId) {
    const snap = await getDocs(query(collection(db, "invitations"), where("invitedBy", "==", auth.currentUser.uid), where("familyId", "==", familyId)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => b.createdAt - a.createdAt);
  },

  // ONE atomic batch: member doc + memberUids + invitation status. The rules
  // validate the member doc against the invitation, so role/permissions can't be forged.
  async acceptInvitation(invite) {
    const u = auth.currentUser;
    const now = Date.now();
    // Firestore rules ইমেইল-যাচাই পড়ে ID টোকেন থেকে, u.emailVerified থেকে নয়। যাচাইয়ের পর টোকেন নতুন না করলে
    // টোকেনে email_verified তখনও false থাকে ও গ্রহণ "অনুমতি নেই" হয় — তাই আগে টোকেন জোর করে নতুন করি।
    try { await u.reload(); } catch (e) { /* অফলাইন */ }
    let claims = null;
    try { claims = (await u.getIdTokenResult(true)).claims; } catch (e) { /* অফলাইন — নিচে rules-ই সিদ্ধান্ত নেবে */ }
    if (claims && claims.email_verified !== true) {
      throw new Error("আপনার ইমেইল এখনো যাচাই হয়নি। যাচাই-লিংকে চাপুন, তারপর অ্যাপ থেকে Sign Out করে আবার Sign In করে চেষ্টা করুন।");
    }
    const memberRef = doc(db, "families", invite.familyId, "members", u.uid);
    // আগে থেকেই সদস্য হলে (যেমন একই ইমেইলে দ্বিতীয় invitation) নতুন সদস্য তৈরি বা আগের তথ্য ওভাররাইট হবে না —
    // শুধু invitation-টি গৃহীত হিসেবে বন্ধ হবে। এক ইমেইল = এক সদস্য।
    let already = false;
    try { already = (await getDoc(memberRef)).exists(); } catch (e) { already = false; }
    if (already) {
      await updateDoc(doc(db, "invitations", invite.id), { status: "accepted", respondedAt: now });
      return;
    }
    const batch = _writeBatch(db);
    batch.set(memberRef, {
      uid: u.uid, name: u.displayName || (u.email || "").split("@")[0], email: (u.email || "").toLowerCase(),
      photoURL: u.photoURL || null, relation: invite.relation, role: invite.role,
      permissions: invite.permissions, status: "active", joinedAt: now, updatedAt: now, inviteId: invite.id,
      phone: String(invite.phone || "").trim().slice(0, 20),
    });
    batch.update(doc(db, "families", invite.familyId), { memberUids: arrayUnion(u.uid), updatedAt: now });
    batch.update(doc(db, "invitations", invite.id), { status: "accepted", respondedAt: now });
    await strict(batch.commit());
  },
  async rejectInvitation(inviteId) {
    try { await auth.currentUser.getIdToken(true); } catch (e) { /* অফলাইন */ }
    await updateDoc(doc(db, "invitations", inviteId), { status: "rejected", respondedAt: Date.now() });
  },
  async cancelInvitation(inviteId) {
    await updateDoc(doc(db, "invitations", inviteId), { status: "cancelled", respondedAt: Date.now() });
  },

  // ---- catalogues ----
  async familyProducts(familyId) {
    const snap = await getDocs(collection(db, "families", familyId, "products"));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async renameProduct(familyId, productId, oldName, newName) {
    await updateDoc(doc(db, "families", familyId, "products", productId), { name: newName.trim(), aliases: arrayUnion(oldName), updatedAt: Date.now() });
  },
  async setProductArchived(familyId, productId, archived) {
    await updateDoc(doc(db, "families", familyId, "products", productId), { archived: !!archived, updatedAt: Date.now() });
  },
  // owner/admin fixing a product that landed in the wrong category (e.g. a
  // typo created a near-duplicate item under "অন্যান্য") — purchases and
  // price history keep pointing at the same productId, so nothing else
  // needs to change; only future totals-by-category use this going forward.
  async setProductCategory(familyId, productId, categoryId) {
    await updateDoc(doc(db, "families", familyId, "products", productId), { categoryId: categoryId || null, updatedAt: Date.now() });
  },
  async familyCategories(familyId) {
    const snap = await getDocs(collection(db, "families", familyId, "categories"));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async addFamilyCategory(familyId, { name, icon, group }) {
    const me = auth.currentUser;
    const ref = await addDoc(collection(db, "families", familyId, "categories"), { name: name.trim(), icon: icon || "🏷️", group: group || "grocery", createdBy: me ? me.uid : null, createdAt: Date.now() });
    return ref.id;
  },
  // live list — a category made by any member shows on everyone's screen at once
  subscribeFamilyCategories(familyId, cb) {
    return onSnapshot(collection(db, "families", familyId, "categories"), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, () => {});
  },
  async updateFamilyCategory(familyId, id, { name, icon }) {
    await updateDoc(doc(db, "families", familyId, "categories", id), { name: name.trim(), icon: icon || "🏷️", updatedAt: Date.now() });
  },
  async deleteFamilyCategory(familyId, id) {
    await deleteDoc(doc(db, "families", familyId, "categories", id));
  },
  async getFamilyBudget(familyId) {
    const snap = await getDoc(doc(db, "families", familyId, "budgets", "current"));
    return snap.exists() ? snap.data() : null;
  },
  async setFamilyBudget(familyId, monthlyAmount) {
    await setDoc(doc(db, "families", familyId, "budgets", "current"), { monthlyAmount, updatedAt: Date.now(), updatedBy: auth.currentUser.uid });
  },

  // ---- purchases ----
  // month view: everyone's purchases if allowed, otherwise just mine
  async purchasesForMonth(familyId, month, seeAll) {
    const cs = [where("month", "==", month)];
    if (!seeAll) cs.push(where("memberId", "==", auth.currentUser.uid));
    const snap = await getDocs(query(collection(db, "families", familyId, "purchases"), ...cs, limit(400)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (b.createdAt || 0) - (a.createdAt || 0));
  },

  // create / edit / delete a purchase. oldP = null → create; newP = null → delete.
  // Everything that must stay consistent (purchase, my monthly totals, my
  // category totals, price-history rows, product catalogue) is ONE atomic batch.
  // Shared "latest price per place" docs are best-effort afterwards, because
  // any member may own that id and a stale write must never fail the purchase.
  async savePurchase(familyId, oldP, newP) {
    const uid = auth.currentUser.uid;
    const plan = window.FBCore.planPurchaseChange(oldP, newP, uid);
    const now = Date.now();
    const F = (name, id) => doc(db, "families", familyId, name, id);
    const batch = writeBatch(db);
    if (newP) batch.set(F("purchases", newP.purchaseId), newP);
    else batch.delete(F("purchases", oldP.purchaseId));
    plan.monthly.forEach((m) => batch.set(F("memberMonthly", m.id), { ...resolveIncs(m.data), updatedAt: now }, { merge: true }));
    plan.categories.forEach((m) => batch.set(F("memberCategoryMonthly", m.id), { ...resolveIncs(m.data), updatedAt: now }, { merge: true }));
    plan.priceSet.forEach((r) => batch.set(F("priceHistory", r.id), { ...r.data, createdAt: now }));
    plan.priceDelete.forEach((id) => batch.delete(F("priceHistory", id)));
    plan.products.forEach((p) => batch.set(F("products", p.id), { ...p.data, archived: false, updatedAt: now }, { merge: true }));
    await batch.commit();

    for (const l of plan.locationSet) {
      try {
        const cur = await getDoc(F("locations", l.id)).catch(() => null);
        if (cur && cur.exists() && (cur.data().date || "") > l.data.date) continue;
        await setDoc(F("locations", l.id), { ...l.data, updatedAt: now });
      } catch (e) { /* best effort */ }
    }
    for (const id of plan.locationRelease) {
      try {
        const cur = await getDoc(F("locations", id));
        if (cur.exists() && cur.data().purchaseId === plan.purchaseId) await deleteDoc(F("locations", id));
      } catch (e) { /* best effort */ }
    }
    return newP;
  },

  // ---- aggregates & price data (each call asks only for what the caller may see) ----
  async monthlyStats(familyId, months, { totals, categories }) {
    const uid = auth.currentUser.uid;
    const load = async (coll, seeAll) => {
      if (seeAll) {
        const snap = await getDocs(query(collection(db, "families", familyId, coll), where("month", "in", months)));
        return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      }
      const out = [];
      for (const m of months) {
        try {
          const s = await getDoc(doc(db, "families", familyId, coll, `${uid}_${m}`));
          if (s.exists()) out.push({ id: s.id, ...s.data() });
        } catch (e) { /* nothing recorded */ }
      }
      return out;
    };
    const [monthly, cats] = await Promise.all([load("memberMonthly", totals), load("memberCategoryMonthly", categories)]);
    return { monthly, cats };
  },

  // live monthly totals/category-totals — this is what makes the "কে কত
  // খরচ করেছে" dashboard update the instant anyone in the family (with
  // permission to be seen) logs a purchase, on every device, not just the
  // one that made the change. `totals`/`categories` gate visibility exactly
  // like monthlyStats above: seeing all members' docs, or only your own.
  subscribeMonthlyStats(familyId, months, { totals, categories }, cb) {
    const uid = auth.currentUser.uid;
    const state = { monthly: [], cats: [], other: [] };
    const emit = () => cb({ monthly: state.monthly, cats: state.cats, other: state.other });
    const watch = (coll, seeAll, key) => {
      if (seeAll) {
        return onSnapshot(query(collection(db, "families", familyId, coll), where("month", "in", months)), (snap) => {
          state[key] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          emit();
        }, () => { state[key] = []; emit(); });
      }
      const rows = {};
      const unsubs = months.map((m) => onSnapshot(doc(db, "families", familyId, coll, `${uid}_${m}`), (snap) => {
        if (snap.exists()) rows[m] = { id: snap.id, ...snap.data() }; else delete rows[m];
        state[key] = Object.values(rows);
        emit();
      }, () => {}));
      return () => unsubs.forEach((u) => u());
    };
    const stopMonthly = watch("memberMonthly", totals, "monthly");
    const stopCats = watch("memberCategoryMonthly", categories, "cats");
    const stopOther = watch("memberOtherMonthly", totals, "other");
    return () => { stopMonthly(); stopCats(); stopOther(); };
  },

  // price rows: by product and/or by month(s); mine only unless allowed to see all
  async priceRows(familyId, { productId, months, seeAll, max }) {
    const cs = [];
    if (productId) cs.push(where("productId", "==", productId));
    if (months && months.length) cs.push(where("month", "in", months));
    if (!seeAll) cs.push(where("memberId", "==", auth.currentUser.uid));
    const snap = await getDocs(query(collection(db, "families", familyId, "priceHistory"), ...cs, limit(max || 300)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },
  async locationRows(familyId, { productId, seeAll, max }) {
    const cs = [];
    if (productId) cs.push(where("productId", "==", productId));
    if (!seeAll) cs.push(where("memberId", "==", auth.currentUser.uid));
    const snap = await getDocs(query(collection(db, "families", familyId, "locations"), ...cs, limit(max || 300)));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  // repair: rebuild MY monthly aggregates from MY purchases (drift can only
  // come from an interrupted client; this makes them exact again)
  async rebuildMyStats(familyId) {
    const uid = auth.currentUser.uid;
    const snap = await getDocs(query(collection(db, "families", familyId, "purchases"), where("memberId", "==", uid), limit(3000)));
    const built = window.FBCore.buildStatsFromPurchases(snap.docs.map((d) => d.data()));
    const today = window.FBCore.dateToYmd(new Date());
    const months = new Set(Object.keys(built));
    window.FBCore.monthsBack(window.FBCore.monthOf(today), 12).forEach((m) => months.add(m));
    let written = 0;
    for (const m of months) {
      const b = built[m] || { total: 0, count: 0, days: {}, cats: {} };
      const categories = {};
      Object.keys(b.cats).forEach((k) => (categories[k] = b.cats[k]));
      const has = built[m] || (await getDoc(doc(db, "families", familyId, "memberMonthly", `${uid}_${m}`)).then((s) => s.exists()).catch(() => false));
      if (!has) continue;
      await setDoc(doc(db, "families", familyId, "memberMonthly", `${uid}_${m}`), { memberId: uid, month: m, total: b.total, count: b.count, days: b.days, updatedAt: Date.now() });
      await setDoc(doc(db, "families", familyId, "memberCategoryMonthly", `${uid}_${m}`), { memberId: uid, month: m, categories, updatedAt: Date.now() });
      written++;
    }
    return written;
  },

  // Publishes THIS account's personal expense total (everything in the
  // dashboard timeline except what came from Family Bazar, which is already
  // counted there) for the given months, to every family it belongs to —
  // so "কে কত খরচ করেছে" can show  বাজার + অন্যান্য = মোট. Members who hold the
  // "মাসিক মোট" permission can see it (rules), nobody else. byMonth: {"2026-09": 6500}
  async publishOtherExpense(byMonth) {
    const u = auth.currentUser;
    if (!u) return 0;
    const now = Date.now();
    if (!famCache.at || now - famCache.at > 10 * 60 * 1000 || famCache.uid !== u.uid) {
      const snap = await getDocs(query(collection(db, "families"), where("memberUids", "array-contains", u.uid)));
      famCache = { at: now, uid: u.uid, ids: snap.docs.map((d) => d.id) };
    }
    let wrote = 0;
    for (const fid of famCache.ids) {
      for (const m of Object.keys(byMonth)) {
        try {
          await setDoc(doc(db, "families", fid, "memberOtherMonthly", `${u.uid}_${m}`), { memberId: u.uid, month: m, total: Number(byMonth[m]) || 0, updatedAt: now });
          wrote++;
        } catch (e) { /* not (or no longer) a member here, or rules not published yet — harmless */ }
      }
    }
    return wrote;
  },

  // ============================================================
  // FAMILY PLANNING — goal-based family savings plans with Owner approval.
  // A plan is visible to the WHOLE family (see firestore.rules), not
  // restricted to any one member. Contributions / expenses / the audit log
  // are embedded arrays on the plan document, mutated with the pure
  // FPCore.* transforms so the exact same approve/reject/verify logic that
  // family-planning.test.js checks is what actually runs here — this file
  // never recomputes that logic itself, only reads-transforms-writes.
  // ============================================================

  async familyPlans(familyId) {
    const snap = await getDocs(collection(db, "families", familyId, "plans"));
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  subscribePlans(familyId, cb) {
    return onSnapshot(collection(db, "families", familyId, "plans"), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, () => cb([]));
  },

  async createPlan(familyId, p) {
    const ref = doc(collection(db, "families", familyId, "plans"));
    await setDoc(ref, Object.assign({}, p, { id: ref.id }));
    return ref.id;
  },

  async _mutatePlan(familyId, planId, mutate) {
    const ref = doc(db, "families", familyId, "plans", planId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const current = { id: snap.id, ...snap.data() };
    const next = mutate(current);
    await updateDoc(ref, next);
    return next;
  },

  approvePlan(familyId, planId, actorUid, actorName) {
    return this._mutatePlan(familyId, planId, (p) => window.FPCore.approvePlan(p, actorUid, actorName));
  },
  rejectPlan(familyId, planId, actorUid, actorName, reason) {
    return this._mutatePlan(familyId, planId, (p) => window.FPCore.rejectPlan(p, actorUid, actorName, reason));
  },
  requestPlanChanges(familyId, planId, actorUid, actorName, note) {
    return this._mutatePlan(familyId, planId, (p) => window.FPCore.requestPlanChanges(p, actorUid, actorName, note));
  },
  resubmitPlan(familyId, planId, actorUid, actorName, patch) {
    return this._mutatePlan(familyId, planId, (p) => Object.assign(
      window.FPCore.resubmitPlan(p, actorUid, actorName), patch || {}, { lastModifiedBy: actorUid, lastModifiedAt: Date.now() }
    ));
  },
  editPlan(familyId, planId, actorUid, actorName, patch) {
    return this._mutatePlan(familyId, planId, (p) => Object.assign({}, p, patch, {
      lastModifiedBy: actorUid, lastModifiedAt: Date.now(),
      auditLog: window.FPCore.appendPlanAudit(p.auditLog, window.FPCore.auditEntry(actorUid, actorName, "plan_edited", "পরিকল্পনা সম্পাদনা করেছেন")),
    }));
  },
  completePlan(familyId, planId, actorUid, actorName) {
    return this._mutatePlan(familyId, planId, (p) => window.FPCore.completePlan(p, actorUid, actorName));
  },
  setPlanStatus(familyId, planId, actorUid, actorName, status, actionLabel) {
    return this._mutatePlan(familyId, planId, (p) => Object.assign({}, p, { status },
      { auditLog: window.FPCore.appendPlanAudit(p.auditLog, window.FPCore.auditEntry(actorUid, actorName, "status_changed", actionLabel || `স্ট্যাটাস বদলেছে: ${status}`)) }));
  },
  deletePlan(familyId, planId) {
    return deleteDoc(doc(db, "families", familyId, "plans", planId));
  },

  // ============================================================
  // FAMILY SHOPPING LIST (js/family/family-shopping.js) — one member writes a
  // bazar list, another (or the same) member shops from it.
  //   families/{f}/shoppingLists/{listId}                header + denormalised `stats`
  //   families/{f}/shoppingLists/{listId}/items/{itemId} one product each
  // Products live in their own documents so Security Rules can let the SHOPPER
  // change only status/price/quantity/note/alternative, while only the list's
  // creator or an owner/admin can add, rename, cancel or delete products.
  // Every product write also refreshes the list's `stats` in the SAME batch.
  // ============================================================
  subscribeShoppingLists(familyId, cb) {
    return onSnapshot(collection(db, "families", familyId, "shoppingLists"), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, () => cb([]));
  },
  subscribeShoppingItems(familyId, listId, cb) {
    return onSnapshot(collection(db, "families", familyId, "shoppingLists", listId, "items"), (snap) => {
      cb(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, () => cb([]));
  },
  async createShoppingList(familyId, list, items) {
    const b = writeBatch(db);
    b.set(doc(db, "families", familyId, "shoppingLists", list.id), list);
    (items || []).forEach((it, i) => b.set(doc(db, "families", familyId, "shoppingLists", list.id, "items", it.id), Object.assign({}, it, { order: i })));
    await b.commit();
    return list.id;
  },
  async addShoppingItem(familyId, listId, item, stats) {
    const b = writeBatch(db);
    b.set(doc(db, "families", familyId, "shoppingLists", listId, "items", item.id), item);
    b.update(doc(db, "families", familyId, "shoppingLists", listId), { stats, updatedAt: new Date().toISOString() });
    await b.commit();
  },
  async updateShoppingItem(familyId, listId, itemId, patch, stats) {
    const now = new Date().toISOString();
    const b = writeBatch(db);
    b.update(doc(db, "families", familyId, "shoppingLists", listId, "items", itemId), Object.assign({}, patch, { updatedBy: auth.currentUser ? auth.currentUser.uid : null, updatedAt: now }));
    b.update(doc(db, "families", familyId, "shoppingLists", listId), { stats, updatedAt: now });
    await b.commit();
  },
  updateShoppingList(familyId, listId, patch) {
    return updateDoc(doc(db, "families", familyId, "shoppingLists", listId), Object.assign({}, patch, { updatedAt: new Date().toISOString() }));
  },
  async deleteShoppingList(familyId, listId, itemIds) {
    const b = writeBatch(db);
    (itemIds || []).forEach((id) => b.delete(doc(db, "families", familyId, "shoppingLists", listId, "items", id)));
    b.delete(doc(db, "families", familyId, "shoppingLists", listId));
    await b.commit();
  },

  addContribution(familyId, planId, draft, actorUid, actorName) {
    return this._mutatePlan(familyId, planId, (p) => {
      const c = window.FPCore.contribution(Object.assign({}, draft, { memberUid: actorUid, memberName: actorName }));
      // B7: অডিট লগে মাধ্যম আর নোটও থাকে — শুধু টাকার অঙ্ক নয়
      const method = window.FPCore.paymentMethodLabel(c.paymentMethod);
      const details = `${actorName} ৳${c.claimedAmount} অবদান যোগ করেছেন${method ? ` · ${method}` : ""}${c.note ? ` · নোট: ${c.note}` : ""}`;
      return {
        contributions: [...(p.contributions || []), c],
        auditLog: window.FPCore.appendPlanAudit(p.auditLog, window.FPCore.auditEntry(actorUid, actorName, "contribution_added", details)),
      };
    });
  },
  // status: "approved" | "rejected" | "partial"; receivedAmount only matters for approved/partial
  async verifyContribution(familyId, planId, contributionId, status, receivedAmount, actorUid, actorName, rejectionReason) {
    const next = await this._mutatePlan(familyId, planId, (p) => {
      const contributions = (p.contributions || []).map((c) => (c.id !== contributionId ? c : Object.assign({}, c, {
        status, receivedAmount: status === "rejected" ? null : window.FPCore.round2(receivedAmount != null ? receivedAmount : c.claimedAmount),
        verifiedBy: actorUid, verifiedByName: actorName, verifiedAt: Date.now(), rejectionReason: status === "rejected" ? (rejectionReason || "") : "",
      })));
      const c = contributions.find((x) => x.id === contributionId);
      // B7: অডিট লগে মাধ্যম আর নোটও থাকে
      const method = window.FPCore.paymentMethodLabel(c.paymentMethod);
      const extra = `${method ? ` · ${method}` : ""}${c.note ? ` · নোট: ${c.note}` : ""}`;
      const label = status === "rejected" ? `${c.memberName}-এর ৳${c.claimedAmount} অবদান প্রত্যাখ্যান করেছেন${extra}`
        : status === "partial" ? `${c.memberName}-এর ৳${c.claimedAmount} দাবির মধ্যে ৳${c.receivedAmount} গ্রহণ করেছেন${extra}`
        : `${c.memberName}-এর ৳${c.claimedAmount} অবদান পেয়েছেন বলে নিশ্চিত করেছেন${extra}`;
      const withLog = Object.assign({}, p, { contributions, auditLog: window.FPCore.appendPlanAudit(p.auditLog, window.FPCore.auditEntry(actorUid, actorName, "contribution_verified", label)) });
      return window.FPCore.refreshAchievedStatus(withLog);
    });
    // N1: অনুমোদন (বা আংশিক অনুমোদন) পেলে অবদানকারীকে জানানো হয় যে তার
    // টাকা জমা হয়েছে — নোটিফিকেশন লেখা ব্যর্থ হলেও যাচাই ব্যর্থ হয় না।
    // (ফিড UI পরে আসবে; এখানে শুধু families/{f}/notifications-এ রেকর্ড লেখা হয়।)
    if (next && (status === "approved" || status === "partial")) {
      const c = (next.contributions || []).find((x) => x.id === contributionId);
      if (c && c.memberUid) {
        try {
          const n = window.FPCore.contributionApprovedNotification(next, c, actorName);
          if (n) await this.notifyMember(familyId, n);
        } catch (e) { /* notification must never break verification */ }
      }
    }
    return next;
  },
  // N1 — পরিবারের সদস্যের জন্য নোটিফিকেশন রেকর্ড লেখা
  async notifyMember(familyId, n) {
    const ref = doc(collection(db, "families", familyId, "notifications"));
    await setDoc(ref, Object.assign({}, n, { id: ref.id, createdAt: Date.now(), read: false }));
    return ref.id;
  },

  // autoApprove: caller (family-bazar.js) already knows the actor's role —
  // true for owner/admin, or when the plan doesn't require expense approval
  addExpense(familyId, planId, draft, actorUid, actorName, autoApprove) {
    return this._mutatePlan(familyId, planId, (p) => {
      const e = window.FPCore.expense(Object.assign({}, draft, {
        addedBy: actorUid, addedByName: actorName,
        status: (autoApprove || !p.expenseApprovalRequired) ? "approved" : "pending",
      }));
      return {
        expenses: [...(p.expenses || []), e],
        auditLog: window.FPCore.appendPlanAudit(p.auditLog, window.FPCore.auditEntry(actorUid, actorName, "expense_added", `${actorName} "${e.title}"-এ ৳${e.amount} খরচ যোগ করেছেন${e.status === "pending" ? " (অনুমোদন অপেক্ষায়)" : ""}${e.note ? ` · নোট: ${e.note}` : ""}`)),
      };
    });
  },
};

// { $inc: n } markers from FBCore.planPurchaseChange → Firestore increment()
function resolveIncs(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    if (Object.keys(v).length === 1 && typeof v.$inc === "number") return increment(v.$inc);
    const out = {};
    Object.keys(v).forEach((k) => (out[k] = resolveIncs(v[k])));
    return out;
  }
  return v;
}

// finish a redirect-based Google sign-in, if one is in progress
getRedirectResult(auth).catch(() => {});

window.dispatchEvent(new Event("fb-ready"));
