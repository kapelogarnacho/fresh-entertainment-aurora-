// Adds sign-in and account saving to Fresh. Built into public/fresh-cloud.js.
import { getSettings, getUser, handleAuthCallback, logout, refreshSession } from '@netlify/identity';
import { askCreateAccount, askSignIn, authMessage, choosePassword, dialog } from './auth.mjs';
import { SYNCED_KEYS } from './synced-keys.mjs';

const API = '/api/account-data';
const STATE_KEY = 'fe_cloud_state';
const MAX_BATCH = 4_000_000;

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
// What was stored before the app started, so start-up changes don't look like edits.
const atStart = new Map(SYNCED_KEYS.map((k) => [k, read(k)]));

let user = null;
let status = 'Checking sign-in…';
let available = false;
let linked = false;
let busy = null;

const say = (msg, type) => { try { window.toast(msg, type); } catch { /* app not ready */ } };

function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${s.length}.${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

// state = { userId, keys: { fe_notes: { v: version, h: hash of the saved text } } }
function getState() {
  try {
    const s = JSON.parse(read(STATE_KEY));
    return s && user && s.userId === user.id ? s : null;
  } catch { return null; }
}
const setState = (s) => localStorage.setItem(STATE_KEY, JSON.stringify(s));

function setStatus(text) {
  status = text;
  const el = document.getElementById('fcStatus');
  if (el) el.textContent = text;
}

async function api(method = 'GET', body, query = '') {
  const send = () => fetch(API + query, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body && JSON.stringify(body),
  });
  let res = await send();
  if (res.status === 401 && await refreshSession().catch(() => null)) res = await send();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Saving is unavailable (${res.status}).`);
  return data;
}

const signedIn = async (u) => { user = u; refreshCard(); await syncNow(); };
const signIn = () => askSignIn(say, signedIn);
const createAccount = () => askCreateAccount(say, signedIn, window.App?.user?.name);

async function signOut() {
  try { if (linked) await push(); } catch { /* the choice below still applies */ }
  const unsaved = linked && changedKeys().length > 0;
  const { action } = await dialog('Sign out', (unsaved ? 'Some changes are NOT saved to your account yet. ' : '') +
    'On a shared device, remove your data. Photos and videos you uploaded exist only on this device and will be deleted too.', {
    buttons: [['keep', 'Sign out, keep data here', 'btn-primary'], ['remove', 'Sign out and remove data', 'btn-danger'], ['cancel', 'Cancel', 'btn-ghost']],
  });
  if (action === 'cancel') return;
  try {
    await logout();
    if (action === 'remove') {
      await window.FreshMedia?.clear();
      Object.keys(localStorage).filter((k) => k.startsWith('fe_')).forEach((k) => localStorage.removeItem(k));
    }
    location.reload();
  } catch (e) { say(authMessage(e), 'error'); }
}

async function deleteCopy() {
  const { action } = await dialog('Delete saved copy', 'This deletes your data from the Fresh database and signs you out. Data on this device stays.', {
    buttons: [['go', 'Delete saved copy', 'btn-danger'], ['cancel', 'Cancel', 'btn-ghost']],
  });
  if (action !== 'go') return;
  try {
    linked = false;
    await busy?.catch(() => {});
    await api('DELETE');
    localStorage.removeItem(STATE_KEY);
    await logout();
    location.reload();
  } catch (e) { say(authMessage(e), 'error'); }
}

// ---------- saving ----------
function changedKeys() {
  const s = getState();
  return s ? SYNCED_KEYS.filter((k) => { const raw = read(k); return raw !== null && hash(raw) !== s.keys[k]?.h; }) : [];
}

// Replaces this device's copy, then reloads so the app reads it.
function useSaved(items, s) {
  const before = items.map((i) => [i.key, read(i.key)]);
  try {
    for (const i of items) {
      const raw = JSON.stringify(i.value);
      localStorage.setItem(i.key, raw);
      s.keys[i.key] = { v: i.version, h: hash(raw) };
    }
    setState(s);
  } catch {
    for (const [k, raw] of before) raw === null ? localStorage.removeItem(k) : localStorage.setItem(k, raw);
    throw new Error('This device does not have enough storage for your saved data.');
  }
  location.reload();
  return 'stop';
}

async function push() {
  const s = getState();
  if (!s) return;
  const batches = [];
  let size = Infinity;
  const problems = [];
  for (const key of changedKeys()) {
    const raw = read(key);
    const bytes = new Blob([raw]).size;
    let value;
    try { value = JSON.parse(raw); } catch { continue; }
    if (bytes > MAX_BATCH) { problems.push({ key, error: 'too_large' }); continue; }
    if (size + bytes > MAX_BATCH) { batches.push([]); size = 0; }
    size += bytes;
    batches.at(-1).push({ key, value, baseVersion: s.keys[key]?.v ?? null, h: hash(raw) });
  }
  for (const batch of batches) {
    const { results } = await api('PUT', { items: batch.map(({ h, ...item }) => item) });
    const hashes = new Map(batch.map((i) => [i.key, i.h]));
    for (const r of results) {
      if (r.version) s.keys[r.key] = { v: r.version, h: hashes.get(r.key) };
      else problems.push(r);
    }
    if (getState()) setState(s);
  }
  if (problems.some((p) => p.error === 'conflict')) return 'conflict';
  setStatus(problems.length
    ? `Not saved: ${problems.map((p) => p.key.slice(3)).join(', ')} (too large or unreadable).`
    : 'Saved to your account at ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
}

async function pull() {
  const { items } = await api();
  let s = getState();

  if (!s) { // first time this person signs in on this device
    const fresh = { userId: user.id, keys: {} };
    const { action } = items.length
      ? await dialog('Your account already has saved data', 'Which copy do you want to keep? The other one will be replaced.', {
        buttons: [['saved', 'Use my account’s data', 'btn-primary'], ['device', 'Use this device’s data'], ['cancel', 'Decide later', 'btn-ghost']] })
      : await dialog('Save this device’s data?', 'Copy the Fresh data on this device to your account? Only do this if the data is yours. Uploaded photos and videos stay on this device.', {
        buttons: [['device', 'Save to my account', 'btn-primary'], ['cancel', 'Not now', 'btn-ghost']] });
    if (action === 'saved') return useSaved(items, fresh);
    if (action !== 'device') { setStatus('Signed in. Saving is off.'); return 'stop'; }
    for (const i of items) fresh.keys[i.key] = { v: i.version, h: '' };
    setState(fresh);
    return;
  }

  const newer = items.filter((i) => i.version !== s.keys[i.key]?.v);
  if (!newer.length) return;
  const edited = newer.filter((i) => {
    const raw = atStart.get(i.key);
    return raw !== null && hash(raw) !== s.keys[i.key]?.h;
  });
  if (edited.length) {
    const { action } = await dialog('Changed on two devices', `These areas were changed here and on another device: ${edited.map((i) => i.key.slice(3)).join(', ')}. Which copy do you want to keep?`, {
      buttons: [['saved', 'Keep the other device’s', 'btn-primary'], ['device', 'Keep this device’s'], ['cancel', 'Decide later', 'btn-ghost']] });
    if (action === 'cancel') { setStatus('Saving is paused until you choose a copy.'); return 'stop'; }
    if (action === 'device') for (const i of edited) s.keys[i.key] = { v: i.version, h: '' };
    const take = action === 'saved' ? newer : newer.filter((i) => !edited.includes(i));
    if (take.length) return useSaved(take, s);
    setState(s);
  }
  else return useSaved(newer, s);
}

function once(work) {
  if (busy) return busy;
  const run = () => (navigator.locks ? navigator.locks.request('fresh-cloud', work) : work());
  busy = run().catch((e) => { setStatus('Not saved: ' + e.message); }).finally(() => { busy = null; });
  return busy;
}

function sync() {
  return once(async () => {
    linked = false;
    setStatus('Saving…');
    if (await pull() === 'stop' || !getState()) return;
    if (await push() === 'conflict') { setStatus('Changed on another device. Press “Sync now”.'); return; }
    linked = true;
  });
}

function syncNow() {
  for (const k of SYNCED_KEYS) atStart.set(k, read(k));
  return sync();
}

function autosave() {
  if (!linked || busy || !changedKeys().length) return;
  once(async () => {
    if (await push() !== 'conflict') return;
    linked = false;
    setStatus('Changed on another device. Press “Sync now”.');
    say('Fresh was changed on another device. Open You → Settings to sync.', 'error');
  });
}

// ---------- settings card ----------
function cardHTML() {
  const b = (action, label, kind = '') => `<button class="btn ${kind}" data-fc="${action}">${label}</button>`;
  const buttons = !available ? ''
    : user ? b('sync', 'Sync now', 'btn-primary') + b('signout', 'Sign out') + b('delete', 'Delete saved copy', 'btn-danger')
      : b('signin', 'Sign in', 'btn-primary') + b('signup', 'Create account');
  return `<div class="card-title"><i class="fas fa-cloud"></i> Fresh account</div>
    <p id="fcWho" style="color:var(--text);font-size:.88rem;margin-bottom:6px"></p>
    <p id="fcStatus" role="status" style="color:var(--text2);font-size:.82rem;margin-bottom:14px"></p>
    <div style="display:flex;gap:10px;flex-wrap:wrap">${buttons}</div>`;
}
function refreshCard() {
  const card = document.getElementById('fcCard');
  if (!card) return;
  card.innerHTML = cardHTML();
  document.getElementById('fcWho').textContent = user ? 'Signed in as ' + user.email : '';
  document.getElementById('fcStatus').textContent = status;
}
// ---------- links to the shared community ----------
const COMMUNITY = `<div class="card"><div class="card-title"><i class="fas fa-users"></i> Fresh community</div>
  <p style="color:var(--text2);font-size:.85rem;line-height:1.6;margin-bottom:14px">Create a public profile, share its link, and see posts from real people. Pix in this room stay private to you.</p>
  <div style="display:flex;gap:10px;flex-wrap:wrap">
    <a class="btn btn-primary" href="/community" target="_blank" rel="noopener">Open community</a>
    <a class="btn" href="/community/profile" target="_blank" rel="noopener">My public profile</a></div></div>`;
const originalPix = window.renderPix;
if (typeof originalPix === 'function') {
  window.renderPix = function () { return COMMUNITY + originalPix.apply(this, arguments); };
}

const originalSettings = window.youSettings;
if (typeof originalSettings === 'function') {
  window.youSettings = function () {
    setTimeout(refreshCard);
    return '<div class="card" id="fcCard"></div>' + COMMUNITY + originalSettings.apply(this, arguments);
  };
}
const ACTIONS = { signin: signIn, signup: createAccount, signout: signOut, delete: deleteCopy, sync: syncNow };
document.addEventListener('click', (e) => { ACTIONS[e.target.closest?.('[data-fc]')?.dataset.fc]?.(); });

// ---------- start ----------
async function start() {
  if (!location.protocol.startsWith('http')) { setStatus('Sign-in works on the published site only.'); return; }
  try {
    await getSettings();
    available = true;
  } catch {
    setStatus(navigator.onLine ? 'Sign-in is not switched on for this site yet.' : 'You are offline. Data is saved on this device.');
    refreshCard();
    return;
  }
  try {
    const result = await handleAuthCallback();
    if (result?.type === 'recovery' || result?.type === 'invite') await choosePassword(say, result);
    else if (result?.type === 'confirmation') say('Email confirmed. Welcome!');
  } catch (e) { say(authMessage(e), 'error'); }
  user = await getUser().catch(() => null);
  setStatus(user ? 'Saving…' : 'Not signed in. Your data is on this device only.');
  refreshCard();
  if (user) await sync();
}
document.addEventListener('DOMContentLoaded', start);
window.addEventListener('online', () => { if (!available) start(); });
setInterval(autosave, 20_000);
document.addEventListener('visibilitychange', () => { if (document.hidden) autosave(); });
