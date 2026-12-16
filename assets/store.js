// Where a Storyhold's AI Context files are kept, for the pages that write
// them (Aims, Goals, Objectives). One of:
//
//   folder   a Storyhold folder on this computer (Chrome and Edge), the
//            handle every page remembers in IndexedDB "forebears-fs".
//            Craig's own copy works exactly this way, as before.
//   browser  inside this browser, in IndexedDB "storyhold-files" (every
//            browser, phones included). Nothing leaves the device. Download
//            a backup to keep a copy or move it to another browser.
//   none     not chosen yet, or a remembered folder that needs a click to
//            reopen (pending).
//
//   await StoryholdStore.ready                 the mode is known
//   StoryholdStore.read('ai-context/x.md')     text, or null if missing
//   StoryholdStore.write(path, text)           (call ensureWritable first in a click)
//   StoryholdStore.ensureWritable()            opens/reopens a folder or switches
//                                              to this browser; needs a click
//   StoryholdStore.mountBar(el, { onChange })  status line and buttons
//   StoryholdStore.backup() / restore(file)    one .zip of the ai-context files
//
// See plans/web-intentions-app.md (Phase 1).
(function () {
  'use strict';
  if (window.StoryholdStore) return;
  var me = document.currentScript;
  var ROOT = me ? new URL('../', me.src).href : '../';

  var host = location.hostname;
  var LOCAL = location.protocol === 'file:' || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '';
  var MODE_KEY = 'storyhold-store-mode';          // 'browser' once chosen
  var BACKUP_KEY = 'storyhold-last-backup';       // ISO date of the last download
  var CHANGED_KEY = 'storyhold-changed-since-backup';
  // Files a folder backup carries. A browser backup carries every file kept.
  var KNOWN = ['ai-context/intentions.md', 'ai-context/goals.md', 'ai-context/primer.md', 'ai-context/objectives.json'];
  var SAFE = /^ai-context\/[A-Za-z0-9][A-Za-z0-9._-]*\.(md|json|txt)$/;

  var S = { mode: 'none', pending: false, name: '', canFolder: 'showDirectoryPicker' in window, canBrowser: 'indexedDB' in window };
  var root = null, pendingHandle = null;
  var bars = [];

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* private mode */ } }

  // ---- IndexedDB ----
  function openDb(name, store) {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(name, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(store); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idb(name, store, mode, fn) {
    return openDb(name, store).then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(store, mode), r = fn(tx.objectStore(store));
        tx.oncomplete = function () { db.close(); resolve(r && r.result); };
        tx.onerror = function () { db.close(); reject(tx.error); };
      });
    });
  }
  var handles = function (mode, fn) { return idb('forebears-fs', 'handles', mode, fn); };
  var files = function (mode, fn) { return idb('storyhold-files', 'files', mode, fn); };

  // ---- folder ----
  async function usable(h) {
    try { for await (var x of h.keys()) { void x; break; } return true; } catch (e) { return false; }
  }
  async function dirFor(path, create) {
    var parts = path.split('/'), d = root;
    for (var i = 0; i < parts.length - 1; i++) d = await d.getDirectoryHandle(parts[i], { create: !!create });
    return { dir: d, file: parts[parts.length - 1] };
  }
  function useFolder(h) {
    root = h; pendingHandle = null;
    S.mode = 'folder'; S.pending = false; S.name = h.name;
    lsSet(MODE_KEY, null);
  }

  // ---- reading and writing ----
  S.read = async function (path) {
    if (S.mode === 'folder') {
      try {
        var at = await dirFor(path, false);
        return await (await (await at.dir.getFileHandle(at.file)).getFile()).text();
      } catch (e) { if (e && (e.name === 'NotFoundError' || e.name === 'TypeError')) return null; throw e; }
    }
    if (S.mode === 'browser') {
      var rec = await files('readonly', function (s) { return s.get(path); });
      return rec ? rec.text : null;
    }
    return null;
  };
  S.write = async function (path, text) {
    if (S.mode === 'folder') {
      if (await root.queryPermission({ mode: 'readwrite' }) !== 'granted' &&
          await root.requestPermission({ mode: 'readwrite' }) !== 'granted') {
        throw new Error('The browser did not allow saving to that folder.');
      }
      var at = await dirFor(path, true);
      var w = await (await at.dir.getFileHandle(at.file, { create: true })).createWritable();
      await w.write(text); await w.close();
      return;
    }
    if (S.mode === 'browser') {
      // A copy with logins (assets/operators.js) saves only for someone
      // logged in, as folder writes do. The published site has no logins.
      var ops = window.StoryholdOperators;
      if (ops && ops.enabled && ops.enabled() && !ops.current()) throw new Error('Log in to make changes. Nothing was saved.');
      await files('readwrite', function (s) { return s.put({ text: String(text), at: new Date().toISOString() }, path); });
      lsSet(CHANGED_KEY, '1');
      refreshBars();
      return;
    }
    throw new Error('Choose where to keep your Storyhold first.');
  };
  S.list = async function () {
    if (S.mode === 'browser') return (await files('readonly', function (s) { return s.getAllKeys(); })) || [];
    if (S.mode === 'folder') {
      var out = [];
      for (var i = 0; i < KNOWN.length; i++) if (await S.read(KNOWN[i]) != null) out.push(KNOWN[i]);
      return out;
    }
    return [];
  };

  // ---- choosing where ----
  S.connectFolder = async function () {
    if (pendingHandle) {
      var perm = await pendingHandle.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted' && await usable(pendingHandle)) { useFolder(pendingHandle); refreshBars(); return; }
      pendingHandle = null; S.pending = false;
    }
    if (!S.canFolder) throw new Error('This browser can’t open a folder. Keep your Storyhold in this browser instead.');
    var h = await window.showDirectoryPicker({ mode: 'readwrite' });
    try { await handles('readwrite', function (s) { return s.put(h, 'root'); }); } catch (e) { console.warn('Could not remember the folder', e); }
    useFolder(h); refreshBars();
  };
  S.useBrowser = async function () {
    if (!S.canBrowser) throw new Error('This browser can’t keep files.');
    root = null;
    S.mode = 'browser'; S.pending = false; S.name = '';
    lsSet(MODE_KEY, 'browser');
    // Ask the browser not to clear this site's storage when space runs low.
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* not offered */ }
    refreshBars();
  };
  // From a click: make sure there is somewhere to save.
  S.ensureWritable = async function () {
    if (S.mode === 'folder' || S.mode === 'browser') return;
    if (S.pending || S.canFolder) return S.connectFolder();
    return S.useBrowser();
  };

  // ---- backup ----
  function loadJsZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    return new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = ROOT + 'assets/vendor/jszip.min.js';
      s.onload = function () { ok(window.JSZip); };
      s.onerror = function () { fail(new Error('Could not load the zip tool.')); };
      document.head.appendChild(s);
    });
  }
  S.lastBackup = function () { return lsGet(BACKUP_KEY); };
  S.changedSinceBackup = function () { return lsGet(CHANGED_KEY) === '1'; };
  // The backup .zip itself: { blob, name, count, made }.
  S.makeBackup = async function () {
    var JSZip = await loadJsZip(), zip = new JSZip();
    var paths = (await S.list()).filter(function (p) { return SAFE.test(p); });
    if (!paths.length) throw new Error('There is nothing to back up yet.');
    for (var i = 0; i < paths.length; i++) zip.file(paths[i], await S.read(paths[i]));
    var made = new Date();
    zip.file('storyhold-backup.json', JSON.stringify({ format: 1, made: made.toISOString(), files: paths }, null, 2) + '\n');
    var blob = await zip.generateAsync({ type: 'blob' });
    return { blob: blob, name: 'storyhold-backup-' + made.toLocaleDateString('en-CA') + '.zip', count: paths.length, made: made };
  };
  // Save the backup to the person's Downloads.
  S.backup = async function () {
    var b = await S.makeBackup(), made = b.made, paths = { length: b.count };
    var a = document.createElement('a');
    a.href = URL.createObjectURL(b.blob);
    a.download = b.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    lsSet(BACKUP_KEY, made.toISOString()); lsSet(CHANGED_KEY, null);
    refreshBars();
    return paths.length;
  };
  // Read a backup .zip. Only ai-context text files are taken. Files that
  // would change are listed first, and nothing is written unless confirmed.
  S.restore = async function (file) {
    var JSZip = await loadJsZip();
    var zip = await JSZip.loadAsync(file);
    var found = [];
    zip.forEach(function (rel, entry) {
      if (entry.dir) return;
      var p = rel.replace(/^[^/]+\/(?=ai-context\/)/, '');   // a zip with one outer folder
      if (SAFE.test(p)) found.push({ path: p, entry: entry });
    });
    if (!found.length) throw new Error('That file is not a Storyhold backup (no ai-context files in it).');
    var changing = [];
    for (var i = 0; i < found.length; i++) {
      found[i].text = await found[i].entry.async('string');
      var now = await S.read(found[i].path);
      if (now != null && now !== found[i].text) changing.push(found[i].path.replace('ai-context/', ''));
    }
    if (changing.length && !window.confirm('Loading this backup replaces ' + changing.join(', ') + ' with the backup’s version. Continue?')) return 0;
    for (var j = 0; j < found.length; j++) await S.write(found[j].path, found[j].text);
    return found.length;
  };

  // ---- status line ----
  var CSS = '.shs{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;font-size:.85rem;line-height:1.4}' +
    '.shs button{font:inherit;font-size:.8rem;padding:5px 12px;border-radius:6px;border:1px solid #C9B98F;background:#FBF8F2;color:#1F3557;cursor:pointer}' +
    '.shs button:hover{background:#fff;border-color:#A6CDFB}' +
    '.shs .shs-ok{color:#2F6B4F}.shs .shs-warn{color:#A4360A;font-weight:600}.shs .shs-dim{color:#6B7280}' +
    '.shs input[type=file]{display:none}';
  function fmt(iso) {
    try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch (e) { return iso; }
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function draw(bar) {
    var el = bar.el, msg = bar.msg || '', h = '';
    if (S.mode === 'folder') {
      // The top bar shows "✓ Connected to …" under the logo (assets/toolbar.js).
      h = '<span class="connected">✓ Connected to ' + esc(S.name) + '</span>';
    } else if (S.mode === 'browser') {
      var last = S.lastBackup();
      h = '<span class="shs-ok">✓ Kept in this browser</span>' +
        '<span class="' + (S.changedSinceBackup() ? 'shs-warn' : 'shs-dim') + '">' +
        (last ? 'Last backup ' + esc(fmt(last)) + (S.changedSinceBackup() ? ', changes since' : '') : 'No backup yet') + '</span>' +
        '<button type="button" data-a="backup">Download backup</button>' +
        '<button type="button" data-a="restore">Load a backup</button><input type="file" accept=".zip,application/zip">' +
        (S.canFolder && LOCAL ? '<button type="button" data-a="folder">Use a folder instead</button>' : '');
    } else {
      h = (S.canFolder ? '<button type="button" data-a="folder">' + (S.pending ? 'Reconnect Storyhold folder' : 'Connect your Storyhold folder') + '</button>' : '') +
        (S.canBrowser && !S.pending ? '<button type="button" data-a="browser">Keep it in this browser</button>' : '');
    }
    el.className = (el.className.replace(/\bshs\b/g, '').trim() + ' shs').trim();
    el.innerHTML = h + (msg ? '<span class="' + (bar.bad ? 'shs-warn' : 'shs-ok') + '">' + esc(msg) + '</span>' : '');
    var say = function (text, bad) { bar.msg = text; bar.bad = !!bad; draw(bar); };
    var act = function (p, after) {
      p.then(function (r) { bar.msg = ''; if (after) after(r); draw(bar); if (bar.onChange) bar.onChange(S.mode); })
       .catch(function (e) { if (e && e.name === 'AbortError') return; console.error(e); say(e.message || String(e), true); });
    };
    el.querySelectorAll('button[data-a]').forEach(function (b) {
      b.onclick = function () {
        var a = b.getAttribute('data-a');
        if (a === 'folder') act(S.connectFolder());
        else if (a === 'browser') act(S.useBrowser());
        else if (a === 'backup') S.backup().then(function (n) { say('✓ Backup downloaded (' + n + ' file' + (n === 1 ? '' : 's') + ').'); }, function (e) { say(e.message, true); });
        else if (a === 'restore') el.querySelector('input[type=file]').click();
      };
    });
    var input = el.querySelector('input[type=file]');
    if (input) input.onchange = function () {
      var f = input.files && input.files[0];
      if (!f) return;
      act(S.restore(f), function (n) { bar.msg = n ? '✓ Loaded ' + n + ' file' + (n === 1 ? '' : 's') + ' from the backup.' : ''; });
    };
  }
  function refreshBars() { bars.forEach(draw); }
  S.mountBar = function (el, opts) {
    if (!document.getElementById('shs-css')) {
      var st = document.createElement('style'); st.id = 'shs-css'; st.textContent = CSS; document.head.appendChild(st);
    }
    var bar = { el: el, onChange: opts && opts.onChange };
    bars.push(bar);
    S.ready.then(function () { draw(bar); });
    return bar;
  };

  // ---- start: decide the mode ----
  S.ready = (async function () {
    if (lsGet(MODE_KEY) === 'browser' && S.canBrowser) { S.mode = 'browser'; return S.mode; }
    try {
      var h = await handles('readonly', function (s) { return s.get('root'); });
      if (h) {
        if (await h.queryPermission({ mode: 'readwrite' }) === 'granted' && await usable(h)) { useFolder(h); return S.mode; }
        pendingHandle = h; S.pending = true; S.name = h.name;
        return S.mode;
      }
    } catch (e) { /* no folder access in this browser */ }
    // On the published site, with no folder in play, keep it in the browser.
    if (!LOCAL && S.canBrowser) { S.mode = 'browser'; lsSet(MODE_KEY, 'browser'); }
    return S.mode;
  })();

  window.StoryholdStore = S;
})();
