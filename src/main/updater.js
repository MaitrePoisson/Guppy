// Automatic updates on top of an injectable `autoUpdater` (electron-updater in production, a fake EventEmitter in tests).
// State: { status: idle|checking|available|downloading|ready|error|disabled, progress (0-100), version, error (short text) }.
const FIRST_CHECK_MS = 30 * 1000;
const EVERY_MS = 6 * 60 * 60 * 1000;
const ERROR_SHOWN_MS = 60 * 1000; // an error stays visible this long, then the state goes back to idle

// Feed override (tests, staging): https anywhere, plain http only towards this computer.
function validFeedUrl(v) {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))) return u.href;
  } catch { /* invalid */ }
  return null;
}

const shortError = (err) => String(err?.message ?? err ?? 'error').split('\n')[0].slice(0, 120);

function createUpdater({ autoUpdater, settings, isPackaged, env = {}, notify = () => {}, timers = { setTimeout, clearTimeout, setInterval, clearInterval } }) {
  const feed = validFeedUrl(env.GUPPY_UPDATE_URL);
  // Never in development, unless a feed was given explicitly.
  const available = isPackaged || feed !== null;
  // The first-check delay can only be shortened together with an explicit feed (tests), never in a normal run.
  const testRun = feed && /^\d+$/.test(env.GUPPY_UPDATE_DELAY_MS ?? '');
  const delay = testRun ? Number(env.GUPPY_UPDATE_DELAY_MS) : FIRST_CHECK_MS;
  let state = { status: 'idle' };
  let firstTimer = null;
  let loopTimer = null;
  let errorTimer = null;
  let started = false;

  const enabled = () => available && settings.get().autoUpdate !== false;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  function set(next) {
    if (same(state, next)) return;
    state = next;
    try { notify(state); } catch { /* a closed window must not break the update */ }
  }
  function fail(err) {
    // No release published yet (HTTP 404 on latest.yml) is not a failure the user should see: nothing to update.
    if (/\b404\b|Cannot find channel/i.test(String(err?.message ?? err))) { set({ status: enabled() ? 'idle' : 'disabled' }); return; }
    if (state.status === 'error') return; // the event and the rejected promise both report the same failure
    set({ status: 'error', error: shortError(err) });
    timers.clearTimeout(errorTimer);
    errorTimer = timers.setTimeout(() => { if (state.status === 'error') set({ status: enabled() ? 'idle' : 'disabled' }); }, ERROR_SHOWN_MS);
  }

  if (feed) {
    // Test run (short first-check delay): the test server serves no blockmap, so always download the whole package.
    if (testRun) autoUpdater.disableDifferentialDownload = true;
    autoUpdater.setFeedURL({ provider: 'generic', url: feed });
    if (!isPackaged) autoUpdater.forceDevUpdateConfig = true;
  }
  autoUpdater.autoDownload = true; // in the background: no question asked
  autoUpdater.autoInstallOnAppQuit = enabled(); // installed on close, by itself
  autoUpdater.on('checking-for-update', () => set({ status: 'checking' }));
  autoUpdater.on('update-available', (info) => set({ status: 'available', version: info?.version }));
  autoUpdater.on('update-not-available', () => set({ status: 'idle' }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', version: state.version, progress: Math.max(0, Math.min(100, Math.round(p?.percent ?? 0))) }));
  autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', version: info?.version ?? state.version }));
  autoUpdater.on('error', fail);

  // Nothing starts while another check or a download is under way, or once an update is ready.
  const busy = () => ['checking', 'available', 'downloading', 'ready'].includes(state.status);
  async function check() {
    if (!enabled() || busy()) return false;
    set({ status: 'checking' });
    try {
      await autoUpdater.checkForUpdates();
      if (state.status === 'checking') set({ status: 'idle' }); // no event came back (updater inactive)
    } catch (err) { fail(err); }
    return true;
  }

  // The setting changed (or the app starts): disabled has no check and nothing installed at quit.
  function refresh() {
    autoUpdater.autoInstallOnAppQuit = enabled();
    if (!enabled()) { if (state.status !== 'disabled') set({ status: 'disabled' }); }
    else if (state.status === 'disabled') set({ status: 'idle' });
  }

  function start() {
    if (started) return;
    started = true;
    refresh();
    firstTimer = timers.setTimeout(check, delay);
    loopTimer = timers.setInterval(check, EVERY_MS);
  }
  function dispose() {
    timers.clearTimeout(firstTimer);
    timers.clearInterval(loopTimer);
    timers.clearTimeout(errorTimer);
  }
  function installNow() {
    if (state.status !== 'ready' || !enabled()) return false;
    autoUpdater.quitAndInstall(true, true); // silent, and the app starts again afterwards
    return true;
  }

  return { start, dispose, check, refresh, installNow, getState: () => ({ ...state }) };
}

module.exports = { createUpdater, validFeedUrl, FIRST_CHECK_MS, EVERY_MS, ERROR_SHOWN_MS };
