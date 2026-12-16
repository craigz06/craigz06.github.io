// AI Primer builder: primer + intentions + goals -> one text to paste into an
// AI chat. Shared by the site build (generate-archive.js, under Node) and
// the "Copy … AI Primer" buttons (in the browser), so a copied kit is always
// built from the current files at the moment of the click and is exactly
// what a build would write. Nothing here reads files itself: callers pass
// the source text and records in.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StoryholdKit = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KIT_PARTS = ['primer.txt', 'intentions.txt', 'goals.txt'];

  function parseStartYear(years) {
    if (!years) return Infinity;
    const m = String(years).match(/(\d{4})/);
    return m ? parseInt(m[1], 10) : Infinity;
  }

  // Markdown -> plain text: keeps every word, drops the markup. A link keeps
  // its text and, when different, its URL in parentheses.
  function markdownToPlainText(md) {
    return String(md || '')
      .replace(/\r\n?/g, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
      .replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (m, alt) => alt)
      .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (m, text, url) => (text === url ? url : `${text} (${url})`))
      .replace(/([^\n])\n([ \t]{0,3}#{1,6}[ \t])/g, '$1\n\n$2')
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
      .replace(/^\s{0,3}>\s?/gm, '')
      .replace(/^\s*([-*_])(\s*\1){2,}\s*$/gm, '')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/(^|[\s(])[*_]([^*_\n]+?)[*_](?=[\s).,;:!?]|$)/gm, '$1$2')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // goals.md: a leading "## Title" line is the title. Returned as a
  // one-item list so callers can map over it.
  function parseGoals(goalsMd) {
    if (goalsMd == null) return [];
    let md = String(goalsMd).replace(/^\s+/, '');
    let title = 'Goals';
    const m = md.match(/^## (.+)\n/);
    if (m) { title = m[1].trim(); md = md.slice(m[0].length).replace(/^\s+/, ''); }
    return [{ id: 'goals', title, markdown: md.trimEnd() + '\n' }];
  }

  // Image links inside ai-context/*.md are relative (images/<file>); the primer
  // points them at the published site when there is one.
  function imageLinks(md, siteOrigin) {
    md = String(md || '');
    return siteOrigin ? md.replace(/\]\(images\//g, `](${siteOrigin}/ai-context/images/`) : md;
  }

  // ---- Book layer (only when an ai-context/book-analysis.json exists) ----
  function bookRealNames(t) {
    return String(t || '').replace(/Likit School/g, 'Lovett School').replace(/Eastside (Public )?High/g, 'Northside High').replace(/\bACD\b/g, 'ADC');
  }
  function bookSourceLine(book) {
    const src = book.source || {};
    return `${src.title || 'Crossing Peachtree Creek'}, ${src.chapters_read} chapters, ${Number(src.words_read).toLocaleString('en-US')} words, ${src.coverage === 'all chapters, read in full' ? 'read in full' : (src.coverage || '')}.`;
  }
  function bookCoreMd(book) {
    if (!book) return '';
    const confirmed = (book.attributes || []).filter(a => a.confirmed === true && !a.rejected);
    return '## Who he is, from the book\n\n'
      + `From his autobiographical book ${bookSourceLine(book)}\n\n`
      + '### Maxims (what others said to him; quotations, not conclusions)\n\n'
      + (book.maxims || []).map(m => `- "${m.text}" (${m.said_by}; chapter "${m.chapter}")`).join('\n')
      + '\n\n### Confirmed attributes\n\n'
      + (confirmed.length ? confirmed.map(a => `- **${bookRealNames(a.label)}**: ${bookRealNames(a.summary)}`).join('\n') : 'No attributes confirmed yet.');
  }

  // The Primer's {{goals}}, {{bio}} and {{book}} lines are filled in when
  // the primer is built, so the Primer never goes stale:
  //   {{goals}} the first section of each Goal (images dropped)
  //   {{bio}}   name, occupation, biography and eras from the person record
  //   {{book}}  the book's core tier (bookCoreMd)
  // opts: { goals, person, eras, book, bioFallbackName }
  function expandPrimer(md, opts) {
    if (!/\{\{(goals|bio|book)\}\}/.test(md)) return md;
    opts = opts || {};
    const goalsMd = (opts.goals || []).map(g => {
      const sections = String(g.markdown || '').split(/\n(?=## )/);
      const first = sections[0].replace(/^## .*\n/, '').replace(/^!\[[^\]]*\]\([^)]*\)\s*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
      return `### ${g.title || g.id}\n\n${first}\n\nFull text: goals.txt, included in this kit.`;
    }).join('\n\n');
    const person = opts.person || {};
    const eras = (opts.eras || []).filter(Boolean).slice()
      .sort((a, b) => parseStartYear(a.years) - parseStartYear(b.years));
    const bioMd = `**${person.name || opts.bioFallbackName || ''}**` + (person.occupation ? ` — ${person.occupation}` : '')
      + (person.biography ? '\n\n' + person.biography : '')
      + '\n\nEras:\n\n' + eras.map(e => '- ' + (e.years ? `${e.title || e.id} (${e.years})` : (e.title || e.id))).join('\n');
    const bookMd = bookCoreMd(opts.book).replace(/^(#+) /gm, '#$1 ');
    return md.replace(/^\{\{goals\}\}$/m, () => goalsMd).replace(/^\{\{bio\}\}$/m, () => bioMd).replace(/^\{\{book\}\}$/m, () => bookMd);
  }

  // Every kit file, keyed by the filename the build writes, plus `kit`
  // (the one-file primer: primer, intentions and goals as plain text).
  // src: {
  //   ownerName      the owner's full name, used in the file headers
  //   primerMd       ai-context/primer.md   (null/'' = empty)
  //   intentionsMd   ai-context/intentions.md (null = file missing)
  //   goalsMd        ai-context/goals.md    (null = file missing)
  //   person, eras, book, bioFallbackName, siteOrigin
  // }
  // Custom prompts: ai-context/prompts/*.md, listed in prompts/index.json.
  // Each file may start with a "---" header (name:, include:). include: false
  // keeps a prompt on disk but out of the primer. items: [{ file, md }]
  function parsePrompts(items) {
    return (items || []).map(it => {
      let md = String(it.md || '').replace(/\r\n?/g, '\n');
      const meta = {};
      const m = md.match(/^---\n([\s\S]*?)\n---\n?/);
      if (m) {
        md = md.slice(m[0].length);
        m[1].split('\n').forEach(l => { const kv = l.match(/^(\w+):\s*(.*)$/); if (kv) meta[kv[1]] = kv[2].trim(); });
      }
      return {
        name: meta.name || String(it.file || '').replace(/\.md$/, ''),
        include: !/^(false|no|off)$/i.test(meta.include || ''),
        body: md.trim()
      };
    }).filter(p => p.include && p.body);
  }

  // The prompt file's text with its "include:" header set: the on/off switch.
  function setPromptInclude(md, on) {
    md = String(md || '').replace(/\r\n?/g, '\n');
    const line = 'include: ' + (on ? 'true' : 'false');
    if (!/^---\n[\s\S]*?\n---/.test(md)) return '---\n' + line + '\n---\n' + md;
    return md.replace(/^---\n([\s\S]*?)\n---/, (all, head) =>
      '---\n' + (/^include:/m.test(head) ? head.replace(/^include:.*$/m, () => line) : head + '\n' + line) + '\n---');
  }

  // Writing instructions inside the templates ("> ✎ ..." lines) show on the
  // AI Context page but are left out of the kit.
  function stripInstructions(md) {
    if (md == null || !/^>[ \t]*✎/m.test(md)) return md;
    return String(md).replace(/^>[ \t]*✎.*(\n|$)/gm, '').replace(/\n{3,}/g, '\n\n');
  }

  // AI roles: ai-context/roles-spec.json says what each role is,
  // ai-context/roles.json says which are switched on ({ roles: { id: bool } }).
  // Returns the primer section for the roles that are on, or '' if none.
  function rolesMd(spec, state) {
    const on = (state && state.roles) || {};
    const roles = ((spec && spec.roles) || []).filter(r => r && on[r.role_id] === true);
    if (!roles.length) return '';
    const list = a => (a || []).filter(Boolean);
    const bullets = a => list(a).map(x => '- ' + x).join('\n');
    const attrs = a => list(a).map(x => `- **${x.name}:** ${x.definition}`).join('\n');
    const base = (spec.base_character && spec.base_character.attributes) || [];
    let md = '## AI roles\n\n'
      + 'These are the roles I want you to take with me. For each message, take the one role that fits it best'
      + (roles.length > 1 ? ' and stay in it until the conversation clearly needs another' : '')
      + '. If none fits, answer normally. Do not announce the role unless I ask which one you are in.';
    if (base.length) md += '\n\n### In every role\n\n' + attrs(base);
    roles.forEach(r => {
      md += `\n\n### ${r.display_name || r.role_id}\n\n`;
      const parts = [];
      if (r.mission) parts.push(`**Mission:** ${r.mission}`);
      if (list(r.core_attributes).length) parts.push('**Attributes:**\n\n' + attrs(r.core_attributes));
      if (r.communication_style) parts.push(`**Style:** ${r.communication_style}`);
      if (r.recommended_response_pattern) parts.push(`**How to respond:** ${r.recommended_response_pattern}`);
      if (r.express_uncertainty) parts.push(`**When unsure:** ${r.express_uncertainty}`);
      if (r.preserve_autonomy) parts.push(`**My choices:** ${r.preserve_autonomy}`);
      const limits = list(r.boundaries).concat(list(r.prohibited_behaviors));
      if (limits.length) parts.push('**Limits:**\n\n' + bullets(limits));
      if (list(r.safety_escalation).length) parts.push('**Safety:**\n\n' + bullets(r.safety_escalation));
      md += parts.join('\n\n');
    });
    return md;
  }

  // The intentions file trimmed for the copied kit: everything above the
  // Log (rules, current objectives), the newest `recent` Log entries, and
  // nothing after the Log (the Update ritual is for check-ins, not chats).
  function intentionsBrief(md, recent) {
    if (md == null) return md;
    md = String(md).replace(/\r\n?/g, '\n');
    const log = md.match(/^## Log[^\n]*\n/m);
    if (!log) return md;
    const head = md.slice(0, log.index).trimEnd();
    const rest = md.slice(log.index + log[0].length);
    const next = rest.search(/^## /m);
    const body = next < 0 ? rest : rest.slice(0, next);
    const entries = body.split(/^(?=### )/m).map(e => e.trim()).filter(e => e.startsWith('### '));
    const kept = entries.slice(-recent);
    const older = entries.length - kept.length;
    return head + '\n\n## Log (latest entries)\n\n'
      + (older ? `${older} older entries are not in this kit. With the Storyhold MCP, use get_aims; otherwise ask me.\n\n` : '')
      + kept.join('\n\n') + '\n';
  }
  const KIT_RECENT_LOG = 5;

  function buildKitFiles(src) {
    src = Object.assign({}, src, {
      primerMd: stripInstructions(src.primerMd),
      intentionsMd: stripInstructions(src.intentionsMd),
      goalsMd: stripInstructions(src.goalsMd)
    });
    const owner = src.ownerName || '';
    const files = {};
    const goals = parseGoals(src.goalsMd);
    files['goals.md'] = `# Goals — ${owner}\n\n`
      + goals.map(g => `## ${g.title || g.id}\n\n` + imageLinks(g.markdown, src.siteOrigin).trim()).join('\n\n') + '\n';
    files['goals.txt'] = `Goals — ${owner}\n\n`
      + goals.map(g => `${g.title || g.id}\n\n` + markdownToPlainText(imageLinks(g.markdown, src.siteOrigin))).join('\n\n') + '\n';
    const prompts = parsePrompts(src.prompts);
    let primerMd = expandPrimer(imageLinks(src.primerMd || '', src.siteOrigin).trim(), {
      goals, person: src.person, eras: src.eras, book: src.book, bioFallbackName: src.bioFallbackName
    });
    // Switched-on prompts go into the primer in full: an AI reads only what
    // is pasted, so naming another file would tell it nothing.
    if (prompts.length) {
      primerMd += '\n\n## Standing instructions\n\nApply these in every response unless I say otherwise. If one says to use it only when I ask, wait until I do.\n\n'
        + prompts.map(p => `### ${p.name}\n\n${p.body.replace(/^(#{1,4}) /gm, '##$1 ')}`).join('\n\n');
    }
    const roles = rolesMd(src.rolesSpec, src.rolesOn);
    if (roles) primerMd += '\n\n' + roles;
    files['primer.md'] = `# Primer — Storyhold of ${owner}\n\n` + primerMd + '\n';
    if (src.intentionsMd != null) {
      files['intentions.md'] = String(src.intentionsMd);
      files['intentions.txt'] = markdownToPlainText(src.intentionsMd) + '\n';
      files['intentions-brief.txt'] = markdownToPlainText(intentionsBrief(src.intentionsMd, KIT_RECENT_LOG)) + '\n';
    }
    files['primer.txt'] = `Primer — Storyhold of ${owner}\n\n` + markdownToPlainText(primerMd) + '\n';
    // The copied kit: the primer, plus the current objectives and latest
    // log entries. kitFull keeps the whole log and the full plan (goals),
    // for models that cannot fetch them and for the full-versus-distilled test.
    const join = parts => parts.filter(f => files[f] != null)
      .map(f => `===== ${f.replace('-brief', '')} =====\n\n` + files[f].trim()).join('\n\n') + '\n';
    files.kit = join(['primer.txt', 'intentions-brief.txt']);
    files.kitFull = join(KIT_PARTS);
    return files;
  }

  // Browser: build the primer from the files a local Storyhold folder serves.
  // base is the folder's URL relative to the page ('' or '../').
  // opts: { personId, ownerName, bioFallbackName, siteOrigin, excludeEra(id) }
  async function buildKitFromServer(base, opts) {
    opts = opts || {};
    async function text(path) {
      try {
        const res = await fetch(base + path, { cache: 'no-store' });
        return res.ok ? await res.text() : null;
      } catch (e) { return null; }
    }
    async function json(path) {
      const t = await text(path);
      if (t == null) return null;
      try { return JSON.parse(t); } catch (e) { return null; }
    }
    const manifest = await json('ai-context/prompts/index.json');
    const prompts = await Promise.all(((manifest && manifest.prompts) || []).map(async f => ({ file: f, md: await text('ai-context/prompts/' + f) })));
    const [primerMd, intentionsMd, goalsMd, book] = await Promise.all([
      text('ai-context/primer.md'), text('ai-context/intentions.md'), text('ai-context/goals.md'), json('ai-context/book-analysis.json')
    ]);
    const [rolesSpec, rolesOn] = await Promise.all([json('ai-context/roles-spec.json'), json('ai-context/roles.json')]);
    if (primerMd == null && intentionsMd == null && goalsMd == null) {
      throw new Error('No primer, intentions or goals found in ai-context/.');
    }
    const person = opts.personId ? (await json('people/' + opts.personId + '.json')) : null;
    const eraIds = ((person && person.eras) || []).filter(id => !(opts.excludeEra && opts.excludeEra(id)));
    const eras = await Promise.all(eraIds.map(id => json('eras/' + id + '.json')));
    return buildKitFiles({
      ownerName: opts.ownerName || (person && person.name) || '',
      bioFallbackName: opts.bioFallbackName,
      siteOrigin: opts.siteOrigin || '',
      primerMd: primerMd || '', intentionsMd, goalsMd,
      person: person || {}, eras, book, prompts, rolesSpec, rolesOn
    }).kit;
  }

  // Browser: the primer for this Storyhold's owner (assets/kit-owner.js sets
  // window.StoryholdKitOwner). base is '' from the folder root, '../' from
  // view/ and editor/.
  function buildOwnerKit(base) {
    const o = (typeof window !== 'undefined' && window.StoryholdKitOwner) || {};
    const re = o.excludeEraPattern ? new RegExp(o.excludeEraPattern) : null;
    return buildKitFromServer(base, {
      personId: o.personId, ownerName: o.ownerName, bioFallbackName: o.bioFallbackName,
      siteOrigin: o.siteOrigin, excludeEra: re ? (id => re.test(id)) : null
    });
  }

  // Clipboard write with the old execCommand fallback. Returns true when
  // the browser reports success.
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  return { KIT_PARTS, markdownToPlainText, parseGoals, expandPrimer, parsePrompts, setPromptInclude, rolesMd, intentionsBrief, bookCoreMd, buildKitFiles, buildKitFromServer, buildOwnerKit, copyText, parseStartYear };
});
