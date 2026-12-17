import * as store from './store.js';
import { totals, rollCard, monthSummary, csvCell, dateStr, MAX } from './logic.js';

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;

const ICONS = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  chart: '<path d="M12 3a9 9 0 1 0 9 9h-9z"/><path d="M16 3.900A9 9 0 0 1 20.100 8H16z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/>',
  bank: '<path d="M3 9l9-6 9 6zM5 11v7M10 11v7M14 11v7M19 11v7M3 21h18"/>',
  cash: '<rect x="3" y="6" width="18" height="12" rx="3"/><circle cx="12" cy="12" r="3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
};
const icon = (name, size = 22) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const face = (color) => `<svg width="42" height="42" viewBox="0 0 48 48" aria-hidden="true"><path d="M24 6C38 6 45 18 45 29c0 10-9 14-21 14S3 39 3 29C3 18 10 6 24 6z" fill="${color}"/><circle cx="17" cy="26" r="2.600" fill="#4A3540"/><circle cx="31" cy="26" r="2.600" fill="#4A3540"/><path d="M20 31q4 4 8 0" fill="none" stroke="#4A3540" stroke-width="2.200" stroke-linecap="round"/></svg>`;

const CATEGORIES = { expense: ['餐飲', '日用', '交通', '娛樂', '居家', '其他'], income: ['薪水', '獎金', '其他'] };
const COLORS = ['#E98A72', '#8E78C4', '#4F8FC4', '#D9A227', '#5E9E6B', '#C45F86', '#6B8F8F', '#A9745B'];
const KIND = { bank: '銀行', cash: '現金', card: '信用卡' };

const emptyDraft = () => ({ type: 'expense', amount: '', category: '餐飲', note: '', date: dateStr(), fromId: '', toId: '', filter: 'all' });
const state = {
  user: null, tab: 'home', month: dateStr().slice(0, 7), accounts: [], entries: [], settings: {},
  ready: { accounts: false, entries: false }, draft: emptyDraft(), filter: 'all', statMode: 'category', busy: false, error: '',
};
let sheet = null; // 目前開啟的彈出視窗
let stops = [];
let stopMonth = null;

const names = () => ({ pink: state.settings.pinkName || '小桃', blue: state.settings.blueName || '小藍', shared: '共用' });
const today = () => dateStr();
const live = () => state.accounts.filter((a) => !a.archived).map((a) => rollCard(a, today()))
  .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
const byId = (id) => state.accounts.find((a) => a.id === id);
const accountName = (id) => byId(id)?.name || '已移除的帳戶';
const tile = (a) => `<span class="tile ${esc(a?.owner || '')}">${icon(a?.kind || 'cash', 20)}</span>`;
const pill = (action, value, current, label) => `<button type="button" class="pill" data-act="${action}" data-v="${esc(value)}" aria-pressed="${value === current}">${esc(label)}</button>`;
const pills = (action, current, options) => `<div class="grid" style="--n:${options.length}">${options.map(([v, l]) => pill(action, v, current, l)).join('')}</div>`;
const field = (label, name, value = '', attrs = 'inputmode="numeric"') => `<label class="field"><span>${label}</span><input id="f-${name}" name="${name}" value="${esc(value)}" autocomplete="off" ${attrs}></label>`;
const ownerFilter = (action, current) => pills(action, current, [['all', '全部'], ['pink', names().pink], ['blue', names().blue]]);
const matches = (a, filter) => filter === 'all' || a.owner === filter || a.owner === 'shared';

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 3500);
}
function friendly(error) {
  if (error?.code === 'permission-denied') return '沒有權限：請檢查 Firestore 規則裡的 Email';
  if (error?.code === 'unavailable') return '目前連不上網路，這次沒有儲存';
  if (error?.code === 'auth/unauthorized-domain') return '請到 Firebase 的授權網域加入這個網址';
  if (error?.code === 'auth/popup-blocked') return '登入視窗被擋住了，請允許彈出視窗';
  return error?.message || '發生錯誤，請再試一次';
}
// 儲存中不接受第二次點擊，避免重複記帳或重複繳款
async function run(task, success) {
  if (state.busy) return false;
  state.busy = true;
  document.body.style.cursor = 'wait';
  try {
    await task();
    if (success) toast(success);
    return true;
  } catch (error) {
    toast(friendly(error));
    return false;
  } finally {
    state.busy = false;
    document.body.style.cursor = '';
  }
}

