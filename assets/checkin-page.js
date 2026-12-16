// The Aims and Goals pages (view/aims.html, view/goals.html; <body
// data-checkin="aims|goals">): show the file from the connected Storyhold
// folder, copy the interview prompt, take the AI's summary back, let the
// person review it, and append it (assets/checkin.js). Reads and writes go
// through assets/store.js: the Storyhold folder every page remembers, or,
// without one, this browser.
(function () {
  'use strict';
  var C = window.StoryholdCheckin;
  var KIND = document.body.getAttribute('data-checkin');
  var K = C.KINDS[KIND];
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };

  // ---- where the file is kept: assets/store.js (a folder, or this browser) ----
  var S = window.StoryholdStore;
  S.mountBar($('ck-connect'), { onChange: function () { load(); } });
  var readFile = function () { return S.read(K.file); };
  var writeFile = function (text) { return S.write(K.file, text); };
  async function load() {
    var box = $('ck-current');
    if (S.mode === 'none') {
      box.innerHTML = '<p class="ck-empty">Connect your Storyhold folder' + (S.pending ? '' : ', or keep your Storyhold in this browser,') + ' to see your ' + esc(K.title) + '.</p>';
      return;
    }
    try {
      // A file with dated entries, or free-form writing of its own, is shown;
      // the untouched Blank template (headings and rules only) is not.
      var raw = await readFile();
      var md = C.forDisplay(raw);
      var hasLog = /^## Log\b/m.test(raw || '');
      var worth = C.entries(raw).length || (!hasLog && md.replace(/^#.*$/gm, '').trim());
      box.innerHTML = worth
        ? window.ForebearsMarkdown.renderMarkdown(md)
        : '<p class="ck-empty">Nothing here yet. Start the interview below: a few minutes with any AI is enough.</p>';
    } catch (e) { box.innerHTML = '<p class="err">Could not read ' + esc(K.file) + ': ' + esc(e.message) + '</p>'; }
  }

  // ---- copy the prompt ----
  function copy(text) {
    return navigator.clipboard.writeText(text).then(function () { return true; }, function () {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var ok = document.execCommand('copy'); ta.remove(); return ok;
    });
  }
  $('ck-prompt-text').textContent = C.prompt(KIND);
  $('ck-copy').onclick = function () {
    var b = $('ck-copy'), label = b.textContent;
    copy(C.prompt(KIND)).then(function (ok) {
      b.textContent = ok ? '✓ Copied: paste it into a new AI chat' : 'Could not copy. Open "See the prompt" and copy it by hand.';
      setTimeout(function () { b.textContent = label; }, 4000);
    });
  };

  // ---- paste back, review, save ----
  var reviewed = [];
  function readReview() {
    return reviewed.map(function (_, i) {
      var item = { title: $('ck-t-' + i).value, values: {} };
      K.fields.forEach(function (f) { item.values[f.key] = $('ck-' + f.key + '-' + i).value; });
      return item;
    });
  }
  $('ck-review').onclick = function () {
    $('ck-msg').innerHTML = '';
    var got = C.parse(KIND, $('ck-paste').value);
    if (got.problem) { $('ck-msg').innerHTML = '<p class="err">' + esc(got.problem) + '</p>'; return; }
    reviewed = got;
    $('ck-fields').innerHTML = got.map(function (item, i) {
      return '<div class="ck-entry"><div class="ck-field"><label for="ck-t-' + i + '">Title</label><input id="ck-t-' + i + '" value="' + esc(item.title) + '"></div>' +
        K.fields.map(function (f, j) {
          return '<div class="ck-field"><label for="ck-' + f.key + '-' + i + '">' + esc(f.label) + (j ? ' (optional)' : '') + '</label>' +
            '<input id="ck-' + f.key + '-' + i + '" value="' + esc(item.values[f.key] || '') + '"></div>';
        }).join('') + '</div>';
    }).join('');
    $('ck-save-card').hidden = false;
    $('ck-save-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  $('ck-save').onclick = async function () {
    var b = $('ck-save'); b.disabled = true; $('ck-msg-save').innerHTML = '';
    try {
      await S.ensureWritable();
      var today = new Date().toLocaleDateString('en-CA');
      var texts = readReview().map(function (item) { return C.entry(KIND, item, today); });
      await writeFile(C.add(KIND, await readFile(), texts));
      $('ck-msg-save').innerHTML = '<p class="ok">✓ Added ' + texts.length + ' dated ' + (texts.length === 1 ? 'entry' : 'entries') + ' to ' + esc(K.file) + '. Your AI Primer includes it.</p>';
      $('ck-paste').value = ''; $('ck-fields').innerHTML = ''; reviewed = [];
      $('ck-save-card').hidden = true;
      $('ck-msg').innerHTML = $('ck-msg-save').innerHTML;
      await load();
      $('ck-current').parentElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      if (e.name !== 'AbortError') $('ck-msg-save').innerHTML = '<p class="err">Nothing was saved: ' + esc(e.message) + '</p>';
    } finally { b.disabled = false; }
  };

  S.ready.then(load);
})();
