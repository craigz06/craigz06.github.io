// The "## Current objectives" summary in ai-context/intentions.md, changed
// only by the Update ritual on view/ai-context.html. Each objective is one
// line: "- **Name.** What it is. (YYYY-MM-DD)".
// The summary can change; the Log can't. So every change here also returns a
// Log entry keeping the old and new wording.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.StoryholdObjectives = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ACTIONS = { add: 'add', update: 'update', replace: 'update', change: 'update', remove: 'remove', drop: 'remove' };
  var BULLET = /^- \*\*(.+?)\*\*\s*(.*)$/;

  function key(name) { return String(name || '').trim().replace(/[.:]+$/, '').trim().toLowerCase(); }
  function oneLine(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

  // Where the section's body starts and ends; null when there is none.
  function bounds(md) {
    var head = /^## Current objectives[^\n]*(\n|$)/m.exec(md);
    if (!head) return null;
    var start = head.index + head[0].length;
    var next = /^## /m.exec(md.slice(start));
    return { head: head.index, start: start, end: next ? start + next.index : md.length };
  }

  function list(md) {
    var at = bounds(md);
    if (!at) return [];
    return md.slice(at.start, at.end).split('\n').map(function (line) {
      var m = BULLET.exec(line);
      return m ? { name: m[1].replace(/[.:]+$/, '').trim(), line: line } : null;
    }).filter(Boolean);
  }

  // The file without the section, for checking that nothing else changed.
  function without(md) {
    var at = bounds(md);
    return (at ? md.slice(0, at.head) + md.slice(at.end) : md).replace(/\s+$/, '').replace(/\n{3,}/g, '\n\n');
  }

  // A proposal's text -> {name, action, statement, date, why}, or {problem}.
  function parse(text) {
    var head = /^###\s+CURRENT\s*[—–-]\s*(.+)$/im.exec(text);
    function field(label) {
      var m = new RegExp('^- \\*\\*' + label + ':\\*\\*[ \\t]*(.*)$', 'im').exec(text);
      return m ? m[1].trim() : '';
    }
    if (!head) return { problem: 'The heading should read “### CURRENT — Name of the objective”.' };
    var change = {
      name: oneLine(head[1]).replace(/\*/g, '').replace(/[.:]+$/, ''),
      action: ACTIONS[field('Action').toLowerCase().replace(/[^a-z]/g, '')] || '',
      statement: oneLine(field('Statement')), date: field('Date'), why: oneLine(field('Why'))
    };
    if (!change.action) change.problem = 'Give an Action: add, update or remove.';
    else if (change.action !== 'remove' && !change.statement) change.problem = 'Give a Statement: the objective in a sentence or two.';
    else if (change.date && !/^\d{4}-\d{2}-\d{2}$/.test(change.date)) change.problem = 'The Date should look like 2026-11-28.';
    return change;
  }

  function newLine(change, today) {
    return '- **' + change.name + '.** ' + change.statement.replace(/\s*\(\d{4}-\d{2}-\d{2}\)\.?$/, '') + ' (' + (change.date || today) + ')';
  }

  // What one change would do against this file: {before, after, problem}.
  function preview(md, change, today) {
    if (change.problem) return { before: '', after: '', problem: change.problem };
    var found = list(md).filter(function (o) { return key(o.name) === key(change.name); });
    var out = { before: found[0] ? found[0].line : '', after: change.action === 'remove' ? '' : newLine(change, today), problem: '' };
    if (found.length > 1) out.problem = 'Two current objectives are called “' + change.name + '”. Edit the file first.';
    else if (change.action === 'add' && found.length) out.problem = 'There is already an objective called “' + change.name + '”. Use update.';
    else if (change.action !== 'add' && !found.length) out.problem = 'No current objective is called “' + change.name + '”. Correct the name, or use add.';
    return out;
  }

  function logEntry(change, seen, today) {
    var did = { add: 'added', update: 'updated', remove: 'removed' }[change.action];
    return ['### ' + today + ' — Current objective ' + did + ': ' + change.name,
      seen.before ? '- **Was:** ' + seen.before.replace(/^- /, '') : '',
      seen.after ? '- **Now:** ' + seen.after.replace(/^- /, '') : '- **Now:** no longer a current objective',
      change.why ? '- **Why:** ' + change.why : '',
      '- **Source:** stated'].filter(Boolean).join('\n');
  }

  // Applies the changes in order. Throws, changing nothing, if any can't be.
  // Returns {text, log}: the new file and the entries to add to its Log.
  function apply(md, changes, today) {
    var text = md, log = [];
    changes.forEach(function (change) {
      var seen = preview(text, change, today);
      if (seen.problem) throw new Error(seen.problem);
      if (!bounds(text)) {
        var logAt = text.search(/^## Log\b/m);
        var section = '## Current objectives\n\n';
        text = logAt < 0 ? text.replace(/\s+$/, '') + '\n\n' + section : text.slice(0, logAt) + section + text.slice(logAt);
      }
      var at = bounds(text), lines = text.slice(at.start, at.end).split('\n');
      var index = seen.before ? lines.indexOf(seen.before) : -1;
      if (change.action === 'remove') lines.splice(index, 1);
      else if (change.action === 'update') lines[index] = seen.after;
      else {
        var last = -1;
        lines.forEach(function (l, i) { if (BULLET.test(l)) last = i; });
        if (last >= 0) lines.splice(last + 1, 0, seen.after);
        else {
          while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
          lines.push('', seen.after);
        }
      }
      var body = lines.join('\n').replace(/\s+$/, '');
      text = text.slice(0, at.start) + (body ? body + '\n' : '') + (at.end < text.length ? '\n' : '') + text.slice(at.end);
      log.push(logEntry(change, seen, today));
    });
    if (without(text) !== without(md) && bounds(md)) throw new Error('Objectives check failed: other text would change. Nothing was saved.');
    return { text: text, log: log };
  }

  return { list: list, parse: parse, preview: preview, apply: apply, without: without };
});