/* ---------- 各頁面 ---------- */
const monthPicker = () => `<input type="month" id="month" aria-label="選擇月份" value="${state.month}" max="${today().slice(0, 7)}" style="border:0;border-radius:14px;padding:8px;background:#fff">`;

function entryRow(e) {
  const n = names();
  const main = e.type === 'income' ? byId(e.toId) : byId(e.fromId || e.toId);
  const title = { pay: `繳卡費：${accountName(e.toId)}`, transfer: '轉帳', adjust: '餘額校正' }[e.type] || e.note || e.category;
  const route = e.type === 'transfer' ? `${accountName(e.fromId)} → ${accountName(e.toId)}`
    : accountName(e.type === 'expense' || e.type === 'pay' ? e.fromId : e.toId);
  const sign = e.type === 'expense' || e.type === 'pay' ? '-' : e.type === 'income' ? '+' : e.type === 'adjust' ? (e.delta > 0 ? '+' : '-') : '';
  return `<button class="row" data-act="entry" data-v="${esc(e.id)}">${tile(main)}<span class="grow"><span>${esc(title)}</span><span class="sub">${esc(route)} · ${esc(e.createdByName)}記錄</span></span><span class="num">${sign}${money(e.amount)}</span></button>`;
}

function homeView() {
  const t = totals(state.accounts, today());
  const s = monthSummary(state.entries);
  const budget = state.settings.budget || 0;
  const n = names();
  const days = {};
  [...state.entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdMs - a.createdMs)
    .forEach((e) => (days[e.date] ||= []).push(e));
  return `<div class="top"><span style="display:flex">${face('#FFC2D4')}${face('#B9DCF7')}</span><div style="flex:1"><h1>我們的小金庫</h1><span class="sub">${esc(n.pink)} ＆ ${esc(n.blue)}</span></div></div>
  ${monthPicker()}
  <section class="hero"><span class="sub">目前扣掉卡債後，我們實際有</span><strong>${money(t.net)}</strong><div class="grid"><div class="mini">銀行＋現金<b>${money(t.assets)}</b></div><div class="mini">信用卡未繳<b>${money(t.debt)}</b></div></div>${t.reserved ? `<span class="sub">另有預留款 ${money(t.reserved)}，不計入上面的金額</span>` : ''}</section>
  <section class="box yellow"><div class="top"><span>支出 ${money(s.spent)}</span><span>${budget ? (budget >= s.spent ? `預算剩 ${money(budget - s.spent)}` : `超支 ${money(s.spent - budget)}`) : '尚未設定預算'}</span></div>${budget ? `<div class="bar"><i style="width:${Math.min(100, s.spent / budget * 100)}%"></i></div>` : ''}</section>
  ${live().length ? '' : '<button class="primary" data-act="tab" data-v="accounts">先新增第一個帳戶</button>'}
  ${Object.entries(days).map(([d, list]) => `<h2>${d}</h2>${list.map(entryRow).join('')}`).join('') || '<p class="center sub">這個月還沒有紀錄</p>'}`;
}

