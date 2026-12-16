// The Storyhold top toolbar on every page except lifeline.html (which draws
// the same bar itself, with the folder-connect controls and the Standard
// Prompts switches): logo, the green Copy Primer pill,
// Objectives, The Arks, Features, Why Storyhold and the Settings menu
// (AI Context is in it).
// Its size matches lifeline.html's .topbar.
//
// Add it to a page with one tag, right before </body>:
//   <script src="assets/toolbar.js" defer></script>      (view/ and editor/: ../assets/toolbar.js)
// Everything it needs (links, styles, the primer builder) is found from the
// script's own location, so the tag is the same on the local copy and the
// published site. Keep the links and the gating in step with lifeline.html's
// <div class="toolbar">.
(function () {
  'use strict';
  var me = document.currentScript;
  if (!me || document.getElementById('sh-toolbar')) return;
  var ROOT = new URL('../', me.src).href;                 // site root, absolute
  // The red-ringed tab icon on the local copy (does nothing on the published site).
  if (!window.__STORYHOLD_LOCAL_ICON__) { var li = document.createElement('script'); li.src = ROOT + 'assets/local-icon.js'; document.head.appendChild(li); }
  var page = location.pathname.replace(/\/+$/, '');
  if (/\/(lifeline|lifeline-public|index)\.html$/.test(page) || page === '') return;

  var host = location.hostname;
  var local = location.protocol === 'file:' || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '';
  // Storyhold on the web (storyhold.net/app/): a person's own blank Storyhold,
  // run from the website and saved in their folder, so it behaves like a
  // local copy, not like the published example.
  var web = !!window.__STORYHOLD_WEB__;
  var published = !web && (!local || !!window.__ARCHIVE_DATA__);
  var SITE = web ? new URL('../', ROOT).href : ROOT;     // storyhold.net's root
  var blank = !!window.__STORYHOLD_BLANK__;
  var family = window.__STORYHOLD_FAMILY__ || null;
  // storyhold.net (the web app and its sign-in, Terms and account pages):
  // the Warm parchment scheme (Craig's own site has Navy and gold, set by
  // assets/personal-bar.js).
  if (web || host === 'storyhold.net' || host === 'www.storyhold.net') document.documentElement.classList.add('sh-public');
  var PERSON = (family && family.operator) || 'craig-colin-cline';

  var css = [
    '#sh-toolbar{position:relative;z-index:1000;display:flex;align-items:center;gap:6px 16px;flex-wrap:wrap;',
    'padding:16px 32px;border-bottom:1px solid #DCE0D9;background:linear-gradient(180deg,#fff,#FAF6EE);',
    "font-family:'Fraunces',Georgia,serif;font-size:0.82rem;font-weight:400;box-sizing:border-box;width:100%}",
    '#sh-toolbar *{box-sizing:border-box}',
    // As lifeline.html's .brand-col: the logo with the folder status under
    // it, as wide as the page's left column so the links start at its edge.
    // Always 232px, as lifeline.html, so the links start at the same place on every page.
    '#sh-toolbar .sh-brand{display:flex;flex-direction:column;align-items:flex-start;gap:5px;min-width:0}',
    '#sh-toolbar .sh-under-logo:empty{display:none}',
    '@media (min-width:901px){#sh-toolbar .sh-brand{flex:0 0 232px}}',
    '#sh-toolbar img{display:block;height:46px;width:auto;border-radius:7px}',
    '#sh-toolbar a,#sh-toolbar summary,#sh-toolbar button{font:inherit;font-weight:400;color:#1F3557;text-decoration:none;cursor:pointer}',
    // Spacing as lifeline.html's .toolbar (gap 6px 8px, links padded 2px 4px).
    '#sh-toolbar .sh-links{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}',
    '#sh-toolbar .sh-links>.sh-link,#sh-toolbar .sh-links>details>summary{padding:2px 4px}',
    '#sh-toolbar .sh-link:hover,#sh-toolbar summary:hover{text-decoration:underline;text-underline-offset:3px}',
    // Plain links and Settings: 2pt larger than the pills (as lifeline.html).
    '#sh-toolbar .sh-links>.sh-link,#sh-toolbar summary{font-size:calc(0.82rem + 2pt)}',
    // + Add Story is a plain link here; some pages style .btn-add-story as a button.
    '#sh-toolbar .sh-link.btn-add-story{display:inline-block;margin:0;background:none;border:none;border-radius:0;box-shadow:none;padding:2px 4px;color:#1F3557;font-family:inherit;font-weight:400}',
    // The page you're on: a soft gold tab with a gold underline.
    '#sh-toolbar .sh-current{background:#F1E6C8;border-radius:6px;font-weight:600;box-shadow:inset 0 -2px 0 #B08D45;text-decoration:none}',
    '#sh-toolbar .sh-panel a.sh-current{border-radius:0;box-shadow:inset 3px 0 0 #B08D45}',
    // Craig's own Storyhold (class set by assets/personal-bar.js): the Navy
    // and gold scheme, as lifeline.html. The Settings panel keeps its white card.
    '.sh-personal #sh-toolbar{background:#1F3557;border-bottom:3px solid #D4AF37}',
    '.sh-personal #sh-toolbar .sh-links>.sh-link,.sh-personal #sh-toolbar .sh-links>details>summary,.sh-personal #sh-toolbar .sh-signin,.sh-personal #sh-toolbar .sh-signin a{color:#F4EBD6}',
    '.sh-personal #sh-toolbar .sh-links>.sh-link:hover,.sh-personal #sh-toolbar .sh-links>details>summary:hover{color:#fff}',
    '.sh-personal #sh-toolbar .sh-links>.sh-current{background:#D4AF37;color:#1F3557;box-shadow:none}',
    '.sh-personal #sh-toolbar img{box-shadow:0 0 0 1px rgba(244,235,214,0.35)}',
    // The public site (storyhold.net): the Warm parchment scheme.
    '.sh-public #sh-toolbar{background:#E6D7BC;border-bottom:2px solid #B08D45}',
    '.sh-public #sh-toolbar .sh-links>.sh-link,.sh-public #sh-toolbar .sh-links>details>summary{color:#1F3557}',
    '.sh-public #sh-toolbar .sh-links>.sh-current{background:#F4EBD6;color:#1F3557;box-shadow:inset 0 -2px 0 #B08D45}',
    '#sh-toolbar .sh-pill{background:#1A7F37;color:#fff;border:0;padding:5px 14px;border-radius:14px}',
    '#sh-toolbar .sh-pill:hover{background:#146C2E;color:#fff;text-decoration:none}',
    '#sh-toolbar details{position:relative}',
    '#sh-toolbar summary{list-style:none}',
    '#sh-toolbar summary::-webkit-details-marker{display:none}',
    '#sh-toolbar .sh-panel{position:absolute;top:100%;left:0;z-index:1001;min-width:190px;margin-top:6px;padding:6px 0;',
    'background:#fff;border:1px solid #DCE0D9;border-radius:8px;box-shadow:0 6px 20px -10px rgba(31,35,40,.25)}',
    '#sh-toolbar .sh-panel a{display:block;padding:7px 16px;white-space:nowrap}',
    '#sh-toolbar .sh-panel a:hover{background:#EAD7C3}',
    // The bar carries the logo, so a page's own logo in its header is dropped.
    '#sh-toolbar ~ * .topbar .brand,#sh-toolbar ~ .topbar .brand{display:none}',
    // The folder status lives only here, under the logo: the bar shows its
    // own line and every page's own "✓ Connected to …" (.connected) is hidden.
    '#sh-toolbar .sh-conn{font-family:Inter,system-ui,sans-serif;font-size:0.76rem;color:#1A7F37;white-space:nowrap}',
    '.connected{display:none !important}',
    // Top-aligned with the logo, as lifeline.html's top bar.
    '#sh-toolbar .sh-signin{margin-left:auto;padding:2px 4px;font-size:calc(0.82rem + 2pt);font-weight:700;align-self:flex-start}',
    // My Storyhold, when shown, sits just before Sign in at the right.
    '#sh-toolbar .sh-mine+.sh-signin{margin-left:0}',
    '#sh-toolbar .sh-mine{color:#1A7F37}',
    '@media (max-width:900px){#sh-toolbar{padding:10px 16px}}',
    '@media print{#sh-toolbar{display:none}}'
  ].join('');
  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  function a(href, text, cls) {
    var el = document.createElement('a');
    el.href = href; el.textContent = text; el.className = cls || 'sh-link';
    return el;
  }

  var bar = document.createElement('div');
  bar.id = 'sh-toolbar';
  bar.setAttribute('role', 'navigation');
  bar.setAttribute('aria-label', 'Storyhold');

  var logo = document.createElement('a');
  logo.href = ROOT + (published ? 'index.html' : 'lifeline.html');
  logo.title = 'Storyhold home';
  var img = document.createElement('img');
  img.src = ROOT + 'assets/storyhold-logo-dark-small.jpg';
  img.alt = 'Storyhold';
  logo.appendChild(img);
  var brand = document.createElement('div');
  brand.className = 'sh-brand';
  var under = document.createElement('div');
  under.className = 'sh-under-logo';
  brand.appendChild(logo);
  brand.appendChild(under);
  bar.appendChild(brand);

  var links = document.createElement('div');
  links.className = 'sh-links';

  // Copy Primer: the owner's primer, built from ai-context/ when clicked
  // (locally), or the interview prompt that helps a visitor make their own
  // (published). A family copy has no primer of its moderator's yet, so it
  // copies the interview too.
  var interview = published || !!family;
  var pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'sh-pill';
  var pillText = published ? 'Build Your Primer' : 'Copy Primer';
  pill.textContent = pillText;
  pill.title = published
    ? 'Copy an interview prompt: paste it into a new AI chat and it helps you build your own AI Primer'
    : family
      ? 'You don\u2019t have a Primer yet. This copies an interview: paste it into a new AI chat and it helps you write one'
      : 'Copy the Storyhold AI Primer, then paste it into a new AI chat';
  function loadOnce(src) {
    if (document.querySelector('script[data-sh-src="' + src + '"]')) return Promise.resolve();
    return new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = src; s.dataset.shSrc = src;
      s.onload = ok; s.onerror = function () { fail(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  pill.addEventListener('click', function () {
    var job = interview
      ? fetch(ROOT + 'kit-interview-prompt.txt', { cache: 'no-store' }).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          return r.text();
        })
      : loadOnce(ROOT + 'assets/kit-owner.js').then(function () { return loadOnce(ROOT + 'assets/ai-kit.js'); })
          .then(function () { return window.StoryholdKit.buildOwnerKit(ROOT); });
    job.then(function (text) {
      return window.StoryholdKit && window.StoryholdKit.copyText
        ? window.StoryholdKit.copyText(text)
        : navigator.clipboard.writeText(text).then(function () { return true; }, function () {
            // As lifeline.html does when the clipboard says no.
            var ta = document.createElement('textarea');
            ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
            document.body.appendChild(ta); ta.select();
            var done = document.execCommand('copy');
            ta.remove();
            return done;
          });
    }).then(function (ok) {
      pill.textContent = ok === false ? 'Could not copy' : family ? '✓ Copied: paste it into an AI chat' : '✓ Copied';
    }).catch(function (e) {
      console.error('Could not copy the AI Primer', e);
      pill.textContent = 'Could not copy';
    }).then(function () {
      setTimeout(function () { pill.textContent = pillText; }, family ? 4000 : 2500);
    });
  });
  links.appendChild(pill);

  // No "+ Add Story" in the top menu (Dec 2026): stories are added with the
  // + next to Stories in lifeline.html's left rail (a person's page has its own).

  // Objectives: one card per project (view/objectives.html). Craig's copy and
  // the published site (as an example); not a blank Storyhold or a family copy.
  // Begin Here, Objectives and The Arks are on every Storyhold, the public
  // web app and customer copies included (Dec 2026); Objectives starts empty
  // there and is saved in the person's own folder.
  links.appendChild(a(ROOT + 'features.html', 'Begin Here'));
  if (!family) links.appendChild(a(ROOT + 'view/objectives.html', 'Objectives'));
  // Why Storyhold: the four pillars and research findings, in a popup
  // (assets/why-storyhold.js, loaded on first click).
  var why = a('#', 'Why Storyhold');
  why.addEventListener('click', function (e) {
    e.preventDefault();
    loadOnce(ROOT + 'assets/why-storyhold.js?v=16').then(function () { window.StoryholdWhy.open(); });
  });
  links.appendChild(why);
  // The Arks sits just before Settings.
  links.appendChild(a(ROOT + 'view/arks.html', 'The Arks'));

  var items = [];
  // My Account (account.html): on storyhold.net, where accounts live.
  if (document.documentElement.classList.contains('sh-public')) items.push(['My Account', SITE + 'account.html']);
  // AI Context: the primer, goals and intentions an AI reads. Local only.
  if (!published) items.push(['AI Context', ROOT + 'view/ai-context.html']);
  // Photos (view/photos.html): every picture in photos/. Local only.
  if (!published) items.push(['Photos', ROOT + 'view/photos.html']);
  // Aims, Goals and Export a Story were on the old index.html menu.
  if (!published && !blank) {
    items.push(['Aims', ROOT + 'view/aims.html']);
    items.push(['Goals', ROOT + 'view/goals.html']);
    items.push(['Export a Story', ROOT + 'editor/export-story.html']);
  }
  // Not on the public site (storyhold.net): that's for Craig's own Storyhold.
  if (!blank && !document.documentElement.classList.contains('sh-public')) items.push(['Send Craig a Story', ROOT + 'contribute.html']);
  if (!published) items.push(['Import/Export', ROOT + 'lifeline.html?open=holding']);
  if (!blank && !published) {
    items.push(['Contributions', ROOT + 'editor/contributions.html']);
    items.push(['Visibility', ROOT + 'editor/visibility.html']);
  }
  if (items.length) {
    var nameItem = !published;
    var d = document.createElement('details');
    var sum = document.createElement('summary');
    sum.textContent = 'Settings ▾';
    var panel = document.createElement('div');
    panel.className = 'sh-panel';
    items.forEach(function (it) { panel.appendChild(a(it[1], it[0], '')); });
    if (nameItem && !(window.StoryholdOperators && window.StoryholdOperators.enabled())) {
      // The name saved with each change (edited_by in assets/records.js).
      var nameLink = a('#', 'Your Name for Edits', '');
      nameLink.addEventListener('click', function (e) {
        e.preventDefault();
        d.open = false;
        loadOnce(ROOT + 'assets/records.js').then(function () { window.StoryholdRecords.changeEditorName(); });
      });
      panel.appendChild(nameLink);
    }
    d.appendChild(sum); d.appendChild(panel);
    links.appendChild(d);
    document.addEventListener('click', function (e) { if (!d.contains(e.target)) d.open = false; });
  }
  // Sign in (signin.html, Netlify Identity): storyhold.net only, since the
  // local copy has no Identity service. Last on the bar, after Settings.
  // Shows "Signed in ✓" while the visitor's sign-in cookie (nf_jwt) is set.
  // On its own at the right end of the bar, in bold (after the links, not among them).
  var signedIn = /(^|;\s*)nf_jwt=/.test(document.cookie);
  // The status itself (assets/account-status.js): signed in, a green dot
  // and the name (opens account.html) and a Sign out button; signed out, a
  // bold Sign in.
  // The Beta Testing stamp (assets/beta-stamp.js), on every page.
  loadOnce(ROOT + 'assets/beta-stamp.js?v=2').catch(function () { /* no stamp */ });
  // Portrait videos shown whole, in their own tall shape (assets/media-fit.js).
  loadOnce(ROOT + 'assets/media-fit.js').catch(function () { /* stays 16:9 */ });
  var signinLink = null;
  // No sign-in on Craig's own site (craig.storyhold.net): that's storyhold.net's.
  if (!local && !/^craig[.-]/.test(host)) {
    signinLink = document.createElement('span');
    signinLink.className = 'sh-signin';
    signinLink.setAttribute('data-sh-account', '');
    loadOnce(ROOT + 'assets/account-status.js?v=2').then(function () { window.StoryholdAccount.mountAll(); });
  }
  // Signed in on the published site: their own Storyhold, the web app at
  // storyhold.net's root (it was storyhold.net/app/ before the Dec 2026 swap).
  var myLink = (!local && !web && signedIn) ? a(SITE, 'My Storyhold', 'sh-link sh-signin sh-mine') : null;

  // The page you're on stays highlighted: its link, or Settings when the page
  // is one of the Settings items.
  function samePage(href) {
    try { var u = new URL(href, location.href); return u.pathname.replace(/\/index\.html$/, '/') === location.pathname.replace(/\/index\.html$/, '/'); }
    catch (e) { return false; }
  }
  Array.prototype.forEach.call(links.querySelectorAll(':scope > a.sh-link'), function (el) {
    if (el.getAttribute('href') !== '#' && samePage(el.href)) { el.classList.add('sh-current'); el.setAttribute('aria-current', 'page'); }
  });
  var setSum = links.querySelector(':scope > details > summary');
  if (setSum && Array.prototype.some.call(links.querySelectorAll('.sh-panel a'), function (el) {
    if (el.getAttribute('href') !== '#' && samePage(el.href)) { el.classList.add('sh-current'); el.setAttribute('aria-current', 'page'); return true; }
    return false;
  })) setSum.classList.add('sh-current');

  bar.appendChild(links);
  if (myLink) bar.appendChild(myLink);
  if (signinLink) bar.appendChild(signinLink);
  document.body.insertBefore(bar, document.body.firstChild);

  // Edge to edge at the very top, as on lifeline.html, whatever margin or
  // padding the page gives its body.
  function bleed() {
    var cs = getComputedStyle(document.body);
    var r = document.body.getBoundingClientRect();
    var top = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth) + (r.top + window.scrollY);
    bar.style.marginTop = top ? -top + 'px' : '';
    bar.style.marginBottom = top ? top + 'px' : '';
    bar.style.marginLeft = -(r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)) + 'px';
    bar.style.width = document.documentElement.clientWidth + 'px';
    bar.style.maxWidth = 'none';
  }
  bleed();
  window.addEventListener('resize', bleed);
  window.addEventListener('load', bleed);

  // Viewing only / Log in to edit at the right, as on lifeline.html: pages
  // that don't load assets/operators.js themselves get it here. (It stays
  // off where there is no operators.json.)
  if (!published && !window.StoryholdOperators) loadOnce(ROOT + 'assets/operators.js?v=7').catch(function () {});

  // "✓ Connected to <folder>" under the logo, on every local page. Every page
  // remembers the same folder (IndexedDB forebears-fs / handles / root), so
  // the bar checks it itself; when a page connects later, its own (hidden)
  // .connected line appearing is the signal to check again.
  var conn = document.createElement('span');
  conn.className = 'sh-conn';
  conn.style.display = 'none';
  under.appendChild(conn);
  function showConn(name) {
    conn.textContent = name ? '✓ Connected to ' + name : '';
    conn.style.display = name ? '' : 'none';
    tidyUnder();
  }
  // No empty gap under the logo: the slot shows only when something in it does.
  function tidyUnder() {
    under.style.display = '';
    var shown = [].some.call(under.children, function (c) { return c.offsetHeight > 0; });
    under.style.display = shown ? '' : 'none';
  }
  function checkFolder() {
    if (published || !window.indexedDB) return;
    try {
      var req = indexedDB.open('forebears-fs', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('handles'); };
      req.onsuccess = function () {
        try {
          var get = req.result.transaction('handles', 'readonly').objectStore('handles').get('root');
          get.onsuccess = function () {
            var h = get.result;
            if (!h || !h.queryPermission) return showConn('');
            h.queryPermission({ mode: 'readwrite' }).then(function (perm) {
              showConn(perm === 'granted' ? h.name : '');
            }, function () { showConn(''); });
          };
        } catch (e) { /* no store yet */ }
      };
    } catch (e) { /* IndexedDB unavailable */ }
  }
  checkFolder();
  var seenConnected = false, tidyQueued = false;
  new MutationObserver(function () {
    var now = !!document.querySelector('.connected');
    if (now !== seenConnected) { seenConnected = now; checkFolder(); }
    if (!tidyQueued) { tidyQueued = true; requestAnimationFrame(function () { tidyQueued = false; tidyUnder(); }); }
  }).observe(document.body, { childList: true, subtree: true });

  // A page's folder status (marked data-sh-under-logo) goes under the logo,
  // as on lifeline.html; html.sh-merged then lets the page hide the header
  // row it came from. Pages render it late, so watch for it.
  function placeUnderLogo() {
    var el = document.querySelector('[data-sh-under-logo]:not(.sh-under-logo *)');
    if (!el) return;
    under.appendChild(el);
    document.documentElement.classList.add('sh-merged');
  }
  placeUnderLogo();
  new MutationObserver(placeUnderLogo).observe(document.body, { childList: true, subtree: true });
})();
