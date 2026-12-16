const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Downloads of the tab session: [{id,name,url,savePath,totalBytes,receivedBytes,state,startedAt,endedAt}], newest first, capped.
// The renderer only ever names a download by its id: paths never come from it.
const MAX = 500;
const WRITE_DELAY = 500; // progress is written at most this often; state changes are written at once
const STATES = ['progressing', 'paused', 'completed', 'cancelled', 'interrupted'];
const ACTIVE = ['progressing', 'paused'];
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

// A file name safe on every platform: no separator, control or reserved character, no reserved Windows name, bounded.
function sanitizeName(raw) {
  let name = String(raw ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').replace(/^ +/, '');
  if (!name || /^\.+$/.test(name)) name = 'download';
  if (RESERVED.test(name.split('.')[0].trim())) name = '_' + name;
  if (name.length > 200) {
    const ext = path.extname(name).slice(0, 20);
    name = name.slice(0, 200 - ext.length) + ext;
  }
  return name;
}

// First free `name`, `name (1).ext`, `name (2).ext`... `taken(fullPath)` tells whether a path is used.
function uniquePath(dir, name, taken) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let i = 1; taken(candidate); i++) {
    candidate = path.join(dir, i < 10000 ? `${base} (${i})${ext}` : `${base} (${crypto.randomUUID()})${ext}`);
  }
  return candidate;
}

// State of an entry after an item event: 'updated' (progressing or interrupted, maybe paused) or 'done' (final state).
function nextState(event, itemState, paused) {
  if (event === 'done') return STATES.includes(itemState) && !ACTIVE.includes(itemState) ? itemState : 'interrupted';
  if (itemState === 'interrupted') return 'interrupted';
  return paused ? 'paused' : 'progressing';
}

// Drops the oldest finished entries above the cap (running ones are never dropped).
function cap(entries) {
  const out = [...entries];
  for (let i = out.length - 1; i >= 0 && out.length > MAX; i--) if (!ACTIVE.includes(out[i].state)) out.splice(i, 1);
  return out;
}

// The folder files go to. GUPPY_DOWNLOADS_DIR only counts when the profile itself is a temporary one (tests): never in a real profile.
function resolveDir({ env, userData, tmp = os.tmpdir(), fallback }) {
  const forced = env.GUPPY_DOWNLOADS_DIR;
  const inTmp = path.resolve(userData).toLowerCase().startsWith(path.resolve(tmp).toLowerCase() + path.sep);
  return forced && inTmp ? forced : fallback;
}

const isEntry = (e) => e && typeof e.id === 'string' && typeof e.name === 'string' && typeof e.url === 'string' && typeof e.savePath === 'string'
  && Number.isFinite(e.totalBytes) && Number.isFinite(e.receivedBytes) && STATES.includes(e.state) && Number.isFinite(e.startedAt);