function accountsView() {
  const t = totals(state.accounts, today());
  const s = monthSummary(state.entries);
  const n = names();
  const list = live().filter((a) => matches(a, state.filter));
  const monthText = (a) => `${state.month.slice(5)}月消費 ${money(s.byAccount[a.id] || 0)}`;
  const money_ = list.filter((a) => a.kind !== 'card').map((a) => `<button class="row" data-act="edit" data-v="${esc(a.id)}">${tile(a)}<span class="grow"><span>${esc(a.name)}</span><span class="sub">${esc(n[a.owner])} · ${monthText(a)}${a.reserved ? ' · 預留款，不計入資產' : ''}</span></span><span class="num">${money(a.balance)}</span></button>`).join('');
  const cards = list.filter((a) => a.kind === 'card').map((a) => `<section class="box">
    <button class="row" style="padding:0" data-act="edit" data-v="${esc(a.id)}">${tile(a)}<span class="grow"><span>${esc(a.name)}</span><span class="sub">${esc(n[a.owner])} · 每月 ${a.closeDay} 日結帳 · ${a.dueDay} 日繳款</span></span><span class="sub">編輯 ›</span></button>
    <div class="grid bills"><div>本期應繳<b>${money(a.billed)}</b></div><div>下期累積<b>${money(a.unbilled)}</b></div></div>
    <span class="sub">${monthText(a)} · 可用額度 ${money(a.limit - a.billed - a.unbilled)}</span>
    <div class="grid" style="--n:${a.lastPayId ? 2 : 1}"><button class="primary" data-act="pay" data-v="${esc(a.id)}" ${a.billed > 0 ? '' : 'disabled'}>${a.billed > 0 ? '我繳清本期了' : '本期無待繳'}</button>${a.lastPayId ? `<button data-act="entry" data-v="${esc(a.lastPayId)}">復原上次繳款</button>` : ''}</div></section>`).join('');
  return `<div class="top"><h1>我們的帳戶</h1><button class="primary" data-act="new">＋ 新增</button></div>
  <button data-act="goTransfer">⇄ 帳戶之間轉帳</button>
  <span>淨額 ${money(t.net)}　＝ 存款 ${money(t.assets)} − 卡債 ${money(t.debt)}</span>
  ${t.reserved ? `<span class="sub">預留款 ${money(t.reserved)} 不計入淨額</span>` : ''}
  ${monthPicker()}${ownerFilter('filter', state.filter)}
  <h2>銀行與現金（點一下可編輯、校正餘額）</h2>${money_ || '<p class="sub">還沒有帳戶</p>'}
  <h2>信用卡</h2>${cards || '<p class="sub">還沒有信用卡</p>'}`;
}

function addView() {
  const d = state.draft;
  const usable = live().filter((a) => d.type === 'expense' || a.kind !== 'card');
  const shown = usable.filter((a) => matches(a, d.filter));
  if (!shown.some((a) => a.id === d.fromId)) d.fromId = '';
  if (!usable.some((a) => a.id === d.toId)) d.toId = '';
  const picks = (action, list, current) => `<div class="grid picks">${list.map((a) => `<button type="button" class="pill pick" data-act="${action}" data-v="${esc(a.id)}" aria-pressed="${a.id === current}">${tile(a)}<span>${esc(a.name)}</span></button>`).join('') || '<span class="sub">沒有可選的帳戶</span>'}</div>`;
  const cats = CATEGORIES[d.type];
  const source = byId(d.fromId);
  return `${pills('type', d.type, [['expense', '支出'], ['income', '收入'], ['transfer', '轉帳']])}
  <div class="amount" aria-live="polite">${money(Number(d.amount || 0))}</div>
  ${cats ? `<div class="grid" style="--n:3">${cats.map((c) => pill('category', c, d.category, c)).join('')}</div>` : ''}
  ${field('日期', 'date', d.date, `type="date" max="${today()}"`)}
  ${field('備註', 'note', d.note, 'maxlength="40" placeholder="寫點什麼呢？"')}
  ${d.type === 'transfer' ? '<p class="sub">帳戶之間移動金錢，不算支出。例如：銀行提款到現金、A 銀行轉到 B 銀行。</p>' : ''}
  <h2>${{ expense: '付款方式', income: '存入哪裡', transfer: '從哪裡轉出' }[d.type]}</h2>
  ${ownerFilter('draftFilter', d.filter)}${picks('from', shown, d.fromId)}
  ${d.type === 'transfer' ? `<h2>轉到哪裡</h2>${picks('to', usable, d.toId)}` : ''}
  ${source ? `<p class="sub">${esc(source.name)}：${source.kind === 'card' ? `目前未繳 ${money(source.billed + source.unbilled)}` : `目前餘額 ${money(source.balance)}`}</p>` : ''}
  <div class="grid keys" style="--n:3">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', 'del'].map((k) => `<button type="button" data-act="key" data-v="${k}">${k === 'del' ? '刪除' : k}</button>`).join('')}</div>
  <button class="primary" data-act="save">記下來</button>`;
}

