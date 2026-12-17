// 金額邏輯：不依賴 Firebase，所有金額都是新台幣整數
export const MAX = 99999999;

const pad = (n) => String(n).padStart(2, '0');
export const dateStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// 回傳「今天以前」最近一次結帳日。結帳日當天的消費算本期，隔天才出帳。
// 小月沒有 29–31 日時，用該月最後一天。
export function lastCloseBefore(closeDay, today) {
  let [y, m] = today.split('-').map(Number);
  const closeOf = () => `${y}-${pad(m)}-${pad(Math.min(closeDay, new Date(y, m, 0).getDate()))}`;
  let result = closeOf();
  if (result >= today) {
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
    result = closeOf();
  }
  return result;
}

// 過了結帳日：下期累積併入本期應繳（上期沒繳的會一起累加）
export function rollCard(card, today) {
  if (card.kind !== 'card') return card;
  const close = lastCloseBefore(card.closeDay, today);
  if (close <= (card.lastClose || '')) return card;
  return { ...card, billed: card.billed + card.unbilled, unbilled: 0, lastClose: close };
}

// 套用帳戶設定。有下期累積時不能改結帳日，否則分不清每筆刷卡屬於哪一期
export function changeSettings(account, fields, today) {
  const next = { ...account, ...fields };
  if (account.kind === 'card' && next.closeDay !== account.closeDay) {
    if (account.unbilled !== 0) throw new Error('下期累積為 0 時才能修改結帳日');
    const close = lastCloseBefore(next.closeDay, today);
    if (close > account.lastClose) next.lastClose = close;
  }
  return next;
}

export function totals(accounts, today) {
  let assets = 0;
  let reserved = 0;
  let debt = 0;
  for (const raw of accounts) {
    if (raw.archived) continue;
    const a = rollCard(raw, today);
    if (a.kind === 'card') debt += a.billed + a.unbilled;
    else if (a.reserved) reserved += a.balance;
    else assets += a.balance;
  }
  return { assets, reserved, debt, net: assets - debt };
}

function fail(message) { throw new Error(message); }
const isAmount = (n) => Number.isInteger(n) && n > 0 && n <= MAX;

function take(accounts, id, today) {
  const a = accounts[id];
  if (!a) fail('找不到帳戶，請重新整理');
  if (a.archived) fail(`「${a.name}」已封存，無法異動`);
  return rollCard({ ...a }, today);
}
const takeMoney = (accounts, id, today) => {
  const a = take(accounts, id, today);
  if (a.kind === 'card') fail('這裡不能選信用卡');
  return a;
};
function spend(a, amount) {
  if (a.balance < amount) fail(`「${a.name}」餘額不足`);
  a.balance -= amount;
}

