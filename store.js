// Firebase 讀寫。所有會改到餘額的動作都用 transaction，要嘛全部成功，要嘛全部不改
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getFirestore, collection, doc, query, where, orderBy, onSnapshot, runTransaction, setDoc, getDocs, limit } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import { applyEntry, reverseEntry, rollCard, changeSettings, dateStr } from './logic.js';

export const configured = !firebaseConfig.apiKey.includes('貼上');
let auth;
let db;
if (configured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
}

const col = (name) => collection(db, 'books', 'main', name);
const ref = (name, id) => doc(db, 'books', 'main', name, id);
const withId = (snap) => ({ ...snap.data(), id: snap.id });
const withoutId = ({ id, ...rest }) => rest;

export const watchUser = (cb) => onAuthStateChanged(auth, cb);
export const login = () => signInWithPopup(auth, new GoogleAuthProvider());
export const logout = () => signOut(auth);

export const watchAccounts = (cb, onError) => onSnapshot(col('accounts'), (s) => cb(s.docs.map(withId)), onError);
export const watchSettings = (cb, onError) => onSnapshot(ref('meta', 'settings'), (s) => cb(s.data() || {}), onError);
export const watchMonth = (month, cb, onError) => onSnapshot(
  query(col('entries'), where('date', '>=', `${month}-01`), where('date', '<=', `${month}-31`), orderBy('date', 'desc')),
  (s) => cb(s.docs.map(withId)), onError);

export const saveSettings = (data) => setDoc(ref('meta', 'settings'), data, { merge: true });

async function readAccounts(tx, ids) {
  const result = {};
  for (const id of [...new Set(ids.filter(Boolean))]) {
    const snap = await tx.get(ref('accounts', id));
    if (snap.exists()) result[id] = withId(snap);
  }
  return result;
}
const writeAccounts = (tx, changed) => {
  for (const [id, data] of Object.entries(changed)) tx.set(ref('accounts', id), withoutId(data));
};

export function addEntry(input) {
  const entryRef = doc(col('entries'));
  return runTransaction(db, async (tx) => {
    const accounts = await readAccounts(tx, [input.fromId, input.toId]);
    const user = auth.currentUser;
    const result = applyEntry({
      ...input, id: entryRef.id, createdMs: Date.now(),
      createdBy: user.email, createdByName: user.displayName || user.email,
    }, accounts, dateStr());
    tx.set(entryRef, withoutId(result.entry));
    writeAccounts(tx, result.accounts);
  });
}

export function deleteEntry(id) {
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(ref('entries', id));
    if (!snap.exists()) throw new Error('這筆紀錄已經被刪除了');
    const entry = withId(snap);
    const accounts = await readAccounts(tx, [entry.fromId, entry.toId]);
    const changed = reverseEntry(entry, accounts, dateStr());
    tx.delete(ref('entries', id));
    writeAccounts(tx, changed);
  });
}

export const addAccount = (data) => setDoc(doc(col('accounts')), rollCard(data, dateStr()));

// 修改帳戶：fields 只放名稱、持有人、額度、結帳日等設定
export function updateAccount(id, fields) {
  return runTransaction(db, async (tx) => {
    const current = (await readAccounts(tx, [id]))[id];
    if (!current) throw new Error('找不到帳戶');
    const rolled = rollCard(current, dateStr());
    const next = changeSettings(rolled, fields, dateStr());
    if (next.archived) {
      const left = next.kind === 'card' ? next.billed + next.unbilled : next.balance;
      if (left !== 0) throw new Error('餘額或未繳金額歸零後才能封存');
    }
    writeAccounts(tx, { [id]: next });
  });
}

// 開啟 app 時，把過了結帳日的卡片出帳
export function rollCards(accounts) {
  const today = dateStr();
  return Promise.all(accounts
    .filter((a) => !a.archived && rollCard(a, today) !== a)
    .map((a) => runTransaction(db, async (tx) => {
      const current = (await readAccounts(tx, [a.id]))[a.id];
      if (current && rollCard(current, today) !== current) writeAccounts(tx, { [a.id]: rollCard(current, today) });
    })));
}