function statsView() {
  const s = monthSummary(state.entries);
  const byAccount = state.statMode === 'account';
  const rows = Object.entries(byAccount ? s.byAccount : s.byCategory).sort((a, b) => b[1] - a[1]);
  let from = 0;
  const slices = rows.map(([, v], i) => { const to = from + v / s.spent * 100; const part = `${COLORS[i % COLORS.length]} ${from}% ${to}%`; from = to; return part; });
  return `<h1 class="center">花到哪裡了？</h1>${monthPicker()}
  ${pills('statMode', state.statMode, [['category', '依分類'], ['account', '依付款方式']])}
  <div class="donut" style="background:${s.spent ? `conic-gradient(${slices.join(',')})` : '#eee'}"><div><span class="sub">總支出</span><span style="font-size:22px">${money(s.spent)}</span></div></div>
  ${rows.map(([key, v], i) => `<div class="box"><div class="top"><span style="width:12px;height:12px;border-radius:6px;background:${COLORS[i % COLORS.length]}"></span>${byAccount ? tile(byId(key)) : ''}<span style="flex:1">${esc(byAccount ? accountName(key) : key)} <span class="sub">${Math.round(v / s.spent * 100)}%</span></span><span>${money(v)}</span></div></div>`).join('') || '<p class="center sub">這個月還沒有支出</p>'}`;
}

function settingsView() {
  const n = names();
  return `<h1 class="center">設定</h1>
  <form id="settings" class="box" style="background:transparent;padding:0">
    ${field('粉色暱稱', 'pinkName', n.pink, 'maxlength="8"')}
    ${field('藍色暱稱', 'blueName', n.blue, 'maxlength="8"')}
    ${field('每月預算', 'budget', state.settings.budget || '')}
    <button class="primary">儲存設定</button>
  </form>
  <button data-act="export">匯出 ${state.month} 紀錄（CSV）</button>
  <p class="sub center">目前登入：${esc(state.user.email)}</p>
  <button class="ghost danger" data-act="logout">登出</button>`;
}

const VIEWS = { home: homeView, accounts: accountsView, add: addView, stats: statsView, settings: settingsView };

function render() {
  if (!state.user) return;
  if (state.error) {
    $('#view').innerHTML = `<section class="box center"><p>${esc(state.error)}</p><p class="sub">${esc(state.user.email)}</p><button class="primary" data-act="logout">換個帳號</button></section>`;
    $('#nav').hidden = true;
    return;
  }
  if (!state.ready.accounts || !state.ready.entries) { $('#view').innerHTML = '<p class="center">載入中…</p>'; return; }
  // 資料同步重畫時，保留正在輸入的欄位
  const active = document.activeElement;
  const keep = active && $('#view').contains(active) && active.id ? { id: active.id, value: active.value } : null;
  const typed = [...document.querySelectorAll('#settings input')].map((i) => [i.id, i.value, i.dataset.dirty]);
  $('#view').innerHTML = VIEWS[state.tab]();
  if (state.tab === 'settings') for (const [id, value, dirty] of typed) if (dirty) { const el = document.getElementById(id); el.value = value; el.dataset.dirty = '1'; }
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.value = keep.value; el.focus(); } }
  $('#nav').hidden = false;
  $('#nav').innerHTML = [['home', 'home', '首頁'], ['stats', 'chart', '統計'], ['add', 'plus', '記一筆'], ['accounts', 'card', '帳戶'], ['settings', 'gear', '設定']]
    .map(([tab, ic, label]) => `<button data-act="tab" data-v="${tab}" class="${tab === 'add' ? 'plus' : ''}" aria-label="${label}" ${state.tab === tab ? 'aria-current="page"' : ''}>${icon(ic, tab === 'add' ? 30 : 22)}${tab === 'add' ? '' : `<span>${label}</span>`}</button>`).join('');
}

