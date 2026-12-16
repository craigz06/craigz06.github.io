// Aims and Goals check-ins: copy an interview prompt to any AI, paste its
// summary back, review it, and append it as a dated entry to the Log of
// ai-context/intentions.md (Aims) or ai-context/goals.md (Goals). Both files
// are what the AI Primer reads (assets/ai-kit.js). Append-only: a new entry
// goes at the bottom of the file's "## Log" section (made if missing) and
// nothing else in the file changes. Used by view/aims.html, view/goals.html
// (assets/checkin-page.js) and lifeline.html's first-run step 3.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StoryholdCheckin = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Each kind: where it is kept, the summary block the AI writes, and its fields.
  // The first field is required; the others may be left empty.
  var KINDS = {
    aims: {
      file: 'ai-context/intentions.md',
      block: 'AIMS',
      title: 'Aims',
      fields: [
        { key: 'objective', label: 'Objective', ask: 'What are you working on right now?' },
        { key: 'why', label: 'Why', ask: 'Why does it matter to you?' },
        { key: 'next', label: 'Next', ask: 'What is the next step?' },
        { key: 'obstacle', label: 'In the way', ask: 'What is in the way?' }
      ],
      about: 'what I am working on right now and why'
    },
    goals: {
      file: 'ai-context/goals.md',
      block: 'GOAL',
      title: 'Goals',
      fields: [
        { key: 'goal', label: 'Goal', ask: 'Where do you want to end up? Name one goal.' },
        { key: 'why', label: 'Why', ask: 'Why does that goal matter to you?' },
        { key: 'milestones', label: 'Milestones', ask: 'What are the milestones on the way there?' },
        { key: 'target', label: 'Target date', ask: 'When do you want to reach it, or each milestone?' }
      ],
      about: 'where I want to end up: my goals, the milestones on the way and target dates'
    }
  };

  function kind(k) { if (!KINDS[k]) throw new Error('Unknown check-in: ' + k); return KINDS[k]; }
  function oneLine(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
  // A value can't start a heading or a list item of its own.
  function clean(s) { return oneLine(s).replace(/^[#>*\-\s]+/, ''); }

  // The interview prompt to paste into any AI chat.
  function prompt(k) {
    var K = kind(k);
    var many = k === 'goals';
    return [
      'Please interview me briefly about ' + K.about + '.',
      '',
      'Ask one question at a time and wait for my answer. Keep it short:',
      K.fields.map(function (f, i) { return (i + 1) + '. ' + f.ask; }).join('\n'),
      'Ask a follow-up only if an answer is unclear. Use my own words. Do not add anything I did not say, and do not give advice.',
      many ? 'If I name more than one goal, cover each one.' : '',
      '',
      'When we are done, reply with only the summary below, inside one markdown code block, filled in from my answers. Write "not recorded" for anything I did not say.' + (many ? ' Repeat the block for each goal.' : ''),
      '',
      '### ' + K.block + ' — (a short title, under 8 words)',
      K.fields.map(function (f) { return '- **' + f.label + ':** ...'; }).join('\n')
    ].filter(function (l, i, a) { return l !== '' || a[i - 1] !== ''; }).join('\n');
  }

  // The AI's summary -> [{title, values: {key: text}}], or {problem}.
  // Lenient about code fences, dashes and bold markers; one entry per block.
  function parse(k, text) {
    var K = kind(k);
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    var heading = new RegExp('^\\s*#{1,4}\\s*' + K.block + 'S?\\s*[—–:-]+\\s*(.*)$', 'i');
    var out = [], cur = null;
    lines.forEach(function (line) {
      var h = heading.exec(line);
      if (h) { cur = { title: clean(h[1]).replace(/\*/g, ''), values: {} }; out.push(cur); return; }
      if (!cur) return;
      var m = /^\s*[-*]?\s*\**\s*([A-Za-z][A-Za-z ]*?)\s*:\**\s*:?\s*(.*)$/.exec(line.replace(/\*\*/g, ''));
      if (!m) return;
      var f = K.fields.filter(function (x) { return x.label.toLowerCase() === m[1].trim().toLowerCase(); })[0];
      if (f) cur.values[f.key] = clean(m[2]);
    });
    if (!out.length) return { problem: 'No summary found. It should start with a line like "### ' + K.block + ' — Short title". Paste the whole block the AI wrote.' };
    for (var i = 0; i < out.length; i++) {
      var first = K.fields[0];
      if (!out[i].values[first.key] || /^not recorded$/i.test(out[i].values[first.key])) return { problem: 'The summary has no ' + first.label + '. Add it, then save.' };
    }
    return out;
  }

  // One reviewed entry -> its Markdown for the Log.
  function entry(k, item, today) {
    var K = kind(k);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(today))) throw new Error('Bad date: ' + today);
    var main = clean(item.values[K.fields[0].key]);
    if (!main) throw new Error('Write the ' + K.fields[0].label + ' first.');
    var title = clean(item.title).replace(/\*/g, '') || main.slice(0, 60);
    var lines = ['### ' + today + ' — ' + title];
    K.fields.forEach(function (f) {
      var v = clean(item.values[f.key]);
      if (v) lines.push('- **' + f.label + ':** ' + v);
    });
    lines.push('- **Source:** stated');
    return lines.join('\n');
  }

  function logBounds(md) {
    var head = /^## Log\b[^\n]*(\n|$)/m.exec(md);
    if (!head) return null;
    var start = head.index + head[0].length;
    var next = /^## /m.exec(md.slice(start));
    return { start: start, end: next ? start + next.index : md.length };
  }

  // The dated entries already in the Log, oldest first: {heading, lines}.
  function entries(md) {
    var at = logBounds(String(md || ''));
    if (!at) return [];
    var out = [], cur = null;
    String(md).slice(at.start, at.end).split('\n').forEach(function (line) {
      if (/^>/.test(line)) return;
      var h = /^###\s+(.*)$/.exec(line);
      if (h) { cur = { heading: h[1].trim(), lines: [] }; out.push(cur); }
      else if (cur && line.trim()) cur.lines.push(line.trim());
    });
    return out;
  }

  // The file with the entries added at the bottom of its Log (the file and
  // the section are made if missing). Throws, changing nothing, if anything
  // other than the added entries would differ.
  function add(k, md, entryTexts) {
    var K = kind(k);
    var list = [].concat(entryTexts);
    var text = md == null || !String(md).trim() ? '# ' + K.title + '\n\n## Log\n' : String(md);
    if (!logBounds(text)) text = text.replace(/\s+$/, '') + '\n\n## Log\n';
    var at = logBounds(text);
    var body = text.slice(at.start, at.end).replace(/\s+$/, '');
    var after = text.slice(at.end);
    var added = list.join('\n\n');
    var out = text.slice(0, at.start) + (body ? body + '\n\n' : '\n') + added + '\n' + (after ? '\n' + after : '');
    var kept = out.slice(0, at.start) + out.slice(at.start).replace('\n' + added + '\n', '\n');
    if (kept.replace(/\s+/g, '') !== text.replace(/\s+/g, '')) throw new Error('Check failed: other text in ' + K.file + ' would change. Nothing was saved.');
    return out;
  }

  // The file without the ✎ how-to notes, for showing it.
  function forDisplay(md) {
    return String(md || '').split('\n').filter(function (l) { return !/^>\s*✎/.test(l); }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  return { KINDS: KINDS, prompt: prompt, parse: parse, entry: entry, entries: entries, add: add, forDisplay: forDisplay };
});