// deps: store (JsonStore), getDir(), shell ({openPath, showItemInFolder}), onChange(), exists, now, delay (tests).
function createDownloads({ store, getDir, shell, onChange = () => {}, exists = fs.existsSync, now = Date.now, delay = WRITE_DELAY }) {
  const raw = store.read();
  // A download running when the app stopped can no longer progress.
  let entries = Array.isArray(raw) ? raw.filter(isEntry).map((e) => (ACTIVE.includes(e.state) ? { ...e, state: 'interrupted', endedAt: e.endedAt ?? now() } : e)).slice(0, MAX) : [];
  if (Array.isArray(raw) && entries.some((e, i) => e !== raw[i])) store.write(entries);
  const live = new Map(); // id -> DownloadItem
  const reserved = new Set(); // paths promised to running downloads (the file may not exist yet)
  let timer = null;
  let stopping = false;

  const commit = (immediate) => {
    if (immediate) { clearTimeout(timer); timer = null; } else if (timer) return;
    const run = () => { timer = null; store.write(entries); onChange(); };
    if (immediate) run(); else timer = setTimeout(run, delay);
  };
  const flush = () => { if (timer) commit(true); };
  const stop = () => { stopping = true; flush(); }; // the app is quitting
  const find = (id) => (typeof id === 'string' ? entries.find((e) => e.id === id) : undefined);

  // Called for each `will-download`: picks the target without any dialog and follows the item.
  function track(item) {
    const dir = getDir();
    fs.mkdirSync(dir, { recursive: true });
    const name = sanitizeName(item.getFilename());
    const savePath = uniquePath(dir, name, (p) => reserved.has(p) || exists(p));
    item.setSavePath(savePath);
    reserved.add(savePath);
    const entry = { id: crypto.randomUUID(), name: path.basename(savePath), url: item.getURL(), savePath, totalBytes: item.getTotalBytes(), receivedBytes: 0, state: 'progressing', startedAt: now(), endedAt: null };
    entries = cap([entry, ...entries]);
    live.set(entry.id, item);
    const sync = (event, itemState) => {
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      // Quitting makes Chromium cancel what is running: the user did not, so it stays resumable-looking "interrupted".
      const state = stopping && event === 'done' && itemState === 'cancelled' ? 'interrupted' : nextState(event, itemState, item.isPaused());
      const changed = state !== entry.state;
      entry.state = state;
      if (event === 'done') {
        entry.endedAt = now();
        live.delete(entry.id);
        reserved.delete(savePath);
      }
      commit(changed || event === 'done');
    };
    item.on('updated', (_e, s) => sync('updated', s));
    item.on('done', (_e, s) => sync('done', s));
    commit(true);
    return entry.id;
  }

  const act = (id, from, fn) => {
    const e = find(id);
    const item = live.get(id);
    if (!e || !item || !from.includes(e.state)) return false;
    fn(item, e);
    return true;
  };
  const pause = (id) => act(id, ['progressing'], (item, e) => { item.pause(); e.state = 'paused'; commit(true); });
  const resume = (id) => act(id, ['paused', 'interrupted'], (item, e) => {
    if (!item.canResume()) return;
    item.resume();
    e.state = 'progressing';
    commit(true);
  });
  const cancel = (id) => act(id, ACTIVE.concat('interrupted'), (item) => item.cancel()); // 'done' (cancelled) follows

  const withFile = (id, fn) => {
    const e = find(id);
    return e && e.state === 'completed' && exists(e.savePath) ? fn(e) : false;
  };
  // Opens the file with the system's default program; false if it is not a finished download still on disk.
  // A program or script is never run from here: it is shown in its folder instead.
  const RUNNABLE = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|lnk|ps1|vbs|vbe|wsf|js|jse|jar|hta|reg|cpl|msc|dll|sh|url)$/i;
  const open = (id) => withFile(id, async (e) => {
    if (RUNNABLE.test(e.savePath)) { shell.showItemInFolder(e.savePath); return true; }
    return (await shell.openPath(e.savePath)) === '';
  });
  const showInFolder = (id) => withFile(id, (e) => { shell.showItemInFolder(e.savePath); return true; });
  // Takes an entry off the list, never the file; a running download must be cancelled first.
  const remove = (id) => {
    const e = find(id);
    if (!e || live.has(id)) return false;
    entries = entries.filter((x) => x !== e);
    commit(true);
    return true;
  };
  const clearFinished = () => {
    const before = entries.length;
    entries = entries.filter((e) => live.has(e.id));
    if (entries.length !== before) commit(true);
    return before - entries.length;
  };
  // What the page needs on top of the stored fields: is it running, can it go on, is the finished file gone from the disk.
  const list = () => entries.map((e) => {
    const item = live.get(e.id);
    return { ...e, live: !!item, resumable: !!item && e.state !== 'progressing' && item.canResume(), missing: e.state === 'completed' && !exists(e.savePath) };
  });

  return { attach: (ses) => ses.on('will-download', (_e, item) => track(item)), track, list, pause, resume, cancel, open, showInFolder, remove, clearFinished, flush, stop };
}

module.exports = { createDownloads, sanitizeName, uniquePath, nextState, cap, resolveDir, MAX };