/* ---------- 彈出視窗 ---------- */
function renderSheet() {
  const el = $('#sheet');
  el.hidden = !sheet;
  if (!sheet) { el.innerHTML = ''; return; }
  const close = '<button type="button" class="ghost" data-act="close">取消</button>';
  let body = '';
  if (sheet.type === 'pay') {
    const card = rollCard(byId(sheet.id), today());
    const banks = live().filter((a) => a.kind !== 'card');
    body = `<h1 class="center">繳清 ${esc(card.name)} 本期</h1>
    <p class="center sub">記帳的本期金額 ${money(sheet.cleared)}<br>下期累積會保留。請先完成實際繳款，這裡只做紀錄。</p>
    ${field('實際扣款金額', 'paid', sheet.amount)}
    <p class="sub">如果和銀行帳單不同，可以改成實際金額。差額視為帳單調整，本期仍會清為 0；這裡不支援只繳一部分。</p>
    <span>用哪個帳戶的錢繳？（銀行或現金）</span>
    ${banks.map((b) => `<button type="button" class="row pill" data-act="bank" data-v="${esc(b.id)}" aria-pressed="${sheet.bank === b.id}">${tile(b)}<span class="grow">${esc(b.name)}<span class="sub">${esc(names()[b.owner])}${b.reserved ? '・預留款' : ''}</span></span><span>${money(b.balance)}</span></button>`).join('') || '<p>請先新增銀行或現金帳戶</p>'}
    <button type="button" class="primary" data-act="confirmPay" ${sheet.bank ? '' : 'disabled'}>確認已繳清本期</button>${close}`;
  }
  if (sheet.type === 'entry') {
    body = `<h1 class="center">${sheet.isPay ? '復原這次繳款？' : '刪除這筆紀錄？'}</h1><p class="center">${esc(sheet.text)}</p><p class="center sub">帳戶金額會一起還原。要修改內容，請刪除後重新記一筆。</p><button type="button" class="primary" data-act="remove">${sheet.isPay ? '確認復原' : '確認刪除'}</button>${close}`;
  }
  if (sheet.type === 'account') {
    const f = sheet.form;
    const isNew = !sheet.id;
    body = `<h1 class="center">${isNew ? '新增帳戶' : f.kind === 'card' ? '編輯帳戶' : '編輯帳戶・校正餘額'}</h1>
    ${isNew ? pills('kind', f.kind, Object.entries(KIND)) : ''}
    <span class="sub">這是誰的？</span>${pills('owner', f.owner, [['pink', `${names().pink}（粉）`], ['blue', `${names().blue}（藍）`], ['shared', '共用']])}
    <form id="account" style="display:flex;flex-direction:column;gap:10px">
    ${field('名稱', 'name', f.name, 'maxlength="16" required placeholder="例如：台幣帳戶"')}
    ${f.kind === 'card' ? `${field('信用額度', 'limit', f.limit)}${field('結帳日（1–31）', 'closeDay', f.closeDay)}${field('繳款日（1–31）', 'dueDay', f.dueDay)}${isNew ? field('本期應繳', 'billed', f.billed) + field('下期累積', 'unbilled', f.unbilled) + '<span class="sub">本期應繳：已出帳還沒繳的金額。下期累積：還沒出帳的金額。</span>' : ''}`
      : field(isNew ? '目前餘額' : '實際餘額', 'balance', f.balance) + `<label class="field"><span>預留款，不計入我們的資產</span><input type="checkbox" name="reserved" id="f-reserved" ${f.reserved ? 'checked' : ''} style="flex:none;width:26px;height:26px"></label><span class="sub">例如下個月就要繳出去的錢。餘額照常顯示，但不會算進「實際有多少」。</span>` + (isNew ? '' : '<span class="sub">和銀行 app 或錢包對不上時，改成實際金額。會留下一筆「餘額校正」紀錄，不算支出。</span>')}
    <button class="primary">${isNew ? '新增' : '儲存'}</button></form>
    ${isNew ? '' : '<button type="button" class="ghost danger" data-act="archive">封存帳戶（金額需為 0）</button>'}${close}`;
  }
  const focused = el.contains(document.activeElement) ? document.activeElement.id : '';
  el.innerHTML = `<div role="dialog" aria-modal="true">${body}</div>`;
  if (focused) document.getElementById(focused)?.focus();
}
const openSheet = (next) => { sheet = next; renderSheet(); };

const number = (value) => {
  const text = String(value ?? '').trim().replace(/,/g, '');
  if (text === '') return 0;
  const n = Number(text);
  if (!/^\d+$/.test(text) || n > MAX) throw new Error('金額和日期請填整數數字');
  return n;
};

