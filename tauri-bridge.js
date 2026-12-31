// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
(function (root) {
  const INTERNAL_CALLS = {
    'settings.get': ['settings_get'],
    'settings.set': ['settings_set', 'patch'],
    'adblock.state': ['adblock_state'],
    'dashboard.blocker': ['dashboard_blocker'],
    'dashboard.memory': ['dashboard_memory'],
    'dashboard.sleepAll': ['dashboard_sleep_all'],
    'notes.get': ['notes_get'],
    'notes.set': ['notes_set', 'text'],
    'clip.list': ['clip_list'],
    'clip.copy': ['clip_copy', 'id'],
    'clip.remove': ['clip_remove', 'id'],
    'adblock.toggleSite': ['adblock_toggle_site', 'host'],
    'permissions.site': ['permissions_site', 'host'],
    'permissions.set': ['permissions_set', 'host', 'kind', 'setting'],
    'permissions.reset': ['permissions_reset', 'host'],
    'permissions.list': ['permissions_list'],
    'permissions.clear': ['permissions_clear'],
    'i18n.get': ['i18n_get', 'lang'],
    'bookmarks.list': ['bookmarks_list'],
    'bookmarks.tree': ['bookmarks_tree'],
    'bookmarks.addFolder': ['bookmarks_add_folder', 'title', 'parentId?'],
    'bookmarks.rename': ['bookmarks_rename', 'id', 'title'],
    'bookmarks.move': ['bookmarks_move', 'id', 'parentId?', 'index'],
    'bookmarks.remove': ['bookmarks_remove', 'id'],
    'bookmarks.import': ['bookmarks_import'],
    'bookmarks.export': ['bookmarks_export'],
    'history.list': ['history_list', 'q'],
    'history.remove': ['history_remove', 'id'],
    'history.clear': ['history_clear'],
    'history.open': ['history_open', 'id'],
    'about.info': ['about_info'],
    'downloads.list': ['downloads_list'],
    'downloads.pause': ['downloads_pause', 'id'],
    'downloads.resume': ['downloads_resume', 'id'],
    'downloads.cancel': ['downloads_cancel', 'id'],
    'downloads.open': ['downloads_open', 'id'],
    'downloads.showInFolder': ['downloads_show_in_folder', 'id'],
    'downloads.remove': ['downloads_remove', 'id'],
    'downloads.clearFinished': ['downloads_clear_finished'],
    openUrl: ['nav_open_url', 'url'],
    'reader.get': ['reader_get'],
    'reader.exit': ['reader_exit'],
    'update.get': ['update_get'],
    'update.check': ['update_check'],
    'update.history': ['update_history'],
    'data.clear': ['data_clear', 'data', 'period'],
    'browsers.list': ['browsers_list'],
    'browsers.import': ['browsers_import', 'browser'],
    'defaultBrowser.get': ['default_browser_get'],
    'defaultBrowser.choose': ['default_browser_choose'],
    'dock.get': ['dock_get'],
    'dock.set': ['dock_set', 'sites?'],
    'skins.list': ['skins_list'],
    'skins.save': ['skins_save', 'theme'],
    'skins.apply': ['skins_apply', 'id?'],
    'skins.remove': ['skins_remove', 'id'],
    'skins.import': ['skins_import'],
    'skins.export': ['skins_export', 'id'],
  };

  const CHANNELS = {
    ui: {
      guppy: {
        calls: {
          'settings.get': ['settings_get'],
          'settings.set': ['settings_set', 'patch'],
          'adblock.state': ['adblock_state'],
          'adblock.toggleSite': ['adblock_toggle_site', 'host'],
          'adblock.menu': ['adblock_menu', 'id', 'x', 'y'],
          'permissions.menu': ['permissions_menu', 'id', 'x', 'y'],
          'permissions.site': ['permissions_site', 'host'],
          'permissions.set': ['permissions_set', 'host', 'kind', 'setting'],
          'permissions.reset': ['permissions_reset', 'host'],
          'permissions.list': ['permissions_list'],
          'permissions.clear': ['permissions_clear'],
          'i18n.get': ['i18n_get', 'lang'],
          'bookmarks.list': ['bookmarks_list'],
          'bookmarks.toggle': ['bookmarks_toggle'],
          'bookmarks.move': ['bookmarks_bar_move', 'id', 'parentId?', 'index?'],
          'bookmarks.barItems': ['bookmarks_tree'],
          'bookmarks.open': ['bookmarks_open', 'id'],
          'bookmarks.folderMenu': ['bookmarks_folder_menu', 'id', 'x', 'y'],
          'bookmarks.itemMenu': ['bookmarks_item_menu', 'id', 'x', 'y'],
          'bookmarks.overflowMenu': ['bookmarks_overflow_menu', 'ids', 'x', 'y'],
          'ui.menuToggle': ['menu_toggle', 'right', 'bottom'],
          'suggest.query': ['suggest_query', 'text', 'x', 'y', 'width'],
          'suggest.select': ['suggest_select', 'index?'],
          'suggest.hide': ['suggest_hide'],
          'update.get': ['update_get'],
          'update.check': ['update_check'],
          'update.install': ['update_install'],
          windowId: ['window_id'],
          'frame.minimize': ['frame_minimize'],
          'frame.toggleMaximize': ['frame_toggle_maximize'],
          'frame.close': ['frame_close'],
          'frame.startDrag': ['frame_start_drag', 'edge?'],
          'frame.state': ['frame_state'],
          'private.state': ['private_state'],
          'tabs.list': ['tabs_list'],
          'tabs.create': ['tabs_create', 'url'],
          'tabs.close': ['tabs_close', 'id'],
          'tabs.activate': ['tabs_activate', 'id'],
          'tabs.move': ['tabs_move', 'id', 'index'],
          'tabs.detach': ['tabs_detach', 'id', 'x', 'y'],
          'tabs.adopt': ['tabs_adopt', 'sourceWindowId', 'id', 'index'],
          'tabs.tear': ['tabs_tear', 'id', 'x', 'y'],
          'tabs.menu': ['tabs_menu', 'id', 'x', 'y'],
          'tabs.navigate': ['nav_go', 'id', 'input'],
          'tabs.action': ['nav_action', 'id', 'name'],
          'split.state': ['split_state'],
          'reader.toggle': ['reader_toggle'],
        },
        events: {
          'i18n.onChange': ['i18n:changed', true],
          'bookmarks.onChange': ['bookmarks:changed', false],
          'permissions.onChange': ['permissions:changed', false],
          'ui.onBookmarksBar': ['ui:bookmarksBar', true],
          'ui.onFocusOmnibox': ['ui:focus-omnibox', false],
          'ui.onFocusMenu': ['ui:focus-menu', false],
          'update.onState': ['update:state', true],
          'frame.onState': ['window:state', true],
          'tabs.onUpdate': ['tabs:update', true],
          'tabs.onHover': ['tabs:hover', true],
          'tabs.onDrop': ['tabs:drop', true],
          'split.onUpdate': ['split:update', true],
        },
      },
    },
    internal: {
      guppyInternal: {
        calls: INTERNAL_CALLS,
        events: {
          'i18n.onChange': ['i18n:changed', true],
          'settings.onChange': ['settings:changed', true],
          'update.onState': ['update:state', true],
          'bookmarks.onChange': ['bookmarks:changed', false],
          'downloads.onChange': ['downloads:changed', false],
          'history.onChange': ['history:changed', false],
          'permissions.onChange': ['permissions:changed', false],
        },
      },
    },
    toast: {
      guppyInternal: {
        calls: { 'i18n.get': ['i18n_get'] },
        events: { 'i18n.onChange': ['i18n:changed', true] },
      },
    },
    clip: {
      guppyInternal: {
        calls: { 'i18n.get': ['i18n_get'], 'clip.list': ['clip_list'], 'clip.copy': ['clip_copy', 'id'], 'clip.remove': ['clip_remove', 'id'] },
        events: { 'i18n.onChange': ['i18n:changed', true], 'clip.onChange': ['clip:changed', true] },
      },
      guppyClip: {
        calls: {
          get: ['clip_panel_get'],
          move: ['clip_panel_move', 'x', 'y'],
          resize: ['clip_panel_resize', 'width', 'height'],
          collapse: ['clip_panel_collapse', 'collapsed'],
          blur: ['clip_panel_blur'],
          close: ['clip_panel_close'],
        },
        events: {},
      },
    },
    devtools: {
      guppyInternal: {
        calls: { 'i18n.get': ['i18n_get'] },
        events: { 'i18n.onChange': ['i18n:changed', true] },
      },
      guppyDevtools: {
        calls: {
          snapshot: ['devtools_snapshot'],
          view: ['devtools_view', 'tab'],
          setDock: ['devtools_set_dock', 'dock'],
          resize: ['devtools_resize', 'size'],
          clear: ['devtools_clear', 'kind'],
          evaluate: ['devtools_eval', 'expression'],
          domainRule: ['devtools_domain_rule', 'domain', 'action'],
          explain: ['devtools_explain', 'id'],
          openNative: ['devtools_open_native'],
          close: ['devtools_close'],
        },
        events: {
          onNetwork: ['devtools:network', true],
          onConsole: ['devtools:console', true],
          onBudget: ['devtools:budget', true],
          onState: ['devtools:state', true],
        },
      },
    },

    find: {
      guppyInternal: {
        calls: { 'i18n.get': ['i18n_get'] },
        events: { 'i18n.onChange': ['i18n:changed', true] },
      },
      guppyFind: {
        calls: {
          search: ['find_search', 'text'],
          matchCase: ['find_match_case', 'on'],
          next: ['find_next', 'forward'],
          close: ['find_close'],
        },
        events: {
          onResult: ['find:result', true],
          onOptions: ['find:options', true],
          onFocus: ['find:focus', false],
        },
      },
    },
    split: {
      guppyInternal: {
        calls: { 'i18n.get': ['i18n_get'] },
        events: { 'i18n.onChange': ['i18n:changed', true] },
      },
      guppySplit: {
        calls: { drag: ['split_drag', 'screenX', 'done?'], reset: ['split_reset'] },
        events: {},
      },
    },
    palette: {
      guppyInternal: {
        calls: { 'i18n.get': ['i18n_get'] },
        events: { 'i18n.onChange': ['i18n:changed', true] },
      },
      guppyPalette: {
        calls: { query: ['palette_query', 'text', 'seq'], run: ['palette_run', 'kind', 'id', 'newTab', 'confirmed'], close: ['palette_close'] },
        events: { onFocus: ['palette:focus', false] },
      },
    },
    menu: {
      guppyInternal: {
        calls: { 'i18n.get': ['i18n_get'] },
        events: { 'i18n.onChange': ['i18n:changed', true] },
      },
      guppyMenu: {
        calls: { entries: ['menu_entries'], run: ['menu_run', 'id', 'title?'], close: ['menu_close', 'toButton?'] },
        events: { onFocus: ['menu:focus', false] },
      },
    },
    suggest: {
      guppySuggest: {
        calls: { rows: ['suggest_rows'], pick: ['suggest_pick', 'index'] },
        events: { onChange: ['suggest:changed', false] },
      },
    },
    permission: {
      guppyPermission: {
        calls: {
          info: ['permission_info'],
          answer: ['permission_answer', 'answer'],
        },
        events: {},
      },
    },
    auth: {
      guppyAuth: {
        calls: {
          info: ['auth_info'],
          answer: ['auth_answer', 'credentials'],
        },
        events: {},
      },
    },
  };

  const tauriOf = (host) => {
    if (!host.__TAURI__) throw new Error('Tauri bridge unavailable');
    return host.__TAURI__;
  };

  const toError = (e) => {
    throw e instanceof Error ? e : new Error(String(e));
  };

  const invoke = (host, command, names, args) => new Promise((resolve) => {
    const payload = {};
    names.forEach((name, i) => {
      const nullable = name.endsWith('?');
      payload[nullable ? name.slice(0, -1) : name] = nullable ? args[i] ?? null : args[i];
    });
    resolve(tauriOf(host).core.invoke(command, payload));
  }).catch(toError);

  const listen = (host, event, withPayload, cb) => {
    const tauri = tauriOf(host);
    const label = tauri.webview?.getCurrentWebview?.().label;
    const pending = tauri.event.listen(event, (e) => (withPayload ? cb(e.payload) : cb()), label ? { target: label } : undefined);
    const off = () => pending.then((unlisten) => unlisten());
    off.ready = pending.then(() => {});
    return off;
  };

  const setPath = (target, path, fn) => {
    const keys = path.split('.');
    const last = keys.pop();
    let node = target;
    for (const key of keys) node = node[key] ??= {};
    node[last] = fn;
  };

  const buildApi = (host, { calls, events }) => {
    const api = {};
    for (const [path, [command, ...names]] of Object.entries(calls)) {
      setPath(api, path, (...args) => invoke(host, command, names, args));
    }
    for (const [path, [event, withPayload]] of Object.entries(events)) {
      setPath(api, path, (cb) => listen(host, event, withPayload, cb));
    }
    return api;
  };

  const pick = (loc) => {
    const file = loc.pathname.split('/').pop();
    if (file === 'find.html') return 'find';
    if (file === 'toast.html') return 'toast';
    if (file === 'clip.html') return 'clip';
    if (file === 'devtools.html') return 'devtools';
    if (file === 'split.html') return 'split';
    if (file === 'palette.html') return 'palette';
    if (file === 'menu.html') return 'menu';
    if (file === 'suggest.html') return 'suggest';
    if (file === 'auth.html') return 'auth';
    if (file === 'permission.html') return 'permission';
    return loc.protocol === 'guppy:' || /(^|\.)guppy\.localhost$/.test(loc.hostname) ? 'internal' : 'ui';
  };

  const PAGE_BG = { light: [251, 246, 236], dark: [15, 27, 45] };
  const rgbOf = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const luminance = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

  const accentRule = (hex, mode) => {
    const bg = PAGE_BG[mode];
    const toward = mode === 'dark' ? 255 : 0;
    let accent = rgbOf(hex);
    for (let step = 0; step < 12 && contrast(accent, bg) < 4.5; step++) accent = accent.map((v) => Math.round(v + (toward - v) * 0.12));
    const on = contrast(accent, [255, 255, 255]) >= contrast(accent, [20, 35, 58]) ? [255, 255, 255] : [20, 35, 58];
    const color = (rgb, alpha = 1) => `rgba(${rgb.join(',')},${alpha})`;
    const root = mode === 'dark' ? ':root:root:root[data-theme="dark"]' : ':root:root:root';
    return `${root}{--gp-accent:${color(accent)};--gp-on-accent:${color(on)};--gp-split-active:${color(accent)};--gp-selected:${color(accent, 0.16)};--gp-sun:${color(accent)};--gp-on-sun:${color(on)}}`;
  };

  const skinCss = (skin, kind, path) => {
    if (!skin || !/^#[0-9a-f]{6}$/i.test(skin.accent)) return '';
    const veiled = (percent) => `color-mix(in srgb, var(--gp-bg) ${percent}%, transparent)`;
    let css = accentRule(skin.accent, 'light') + accentRule(skin.accent, 'dark');
    if (!/^data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+$/.test(skin.image ?? '')) return css;
    const veil = veiled(Math.min(95, Math.max(20, Number(skin.veil) || 60)));
    const image = `linear-gradient(${veil},${veil}),url("${skin.image}")`;
    if (kind === 'ui') css += `#tabbar,#toolbar{background-image:${image};background-size:cover;background-position:center;background-attachment:fixed}.tab:not(.active){background-color:${veiled(82)}}`;
    else if (kind === 'internal' && !path.startsWith('/reader')) css += `body{background-image:${image};background-size:cover;background-position:center;background-attachment:fixed}`;
    if (kind === 'internal' && !/^\/(reader|home)/.test(path)) css += `main{background:${veiled(92)};border-radius:var(--gp-radius-md);padding-top:var(--gp-space-6);margin-top:var(--gp-space-6);margin-bottom:var(--gp-space-6)}`;
    return css;
  };

  const painter = (target, kind, path) => {
    let sheet = null;
    return (skin) => {
      if (!target.CSSStyleSheet || !target.document?.adoptedStyleSheets) return;
      if (!sheet) {
        sheet = new target.CSSStyleSheet();
        target.document.adoptedStyleSheets = [...target.document.adoptedStyleSheets, sheet];
      }
      sheet.replaceSync(skinCss(skin, kind, path));
    };
  };

  const install = (target, loc) => {
    const kind = pick(loc);
    for (const [name, surface] of Object.entries(CHANNELS[kind])) target[name] = buildApi(target, surface);
    if (kind === 'auth' || kind === 'permission') {
      const info = () => (kind === 'auth' ? target.guppyAuth : target.guppyPermission).info();
      const onChange = (cb) => listen(target, 'i18n:changed', true, cb);
      target.guppyInternal = { i18n: { get: () => info().then((found) => found.i18n), onChange } };
    }
    const html = target.document?.documentElement;
    if (html) {
      const set = (theme) => { html.dataset.theme = theme; };
      const fetchTheme = () => invoke(target, 'theme_get', [], []).then(set, () => {});
      fetchTheme();
      try { listen(target, 'theme:changed', true, set).ready.then(fetchTheme, () => {}); } catch {}
      const paint = painter(target, kind, loc.pathname || '');
      const refresh = () => invoke(target, 'skin_get', [], []).then(paint, () => {});
      refresh();
      try { listen(target, 'skin:changed', true, paint).ready.then(refresh, () => {}); } catch {}
      if (kind === 'internal') target.guppySkin = { preview: paint, restore: () => { refresh(); fetchTheme(); } };
    }
    return kind;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = { CHANNELS, pick, install, skinCss };
  else install(root, root.location);
})(typeof window !== 'undefined' ? window : globalThis);