// 新增一筆紀錄。回傳 { entry, accounts: 有變動的帳戶 }
export function applyEntry(input, accounts, today) {
  const e = { ...input };
  if (e.date > today) fail('日期不能晚於今天');

  if (e.type === 'adjust') {
    const a = takeMoney(accounts, e.toId, today);
    if (!Number.isInteger(e.newBalance) || e.newBalance < 0 || e.newBalance > MAX) fail('請輸入正確的餘額');
    const delta = e.newBalance - a.balance;
    if (delta === 0) fail('餘額沒有改變');
    a.balance = e.newBalance;
    delete e.newBalance;
    return { entry: { ...e, delta, amount: Math.abs(delta) }, accounts: { [e.toId]: a } };
  }

  if (!isAmount(e.amount)) fail('請輸入金額');

  if (e.type === 'expense') {
    const a = take(accounts, e.fromId, today);
    if (a.kind === 'card') {
      if (a.billed + a.unbilled + e.amount > a.limit) fail('超過信用卡額度');
      if (e.date > a.lastClose) a.unbilled += e.amount;
      else a.billed += e.amount;
    } else spend(a, e.amount);
    return { entry: e, accounts: { [e.fromId]: a } };
  }

  if (e.type === 'income') {
    const a = takeMoney(accounts, e.toId, today);
    a.balance += e.amount;
    return { entry: e, accounts: { [e.toId]: a } };
  }

  if (e.type === 'transfer') {
    if (e.fromId === e.toId) fail('轉出和轉入不能相同');
    const from = takeMoney(accounts, e.fromId, today);
    const to = takeMoney(accounts, e.toId, today);
    spend(from, e.amount);
    to.balance += e.amount;
    return { entry: e, accounts: { [e.fromId]: from, [e.toId]: to } };
  }

  if (e.type === 'pay') {
    const bank = takeMoney(accounts, e.fromId, today);
    const card = take(accounts, e.toId, today);
    if (card.kind !== 'card') fail('請選擇信用卡');
    if (card.billed <= 0) fail('本期沒有待繳金額');
    if (card.billed !== e.cleared) fail('本期金額剛剛更新了，請重新確認');
    spend(bank, e.amount);
    e.prevPaidThrough = card.paidThrough || '';
    e.prevPaidAt = card.paidAt || 0;
    e.prevPayId = card.lastPayId || '';
    Object.assign(card, { billed: 0, paidThrough: card.lastClose, paidAt: e.createdMs, lastPayId: e.id });
    return { entry: e, accounts: { [e.fromId]: bank, [e.toId]: card } };
  }
  return fail('不支援的紀錄類型');
}

// 刪除一筆紀錄時，把金額還原
export function reverseEntry(e, accounts, today) {
  if (e.type === 'adjust') {
    const a = takeMoney(accounts, e.toId, today);
    a.balance -= e.delta;
    if (a.balance < 0) fail('刪除後餘額會變負數');
    return { [e.toId]: a };
  }
  if (e.type === 'expense') {
    const a = take(accounts, e.fromId, today);
    if (a.kind === 'card') {
      if (e.date <= (a.paidThrough || '') && e.createdMs <= (a.paidAt || 0)) fail('這筆刷卡已經繳清，請先復原繳款');
      const key = e.date > a.lastClose ? 'unbilled' : 'billed';
      if (a[key] < e.amount) fail('卡片金額對不上，無法刪除');
      a[key] -= e.amount;
    } else a.balance += e.amount;
    return { [e.fromId]: a };
  }
  if (e.type === 'income') {
    const a = takeMoney(accounts, e.toId, today);
    if (a.balance < e.amount) fail('刪除後餘額會變負數');
    a.balance -= e.amount;
    return { [e.toId]: a };
  }
  if (e.type === 'transfer') {
    const from = takeMoney(accounts, e.fromId, today);
    const to = takeMoney(accounts, e.toId, today);
    if (to.balance < e.amount) fail('刪除後轉入帳戶會變負數');
    to.balance -= e.amount;
    from.balance += e.amount;
    return { [e.fromId]: from, [e.toId]: to };
  }
  if (e.type === 'pay') {
    const bank = takeMoney(accounts, e.fromId, today);
    const card = take(accounts, e.toId, today);
    if (card.lastPayId !== e.id) fail('請先復原這張卡較新的繳款');
    bank.balance += e.amount;
    Object.assign(card, { billed: card.billed + e.cleared, paidThrough: e.prevPaidThrough, paidAt: e.prevPaidAt, lastPayId: e.prevPayId });
    return { [e.fromId]: bank, [e.toId]: card };
  }
  return fail('不支援的紀錄類型');
}

export function monthSummary(entries) {
  const byCategory = {};
  const byAccount = {};
  let spent = 0;
  for (const e of entries) {
    if (e.type !== 'expense') continue;
    spent += e.amount;
    byCategory[e.category] = (byCategory[e.category] || 0) + e.amount;
    byAccount[e.fromId] = (byAccount[e.fromId] || 0) + e.amount;
  }
  return { spent, byCategory, byAccount };
}

// CSV 欄位跳脫，並避免試算表把文字當公式執行
export function csvCell(value) {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