async function submitAccount() {
  const f = sheet.form;
  const id = sheet.id;
  await run(async () => {
    const name = f.name.trim();
    if (!name) throw new Error('請輸入名稱');
    if (live().some((a) => a.name === name && a.id !== id)) throw new Error('這個名稱已經用過了');
    const data = { name, owner: f.owner };
    if (f.kind !== 'card') data.reserved = !!f.reserved;
    if (f.kind === 'card') {
      Object.assign(data, { limit: number(f.limit), closeDay: number(f.closeDay), dueDay: number(f.dueDay) });
      if (!data.limit) throw new Error('請輸入信用額度');
      if ([data.closeDay, data.dueDay].some((d) => d < 1 || d > 31)) throw new Error('結帳日和繳款日請填 1–31');
    }
    if (!id) {
      if (f.kind === 'card') {
        Object.assign(data, { billed: number(f.billed), unbilled: number(f.unbilled), lastClose: '', paidThrough: '', paidAt: 0, lastPayId: '' });
        if (data.billed + data.unbilled > data.limit) throw new Error('未繳金額超過信用額度');
        // 開戶時填的金額已分好期別，所以直接把目前週期標記為已出帳
        const marked = rollCard({ ...data, kind: 'card', billed: 0, unbilled: 0 }, today());
        data.lastClose = marked.lastClose;
      } else data.balance = number(f.balance);
      await store.addAccount({ ...data, kind: f.kind, archived: false });
    } else {
      const newBalance = f.kind === 'card' ? null : number(f.balance);
      await store.updateAccount(id, data);
      if (newBalance !== null && newBalance !== sheet.original) {
        await store.addEntry({ type: 'adjust', toId: id, newBalance, date: today(), note: '' });
      }
    }
    openSheet(null);
  }, '已儲存');
}

function exportCsv() {
  const label = { expense: '支出', income: '收入', transfer: '轉帳', pay: '繳卡費', adjust: '餘額校正' };
  const rows = [['日期', '類型', '分類', '金額', '轉出/付款', '轉入/對象', '備註', '記錄人', '繳卡費沖銷金額', '校正差額']]
    .concat([...state.entries].reverse().map((e) => [e.date, label[e.type], e.category || '', e.amount, e.fromId ? accountName(e.fromId) : '', e.toId ? accountName(e.toId) : '', e.note || '', e.createdByName, e.cleared ?? '', e.delta ?? '']));
  const url = URL.createObjectURL(new Blob(['﻿' + rows.map((r) => r.map((v) => (typeof v === 'number' ? v : csvCell(v))).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `小金庫-${state.month}.csv` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- 事件 ---------- */
document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-act]');
  if (!button || button.disabled) return;
  const { act, v } = button.dataset;
  const d = state.draft;
  if (act === 'login') { run(store.login); return; }
  if (act === 'logout') { run(store.logout); return; }
  if (state.busy) return;
  if (act === 'tab') { state.tab = v; render(); window.scrollTo(0, 0); }
  else if (act === 'filter') { state.filter = v; render(); }
  else if (act === 'statMode') { state.statMode = v; render(); }
  else if (act === 'type') { Object.assign(d, { type: v, category: CATEGORIES[v]?.[0] || '', fromId: '', toId: '' }); render(); }
  else if (act === 'goTransfer') { Object.assign(d, { type: 'transfer', category: '', fromId: '', toId: '' }); state.tab = 'add'; render(); window.scrollTo(0, 0); }
  else if (act === 'category') { d.category = v; render(); }
  else if (act === 'draftFilter') { d.filter = v; render(); }
  else if (act === 'from') { d.fromId = v; render(); }
  else if (act === 'to') { d.toId = v; render(); }
  else if (act === 'key') { d.amount = v === 'del' ? d.amount.slice(0, -1) : String(Number((d.amount + v).slice(0, 8))); render(); }
  else if (act === 'save') {
    const picked = d.type === 'income' ? { toId: d.fromId } : d.type === 'transfer' ? { fromId: d.fromId, toId: d.toId } : { fromId: d.fromId };
    if (!d.fromId || (d.type === 'transfer' && !d.toId)) return toast('請選擇帳戶');
    if (!d.date) return toast('請選擇日期');
    const ok = await run(() => store.addEntry({ type: d.type, amount: Number(d.amount), category: d.type === 'transfer' ? '' : d.category, note: d.note.trim(), date: d.date, ...picked }), '記好了');
    if (ok) { const month = d.date.slice(0, 7); state.draft = emptyDraft(); state.tab = 'home'; setMonth(month); }
  } else if (act === 'pay') {
    const card = rollCard(byId(v), today());
    openSheet({ type: 'pay', id: v, cleared: card.billed, amount: String(card.billed), bank: '' });
  } else if (act === 'bank') { sheet.bank = v; renderSheet(); }
  else if (act === 'confirmPay') {
    const ok = await run(() => store.addEntry({ type: 'pay', fromId: sheet.bank, toId: sheet.id, cleared: sheet.cleared, amount: number(sheet.amount), date: today(), note: '' }), '本期已繳清');
    if (ok) openSheet(null);
  } else if (act === 'entry') {
    const e = state.entries.find((x) => x.id === v);
    const isPay = e ? e.type === 'pay' : true;
    openSheet({ type: 'entry', id: v, isPay, text: e ? `${e.date} ${isPay ? `繳 ${accountName(e.toId)}` : e.note || e.category || ''} ${money(e.amount)}` : '這張卡最近一次的繳款' });
  } else if (act === 'remove') { if (await run(() => store.deleteEntry(sheet.id), '已還原金額')) openSheet(null); }
  else if (act === 'new') openSheet({ type: 'account', form: { kind: 'bank', owner: 'pink', name: '', balance: '', limit: '', closeDay: '', dueDay: '', billed: '', unbilled: '' } });
  else if (act === 'edit') {
    const a = byId(v);
    openSheet({ type: 'account', id: v, original: a.balance, form: { ...a, balance: String(a.balance ?? '') } });
  } else if (act === 'kind') { sheet.form.kind = v; renderSheet(); }
  else if (act === 'owner') { sheet.form.owner = v; renderSheet(); }
  else if (act === 'close') openSheet(null);
  else if (act === 'archive') {
    if (window.confirm('確定封存這個帳戶？')) { if (await run(() => store.updateAccount(sheet.id, { archived: true }), '已封存')) openSheet(null); }
  } else if (act === 'export') exportCsv();
});

document.addEventListener('input', (event) => {
  const el = event.target;
  if (el.closest('#settings')) el.dataset.dirty = '1';
  else if (sheet?.type === 'account' && el.closest('#sheet')) sheet.form[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  else if (sheet?.type === 'pay' && el.name === 'paid') sheet.amount = el.value;
  else if (el.name === 'note' || el.name === 'date') state.draft[el.name] = el.value;
});
document.addEventListener('change', (event) => {
  if (event.target.id === 'month' && event.target.value) setMonth(event.target.value);
});
document.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (event.target.id === 'account') submitAccount();
  if (event.target.id === 'settings') {
    const data = Object.fromEntries(new FormData(event.target));
    const ok = await run(() => store.saveSettings({ pinkName: data.pinkName.trim(), blueName: data.blueName.trim(), budget: number(data.budget) }), '設定已儲存');
    if (ok) document.querySelectorAll('#settings input').forEach((i) => delete i.dataset.dirty);
  }
});

/* ---------- 資料同步 ---------- */
function onError(error) { state.error = friendly(error); openSheet(null); render(); }

function setMonth(month) {
  stopMonth?.();
  state.month = month;
  state.entries = [];
  state.ready.entries = false;
  render();
  stopMonth = store.watchMonth(month, (entries) => { state.entries = entries; state.ready.entries = true; render(); }, onError);
}

function roll() { if (state.accounts.length) store.rollCards(state.accounts).catch((e) => toast(friendly(e))); }
// 跨日後回到 app 時重新檢查結帳日
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.user && !state.error) { roll(); render(); } });

if (!store.configured) {
  $('#view').innerHTML = '<section class="box"><h1>還差一步</h1><p>請先依照 README，把 Firebase 設定貼到 firebase-config.js。</p></section>';
} else {
  store.watchUser((user) => {
    stops.forEach((stop) => stop());
    stopMonth?.();
    stops = []; stopMonth = null;
    Object.assign(state, { user, accounts: [], entries: [], settings: {}, error: '', tab: 'home', draft: emptyDraft(), ready: { accounts: false, entries: false } });
    openSheet(null);
    if (!user) {
      $('#nav').hidden = true;
      $('#view').innerHTML = `<section class="hero center" style="margin-top:20vh;align-items:center"><span>${face('#FFC2D4')}${face('#B9DCF7')}</span><h1>我們的小金庫</h1><p>兩個人的錢，一起記清楚</p><button class="primary" data-act="login">用 Google 帳號登入</button></section>`;
      return;
    }
    stops = [
      store.watchAccounts((accounts) => { state.accounts = accounts; state.ready.accounts = true; roll(); render(); }, onError),
      store.watchSettings((settings) => { state.settings = settings; render(); }, onError),
    ];
    setMonth(dateStr().slice(0, 7));
  });
}
