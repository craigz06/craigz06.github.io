// Objectives: Claude suggests, Craig edits.
// The Storyhold MCP server (mcp/storyhold_mcp.py), started the way the
// Claude desktop app starts it (stdio), and the Objectives page
// (view/objectives.html) in headless Chrome, on a throwaway Storyhold made
// from a copy of ai-context/objectives.json. The real file is only read.
// Usage: node tests/objectives-suggest/test.js
// (CHROME=/path/to/chrome and STORYHOLD_PYTHON=/path/to/python to choose;
// the Python is mcp/.venv/bin/python by default, see mcp/README.md.)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const REPO = path.resolve(__dirname, '../..');
const REAL_AT_START = fs.readFileSync(path.join(REPO, 'ai-context/objectives.json'), 'utf8');

let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks++; console.log('  ok  ' + what); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const PY = process.env.STORYHOLD_PYTHON || path.join(REPO, 'mcp/.venv/bin/python');
if (!fs.existsSync(PY)) { console.error('FAILED: no Python for the MCP server at ' + PY + ' (see mcp/README.md, or set STORYHOLD_PYTHON=...)'); process.exit(1); }
const CHROME = process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(p => fs.existsSync(p));
if (!CHROME) { console.error('FAILED: no Chrome found for the page checks (set CHROME=...)'); process.exit(1); }

// ---- A throwaway Storyhold ----
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'objectives-suggest-'));
const HOLD = path.join(WORK, 'storyhold');
for (const d of ['people', 'stories', 'ai-context']) fs.mkdirSync(path.join(HOLD, d), { recursive: true });
// A copy of the real file with Claude's marks taken out (prov, history,
// proposals), so every line starts as Craig's whatever the real file holds.
{
  const real = JSON.parse(fs.readFileSync(path.join(REPO, 'ai-context/objectives.json'), 'utf8'));
  delete real.history;
  const clean = o => { if (o && typeof o === 'object') { delete o.prov; delete o.proposed_new; } };
  real.projects = (real.projects || []).filter(p => !p.proposed_new).map(p => {
    clean(p); delete p.history;
    p.goals = (p.goals || []).filter(g => !g.proposed_new); p.goals.forEach(clean); (p.log || []).forEach(c => { clean(c); delete c.evidence; });
    return p;
  });
  // The checks use the first three projects' goals: projects with goals first.
  real.projects = real.projects.filter(p => p.goals.length >= 2).concat(real.projects.filter(p => p.goals.length < 2));
  fs.writeFileSync(path.join(HOLD, 'ai-context/objectives.json'), JSON.stringify(real, null, 2) + '\n');
}
fs.symlinkSync(path.join(REPO, 'assets'), path.join(HOLD, 'assets'));
fs.symlinkSync(path.join(REPO, 'view'), path.join(HOLD, 'view'));
const FILE = path.join(HOLD, 'ai-context/objectives.json');
const text = () => fs.readFileSync(FILE, 'utf8');
const file = () => JSON.parse(text());

// The server as it was before suggestions (f738f99), to show get_objectives
// is unchanged apart from the added markers.
const BEFORE_REV = 'f738f99';
const oldSrc = spawnSync('git', ['-C', REPO, 'show', BEFORE_REV + ':mcp/storyhold_mcp.py'], { encoding: 'utf8' });
const OLD_SERVER = oldSrc.status === 0 ? path.join(WORK, 'storyhold_mcp_before.py') : null;
if (OLD_SERVER) fs.writeFileSync(OLD_SERVER, oldSrc.stdout);

// ---- An MCP client over stdio (newline-delimited JSON-RPC) ----
function mcpServer(script) {
  const proc = spawn(PY, [script], { env: Object.assign({}, process.env, { STORYHOLD_DIR: HOLD }), stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', err = '', id = 0;
  const waiting = {};
  proc.stderr.on('data', d => { err += d; });
  proc.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const m = JSON.parse(line);
      if (m.id != null && waiting[m.id]) { waiting[m.id](m); delete waiting[m.id]; }
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const n = ++id;
    const timer = setTimeout(() => reject(new Error(method + ' got no answer. Server said:\n' + err)), 30000);
    waiting[n] = m => { clearTimeout(timer); if (m.error) reject(new Error(method + ': ' + JSON.stringify(m.error))); else resolve(m.result); };
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
  });
  return {
    async start() {
      await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'objectives-test', version: '1' } });
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
      return this;
    },
    async tools() { return (await request('tools/list', {})).tools; },
    async call(name, args) {
      const r = await request('tools/call', { name, arguments: args || {} });
      if (r.isError) throw new Error(name + ' failed: ' + JSON.stringify(r.content));
      const sc = r.structuredContent;
      if (sc) return Object.keys(sc).length === 1 && 'result' in sc ? sc.result : sc;
      return JSON.parse(r.content.map(c => c.text || '').join(''));
    },
    stop() { proc.stdin.end(); proc.kill(); }
  };
}

// History only grows: every snapshot starts with the one before it.
const histories = [];
function noteHistory(what) {
  const now = file().projects.map(p => ({ id: p.id, h: JSON.stringify(p.history || []) }));
  const prev = histories[histories.length - 1];
  if (prev) {
    for (const p of prev) {
      const later = now.find(q => q.id === p.id);
      if (!later) continue;  // a project deleted on purpose (a proposal Craig turned down)
      const a = JSON.parse(p.h), b = JSON.parse(later.h);
      assert.ok(b.length >= a.length && JSON.stringify(b.slice(0, a.length)) === p.h, 'history of ' + p.id + ' only grows (' + what + ')');
    }
  }
  histories.push(now);
}

// ---- Headless Chrome over DevTools ----
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(HOLD, p);
  if (!f.startsWith(HOLD) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(f).pipe(res);
});
function startChrome() {
  return new Promise((resolve, reject) => {
    const c = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--user-data-dir=' + fs.mkdtempSync(path.join(WORK, 'chrome-')), '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not start')), 20000);
    c.stderr.on('data', d => {
      err += d;
      const m = err.match(/DevTools listening on ws:\/\/([^/]+)\//);
      if (m) { clearTimeout(timer); resolve({ proc: c, host: m[1] }); }
    });
    c.on('error', reject);
  });
}
async function openTab(host) {
  const tab = await (await fetch('http://' + host + '/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('no DevTools connection')); });
  let id = 0; const waiting = {};
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && waiting[m.id]) { waiting[m.id](m); delete waiting[m.id]; } };
  const send = (method, params) => new Promise(r => { waiting[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const run = async expression => {
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (m.result.exceptionDetails) throw new Error('in the page: ' + JSON.stringify(m.result.exceptionDetails).slice(0, 400));
    return m.result.result.value;
  };
  const until = async (expression, what, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { if (await run(expression)) return; } catch (e) { /* page still loading */ } await sleep(150); }
    throw new Error('timed out waiting for: ' + what);
  };
  // A real mouse click at the middle of the first element matching sel.
  const click = async sel => {
    const r = await run(`(async () => { const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return null; el.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 100));
      const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    if (!r) throw new Error('nothing to click: ' + sel);
    // The pointer moves there first, as a real one does.
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y });
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await sleep(250);
  };
  const close = async () => { ws.close(); await fetch('http://' + host + '/json/close/' + tab.id).catch(() => {}); };
  return { send, run, until, click, close };
}
// The card of a project, by its name.
const cardOf = name => `[...document.querySelectorAll('.card')].find(c => (c.querySelector('h2') || {}).textContent === ${JSON.stringify(name)})`;
const loaded = `document.querySelectorAll('.card h2').length > 0`;
const showAll = `[...document.querySelectorAll('.fbtn')].find(b => b.textContent.trim() === 'Everything').click(), true`;
const setValue = (sel, v) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(v)};
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input')); return true; })()`;
const stored = `StoryholdStore.read('ai-context/objectives.json')`;

(async () => {
  let mcp = null, chrome = null;
  try {
    // ---- The tools ----
    console.log('MCP tools');
    mcp = await mcpServer(path.join(REPO, 'mcp/storyhold_mcp.py')).start();
    const tools = await mcp.tools();
    const names = tools.map(t => t.name).sort();
    ok(JSON.stringify(names) === JSON.stringify(['get_aims', 'get_goals', 'get_map', 'get_objective_edits', 'get_objectives', 'get_person', 'get_place', 'get_primer', 'get_story', 'propose_checkin', 'search_stories', 'suggest_new_objective', 'suggest_objective_update']),
      'the server offers the 10 tools it had, plus suggest_objective_update, get_objective_edits and suggest_new_objective');
    const desc = n => tools.find(t => t.name === n).description || '';
    ok(desc('suggest_objective_update').startsWith("Suggest an update to one of Craig's objectives. It takes effect now and is marked as suggested; Craig edits any he wants changed, and his wording wins."), 'suggest_objective_update has the description asked for');
    ok(desc('get_objective_edits').startsWith("What Craig changed in Claude's suggestions. Use his wording from now on."), 'get_objective_edits has the description asked for');
    ok(JSON.stringify(Object.keys(tools.find(t => t.name === 'suggest_objective_update').inputSchema.properties)) === '["project","field","text","evidence","checkin_evidence"]', 'suggest_objective_update takes project, field, text, evidence, and an optional checkin_evidence');
    ok(JSON.stringify(Object.keys(tools.find(t => t.name === 'suggest_new_objective').inputSchema.properties)) === '["project","kind","text","evidence"]', 'suggest_new_objective takes project, kind, text, evidence');

    // ---- get_objectives: unchanged, apart from the markers ----
    console.log('get_objectives');
    const original = text();
    const MARKERS = { project: ['status_by', 'next_step_by', 'proposed_new'], goal: ['goal_by', 'status_by', 'proposed_new'], checkin: ['by', 'evidence'] };
    const unmark = out => {
      const o = JSON.parse(JSON.stringify(out));
      delete o.rejected_proposals;
      if (o.note) o.note = o.note.split(' Lines with proposed_new')[0];
      for (const p of o.projects || []) {
        MARKERS.project.forEach(k => delete p[k]);
        p.goals.forEach(g => MARKERS.goal.forEach(k => delete g[k]));
        p.checkins.forEach(c => MARKERS.checkin.forEach(k => delete c[k]));
      }
      return o;
    };
    const variants = [{}, { recent: 50 }, { include_paused: false }, { project: file().projects[0].name.slice(0, 5), recent: 1 }];
    const now = [];
    for (const v of variants) now.push(await mcp.call('get_objectives', v));
    if (OLD_SERVER) {
      const old = await mcpServer(OLD_SERVER).start();
      try {
        for (let i = 0; i < variants.length; i++) assert.deepStrictEqual(unmark(now[i]), await old.call('get_objectives', variants[i]), 'get_objectives ' + JSON.stringify(variants[i]));
      } finally { old.stop(); }
      ok(true, 'get_objectives gives what the server at ' + BEFORE_REV + ' gave, once the markers are taken out (4 ways of calling it)');
    } else console.log('  --  skipped the comparison with the server at ' + BEFORE_REV + ' (no git history here)');
    const all = now[1].projects;
    ok(all.every(p => p.status_by === 'craig' && p.next_step_by === 'craig' && p.goals.every(g => g.goal_by === 'craig' && g.status_by === 'craig') && p.checkins.every(c => c.by === 'craig')),
      'every existing line is marked "craig" (no provenance yet means Craig\'s)');
    ok(text() === original, 'reading changes nothing in objectives.json');
    noteHistory('start');

    // ---- Claude suggests ----
    console.log('Claude suggests');
    const P = file().projects;
    const A = P[0], B = P[1], C = P[2];
    const s1 = await mcp.call('suggest_objective_update', { project: A.name, field: 'next_step', text: 'CLAUDE NEXT for ' + A.name, evidence: 'EVIDENCE-NEXT: said so on Dec 4.' });
    ok(s1.done && s1.before === A.next && s1.now === 'CLAUDE NEXT for ' + A.name, 'a next step takes effect at once: ' + s1.field);
    let f = file(), a = f.projects[0];
    ok(a.next === 'CLAUDE NEXT for ' + A.name && a.prov.next.by === 'claude' && a.prov.next.suggested_text === a.next && a.prov.next.evidence.startsWith('EVIDENCE-NEXT'), 'objectives.json holds it, marked by "claude" with suggested_text and evidence');
    ok(a.history.length === 1 && a.history[0].by === 'claude' && a.history[0].field === 'next_step' && a.history[0].before === A.next && a.history[0].after === a.next, 'a history entry records it: date, field, by, before, after');
    noteHistory('next step');
    const s2 = await mcp.call('suggest_objective_update', { project: A.name, field: 'goal:1', text: 'CLAUDE GOAL ONE', evidence: 'EVIDENCE-GOAL' });
    const s3 = await mcp.call('suggest_objective_update', { project: A.id, field: 'checkin', text: 'CLAUDE CHECK-IN', evidence: 'EVIDENCE-CHECKIN' });
    const bStatus = B.goals[0].s === 'done' ? 'On track' : 'Done';
    const s4 = await mcp.call('suggest_objective_update', { project: B.name, field: 'goal_status:1', text: bStatus, evidence: 'EVIDENCE-STATUS' });
    const s5 = await mcp.call('suggest_objective_update', { project: C.name, field: 'status', text: C.paused ? 'active' : 'paused', evidence: 'EVIDENCE-PAUSE' });
    ok(s2.done && s3.done && s4.done && s5.done, 'goal wording, a new check-in, a goal status and a project status can be suggested too');
    f = file();
    const d0 = new Date(), today = d0.getFullYear() + '-' + String(d0.getMonth() + 1).padStart(2, '0') + '-' + String(d0.getDate()).padStart(2, '0');
    ok(f.projects[0].log[0].t === 'CLAUDE CHECK-IN' && f.projects[0].log[0].prov.t.by === 'claude' && f.projects[0].log[0].d === today && s3.field === 'checkin:' + f.projects[0].log[0].id, 'the check-in is added first in the log, dated today, with an id');
    ok(f.projects[1].goals[0].prov.s.suggested_text === bStatus && f.projects[2].prov.status.by === 'claude' && f.projects[2].paused === !C.paused, 'statuses are stored with their wording ("' + bStatus + '", "' + (C.paused ? 'Active' : 'Paused') + '")');
    noteHistory('four more');

    const before = text();
    const bad = [
      [{ project: 'No Such Project', field: 'next_step', text: 'x', evidence: 'e' }, /No project matching/],
      [{ project: A.name, field: 'colour', text: 'x', evidence: 'e' }, /No field 'colour'/],
      [{ project: A.name, field: 'goal:99', text: 'x', evidence: 'e' }, /has no goal 99/],
      [{ project: A.name, field: 'goal_status:1', text: 'Sideways', evidence: 'e' }, /No goal status/],
      [{ project: A.name, field: 'status', text: 'finished', evidence: 'e' }, /active or paused/],
      [{ project: A.name, field: 'next_step', text: 'x', evidence: '  ' }, /evidence/]
    ];
    for (const [args, re] of bad) {
      const r = await mcp.call('suggest_objective_update', args);
      assert.ok(r.error && re.test(r.error), JSON.stringify(args) + ' → ' + JSON.stringify(r));
    }
    ok(text() === before, 'a missing project or field, a goal that is not there, a wrong status or no evidence is refused with a clear message, and nothing changes');
    const marked = await mcp.call('get_objectives', { recent: 50 });
    ok(marked.projects[0].next_step_by === 'claude' && marked.projects[0].goals[0].goal_by === 'claude' && marked.projects[0].checkins[0].by === 'claude' &&
      marked.projects[1].goals[0].status_by === 'claude' && marked.projects[2].status_by === 'claude' && marked.projects[0].goals[1].goal_by === 'craig',
      'get_objectives marks the suggested lines "claude" and leaves the rest "craig"');

    // ---- Claude proposes new goals and projects (suggest_new_objective), and check-in evidence ----
    console.log('Claude proposes new ones');
    const SAID = d => 'Craig, ' + today + ': "' + d + '"';
    const before2 = text();
    for (const [args, re] of [
      [{ project: B.name, kind: 'goal', text: 'NEW GOAL X', evidence: '' }, /evidence/],
      [{ project: B.name, kind: 'goal', text: 'NEW GOAL X', evidence: '   ' }, /evidence/],
      [{ project: B.name, kind: 'goal', text: 'NEW GOAL X', evidence: 'He wants it.' }, /date/],
      [{ project: B.name, kind: 'wish', text: 'NEW GOAL X', evidence: SAID('x') }, /goal or project/],
      [{ project: 'No Such Project', kind: 'goal', text: 'NEW GOAL X', evidence: SAID('x') }, /No project matching/],
      [{ project: B.name, kind: 'goal', text: B.goals[0].t, evidence: SAID('x') }, /already has that goal/],
      [{ project: '', kind: 'project', text: A.name, evidence: SAID('x') }, /already a project/]
    ]) {
      const r = await mcp.call('suggest_new_objective', args);
      assert.ok(r.error && re.test(r.error), JSON.stringify(args) + ' → ' + JSON.stringify(r));
    }
    ok(text() === before2, 'empty evidence, evidence with no date, a wrong kind or project, and a duplicate goal or project are refused, and nothing changes');
    const goalsBefore = file().projects[1].goals.length;
    const n1 = await mcp.call('suggest_new_objective', { project: B.name, kind: 'goal', text: 'AI GOAL ONE', evidence: SAID('I should do one') });
    const n2 = await mcp.call('suggest_new_objective', { project: B.name, kind: 'goal', text: 'AI GOAL TWO', evidence: SAID('and two') });
    const n3 = await mcp.call('suggest_new_objective', { project: B.name, kind: 'goal', text: 'AI GOAL THREE', evidence: SAID('and three') });
    f = file();
    const nb = f.projects[1], g1 = nb.goals[goalsBefore];
    ok(n1.done && n2.done && n3.done && nb.goals.length === goalsBefore + 3 && n3.pending_proposals === 3, 'a proposed goal is added to the end of the project: ' + n1.goal_number + ', ' + n2.goal_number + ', ' + n3.goal_number);
    ok(g1.t === 'AI GOAL ONE' && g1.s === 'idea' && g1.proposed_new === true && g1.prov.t.by === 'claude' && g1.prov.t.suggested_text === 'AI GOAL ONE' && /^\d{4}-.*Z$/.test(g1.prov.t.suggested_at) && g1.prov.t.evidence === SAID('I should do one'),
      'it is status Idea, marked proposed_new, with prov by "claude", suggested_text, suggested_at and the evidence');
    const hb = nb.history[nb.history.length - 1];
    ok(hb.field === 'goal:new' && hb.by === 'claude' && hb.after === 'AI GOAL THREE' && hb.proposed_new === true && hb.evidence, 'each proposal is added to the project\'s history');
    noteHistory('three proposed goals');
    const before3 = text();
    const over = await mcp.call('suggest_new_objective', { project: B.name, kind: 'goal', text: 'AI GOAL FOUR', evidence: SAID('and four') });
    ok(over.error && /3 proposals waiting/.test(over.error) && text() === before3, 'a fourth proposal while three wait is refused: "' + (over.error || '') + '"');
    const sharesBefore = f.projects.map(p => p.share);
    const np = await mcp.call('suggest_new_objective', { project: '', kind: 'project', text: 'AI PROJECT', evidence: SAID('start a new project') });
    f = file();
    const npo = f.projects[f.projects.length - 1];
    ok(np.done && npo.name === 'AI PROJECT' && npo.aim === '' && npo.paused === false && npo.share === 0 && npo.proposed_new === true && npo.prov.name.by === 'claude' && npo.history[0].field === 'project:new',
      'a proposed project is added: named, no aim, active, 0% attention, marked proposed_new, with its own history');
    ok(JSON.stringify(f.projects.slice(0, -1).map(p => p.share)) === JSON.stringify(sharesBefore), 'it takes no attention share from the other projects');
    noteHistory('proposed project');
    const ce = await mcp.call('suggest_objective_update', { project: B.name, field: 'checkin', text: 'CHECK-IN WITH EVIDENCE', evidence: 'EVIDENCE-CE', checkin_evidence: 'https://storyhold.net/stats' });
    const ce2 = await mcp.call('suggest_objective_update', { project: B.name, field: 'checkin', text: 'CHECK-IN WITH A NUMBER', evidence: 'EVIDENCE-CE2', checkin_evidence: '412 visitors' });
    f = file();
    ok(ce.done && ce.checkin_evidence === 'https://storyhold.net/stats' && f.projects[1].log[1].evidence === 'https://storyhold.net/stats' && f.projects[1].log[0].evidence === '412 visitors' && f.projects[1].log[0].t === 'CHECK-IN WITH A NUMBER',
      'a check-in can carry evidence (a link, or a number with its unit), kept apart from its text');
    const badCe = await mcp.call('suggest_objective_update', { project: B.name, field: 'next_step', text: 'x', evidence: 'e', checkin_evidence: '5 km' });
    ok(badCe.error && /only with field checkin/.test(badCe.error), 'checkin_evidence with another field is refused');
    noteHistory('check-in evidence');
    const go = await mcp.call('get_objectives', { recent: 50 });
    const gb = go.projects.find(p => p.name === B.name);
    ok(gb.goals.filter(g => g.proposed_new).map(g => g.goal).join('|') === 'AI GOAL ONE|AI GOAL TWO|AI GOAL THREE' && gb.goals[0].proposed_new === false &&
      go.projects.find(p => p.name === 'AI PROJECT').proposed_new === true && gb.checkins[0].evidence === '412 visitors' && !('evidence' in gb.checkins[2]),
      'get_objectives shows proposed_new on goals and projects, and a check-in\'s evidence when it has one');
    ok(Array.isArray(go.rejected_proposals) && go.rejected_proposals.length === 0, 'and rejected_proposals, empty so far');

    // ---- The page ----
    const beforePage = text();
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const URL_ = 'http://127.0.0.1:' + server.address().port + '/view/objectives.html';
    chrome = await startChrome();
    const t = await openTab(chrome.host);
    try {
      console.log('The page, not connected');
      await t.send('Page.navigate', { url: URL_ });
      await t.until(loaded, 'the board');
      await t.run(showAll);
      await sleep(200);
      const marks = await t.run(`({ n: document.querySelectorAll('.sug').length,
        next: (${cardOf(A.name)}.querySelector('.next.sline .sug') || {}).title || '',
        goal: (${cardOf(A.name)}.querySelector('.goal-t.sline') || {}).textContent || '',
        status: !!${cardOf(B.name)}.querySelector('button.pill'),
        paused: !!${cardOf(C.name)}.querySelector('.status-line.sline'),
        checkins: [...${cardOf(A.name)}.querySelectorAll('.tbtn')].map(b => b.textContent.trim()).join('|') })`);
      ok(marks.n >= 5 && marks.goal.startsWith('CLAUDE GOAL ONE') && marks.status && marks.paused, 'each line Claude suggested shows the "suggested" mark (' + marks.n + ' on the page, the note included)');
      ok(marks.next === 'Suggested by Claude: EVIDENCE-NEXT: said so on Dec 4.', 'pointing at the mark shows Claude\'s evidence');
      ok(marks.checkins.includes('Show check-ins (1 suggested)'), 'a suggested check-in is counted on the closed check-in list');
      await t.run(`(${cardOf(A.name)}.querySelectorAll('.tbtn').forEach(b => { if (b.textContent.startsWith('Show check-ins')) b.click(); }), true)`);
      await sleep(150);
      ok(await t.run(`(${cardOf(A.name)}.querySelector('.log-t.sline') || {}).textContent.startsWith('CLAUDE CHECK-IN')`), 'and is marked in the list when it is open');

      // Not connected: Save is blocked. (The folder picker cannot open in a
      // headless browser, so it is stood in for by a refusal, as when the
      // person closes the picker.)
      await t.run(`StoryholdStore.ensureWritable = async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); }, true`);
      await t.click('.card .next.sline');
      ok(await t.run(`!!document.querySelector('.ied textarea')`), 'clicking a suggested line opens it for editing in place');
      await t.run(setValue('.ied textarea', 'NOT SAVED'));
      await t.run(`[...document.querySelectorAll('.ied .fbtn')].find(b => b.textContent === 'Save').click(), true`);
      await sleep(300);
      const blocked = await t.run(`({ msg: (document.querySelector('.ied .warn') || {}).textContent || '', mode: StoryholdStore.mode })`);
      ok(blocked.mode === 'none' && /Not saved/.test(blocked.msg) && text() === beforePage, 'while nothing is connected, Save writes nothing and says so');
      await t.click('.ied .tbtn');

      // Claude suggests while the page is open: it shows when Craig comes back to the tab.
      const g2 = await mcp.call('suggest_objective_update', { project: A.name, field: 'goal:2', text: 'CLAUDE GOAL TWO', evidence: 'EVIDENCE-LATER' });
      noteHistory('while the page is open');
      await t.run(`window.dispatchEvent(new Event('focus')), true`);
      await t.until(`[...${cardOf(A.name)}.querySelectorAll('.goal-t.sline')].some(e => e.textContent.startsWith('CLAUDE GOAL TWO'))`, 'the new suggestion on the page');
      ok(g2.done, 'a suggestion made while the page is open shows, marked, when the tab is back in front');

      console.log('The page, kept in this browser (the storyhold.net way)');
      await t.run(`localStorage.setItem('storyhold-store-mode', 'browser'), true`);
      await t.send('Page.reload', {});
      await sleep(300);
      await t.until(loaded, 'the board, again');
      await t.run(showAll);
      await t.click(`.card .next.sline`);
      await t.click('.ied .tbtn');
      ok(await t.run(`!document.querySelector('.ied') && !!document.querySelector('.card .next.sline .sug')`), 'Cancel closes the editor and leaves Claude\'s line, still suggested');
      const claudeNext = file().projects[0].next;
      await t.click(`.card .next.sline`);
      await t.run(setValue('.ied textarea', '  CRAIG NEXT,\n  in his words  '));
      await t.click('.ied .fbtn');
      await t.until(`(${stored}).then(s => !!s && s.includes('CRAIG NEXT'))`, 'the save');
      fs.writeFileSync(FILE, await t.run(stored));   // as the page writes it to the folder
      f = file(); a = f.projects[0];
      ok(a.next === 'CRAIG NEXT, in his words', 'on Save, Craig\'s wording replaces Claude\'s word for word (spaces tidied)');
      ok(a.prov.next.by === 'craig' && a.prov.next.suggested_text === claudeNext && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(a.prov.next.edited_at), 'the line is now by "craig", with Claude\'s suggested_text kept and edited_at set');
      const last = a.history[a.history.length - 1];
      ok(last.by === 'craig' && last.field === 'next_step' && last.before === claudeNext && last.after === a.next, 'the change is logged in the history as Craig\'s edit');
      noteHistory('Craig\'s edit');
      ok(await t.run(`!${cardOf(A.name)}.querySelector('.next.sline') && ${cardOf(A.name)}.querySelector('.next').textContent.includes('CRAIG NEXT')`), 'the "suggested" mark is gone from that line');

      // A suggested goal status, edited with its own select.
      await t.click(`.card button.pill`);
      await t.run(setValue('.ied select', 'Stalled'));
      await t.click('.ied .fbtn');
      await t.until(`(${stored}).then(s => JSON.parse(s).projects[1].goals[0].s === 'stalled')`, 'the status save');
      fs.writeFileSync(FILE, await t.run(stored));
      f = file();
      ok(f.projects[1].goals[0].prov.s.by === 'craig' && f.projects[1].goals[0].prov.s.suggested_text === bStatus, 'a suggested status edits in place too ("' + bStatus + '" → "Stalled")');
      noteHistory('status edit');
      ok(f.projects[1].goals.filter(g => g.proposed_new).length === 3 && f.projects[f.projects.length - 1].proposed_new === true,
        'a save from the page keeps the proposed_new marks (on goals and the new project)');

      // ---- Proposals on the page: Keep and Delete ----
      console.log('Proposals on the page');
      const shownB = await t.run(`(() => { const c = ${cardOf(B.name)};
        return { tags: [...c.querySelectorAll('.goal-t .sug')].filter(s => s.textContent === 'Suggested by AI').length,
          ev: [...c.querySelectorAll('.prop .prop-ev')].map(e => e.textContent),
          buttons: [...c.querySelectorAll('.prop .prop-act')].map(a => [...a.querySelectorAll('button')].map(b => b.textContent.trim()).join(' ')) }; })()`);
      ok(shownB.tags === 3 && shownB.ev[0] === 'Why: ' + SAID('I should do one') && shownB.buttons.every(b => b === 'Keep Delete'),
        'each proposed goal shows "Suggested by AI", its evidence, and Keep and Delete');
      ok(await t.run(`(() => { const c = ${cardOf('AI PROJECT')}; return !!c && c.querySelector('.prop').textContent.includes('Suggested by AI') && c.querySelector('.prop-ev').textContent === 'Why: ' + ${JSON.stringify(SAID('start a new project'))}; })()`),
        'the proposed project shows "Suggested by AI" and its evidence too');
      const keepSel = `${cardOf(B.name)}.querySelectorAll('.prop')[0].querySelector('.fbtn')`;
      await t.run(`(${keepSel}).click(), true`);
      await t.until(`(${stored}).then(s => { const g = JSON.parse(s).projects[1].goals.find(g => g.t === 'AI GOAL ONE'); return g && !g.proposed_new; })`, 'the Keep');
      await t.run(`(${cardOf(B.name)}.querySelectorAll('.prop')[0].querySelector('.danger')).click(), true`);
      await t.until(`(${stored}).then(s => !JSON.parse(s).projects[1].goals.some(g => g.t === 'AI GOAL TWO'))`, 'the Delete');
      await t.run(`(${cardOf('AI PROJECT')}.querySelector('.prop .danger')).click(), true`);
      await t.until(`(${stored}).then(s => !JSON.parse(s).projects.some(p => p.name === 'AI PROJECT'))`, 'the project Delete');
      fs.writeFileSync(FILE, await t.run(stored));
      f = file();
      const kb = f.projects[1], kept = kb.goals.find(g => g.t === 'AI GOAL ONE');
      ok(kept && !('proposed_new' in kept) && kept.prov.t.by === 'claude' && kb.history.some(h => h.field === 'goal:kept' && h.by === 'craig' && h.after === 'AI GOAL ONE'),
        'Keep clears proposed_new, keeps the goal, and logs "goal:kept" in the history');
      const delH = kb.history.find(h => h.field === 'goal:deleted');
      ok(!kb.goals.some(g => g.t === 'AI GOAL TWO') && delH && delH.by === 'craig' && delH.before === 'AI GOAL TWO' && delH.proposed_new === true && delH.evidence === SAID('and two'),
        'Delete removes the goal and records the deletion in the project\'s history, with the evidence');
      const delP = (f.history || []).find(h => h.field === 'project:deleted');
      ok(!f.projects.some(p => p.name === 'AI PROJECT') && delP && delP.before === 'AI PROJECT' && delP.proposed_new === true,
        'deleting the proposed project removes it and records it in the file\'s own history');
      ok(kb.goals.find(g => g.t === 'AI GOAL THREE').proposed_new === true, 'the proposal not acted on is still waiting');
      noteHistory('keep and delete');
      await t.run(`(() => { const h = [...${cardOf(B.name)}.querySelectorAll('.tbtn')].find(b => b.textContent.trim() === 'Changes'); h.click(); return true; })()`);
      await sleep(200);
      ok(await t.run(`[...${cardOf(B.name)}.querySelectorAll('.hist-row .log-d')].map(r => r.textContent).join('|')`).then(s => /New goal deleted/.test(s) && /New goal kept/.test(s) && /New goal proposed/.test(s)),
        'Changes names them: New goal proposed, kept, deleted');
      // Check-in evidence on the page
      await t.run(`(${cardOf(B.name)}.querySelectorAll('.tbtn').forEach(b => { if (b.textContent.startsWith('Show check-ins')) b.click(); }), true)`);
      await sleep(150);
      const evs = await t.run(`[...${cardOf(B.name)}.querySelectorAll('.log-ev')].map(e => e.textContent + ' | ' + ((e.querySelector('a') || {}).href || ''))`);
      ok(evs[0] === 'Evidence: 412 visitors | ' && evs[1] === 'Evidence: https://storyhold.net/stats | https://storyhold.net/stats', 'a check-in\'s evidence shows under its text, a link as a link');

      // Changes view
      await t.run(`(${cardOf(A.name)}.querySelectorAll('.tbtn').forEach(b => { if (b.textContent.trim() === 'Changes') b.click(); }), true)`);
      await sleep(150);
      const rows = await t.run(`[...${cardOf(A.name)}.querySelectorAll('.hist-row')].map(r => r.querySelector('.who').textContent + ' | ' + r.querySelector('.log-d').textContent + ' | ' + r.querySelector('.log-t').textContent)`);
      ok(rows.length === 5 && rows[0].startsWith('Craig') && rows[0].includes('Next step') && rows.slice(1).every(r => r.startsWith('Claude')), 'Changes lists the project\'s history newest first, each row marked Claude or Craig');
      ok(rows.some(r => r.includes('Goal 1')) && rows.some(r => r.includes('Check-in')), 'and names each line (' + rows.length + ' rows)');

      // The page never writes over a change Claude made meanwhile.
      const outside = JSON.parse(await t.run(stored));
      outside.projects[0].aim = 'CHANGED OUTSIDE';
      const outsideText = JSON.stringify(outside, null, 2) + '\n';
      await t.run(`StoryholdStore.write('ai-context/objectives.json', ${JSON.stringify(outsideText)}).then(() => true)`);
      await t.click(`.card .goal-t.sline`);
      await t.run(setValue('.ied textarea', 'SHOULD NOT LAND'));
      await t.click('.ied .fbtn');
      await sleep(400);
      const after = await t.run(`(async () => ({ s: await ${stored}, warn: document.querySelector('.save .warn') ? document.querySelector('.save .warn').textContent : '',
        aim: document.querySelector('.card .aim').textContent }))()`);
      ok(after.s === outsideText && /changed outside this page/.test(after.warn) && after.aim.includes('CHANGED OUTSIDE'), 'if the file changed since the page read it, Save reloads it and writes nothing over it');
    } finally { await t.close(); }

    // ---- Claude reads back Craig's wording ----
    console.log('Claude reads back');
    const edits = await mcp.call('get_objective_edits', {});
    const e1 = edits.edits.find(e => e.field === 'next_step');
    ok(e1 && e1.project === A.name && e1.claude_text === s1.now && e1.craig_text === 'CRAIG NEXT, in his words' && /T.*Z$/.test(e1.date), 'get_objective_edits returns Claude\'s and Craig\'s wording, with the project, field and date');
    ok(edits.count === 2 && edits.edits.some(e => e.field === 'goal_status:1' && e.claude_text === bStatus && e.craig_text === 'Stalled'), 'and only the lines Craig changed (the status edit too); untouched suggestions are not listed');
    ok((await mcp.call('get_objective_edits', { since: '2999-01-01' })).count === 0 && (await mcp.call('get_objective_edits', { since: new Date().toISOString().slice(0, 10) })).count === 2, 'since filters by date');
    ok(/YYYY-MM-DD/.test((await mcp.call('get_objective_edits', { since: 'last week' })).error || ''), 'a since that is not a date is refused');

    const frozen = text();
    const again = await mcp.call('suggest_objective_update', { project: A.name, field: 'next_step', text: 'CLAUDE TRIES AGAIN', evidence: 'e' });
    ok(again.error === 'Craig edited this; read get_objectives first', 'a second suggestion on a line Craig edited is refused: "' + again.error + '"');
    ok(text() === frozen, 'and nothing changes');
    const reSuggest = await mcp.call('suggest_objective_update', { project: A.name, field: 'goal:1', text: 'CLAUDE GOAL ONE, revised', evidence: 'e' });
    ok(reSuggest.done && file().projects[0].goals[0].prov.t.by === 'claude', 'a suggestion Craig left alone can still be revised by Claude');
    noteHistory('revision');
    ok((await mcp.call('get_objectives', {})).projects[0].next_step_by === 'craig', 'get_objectives now marks the edited line "craig"');
    ok(histories.length >= 6, 'history only grew, at every step (' + histories.length + ' snapshots, each one the one before plus new entries)');

    // ---- Deleted proposals are not proposed again ----
    console.log('Deleted proposals');
    const before4 = text();
    const again1 = await mcp.call('suggest_new_objective', { project: B.name, kind: 'goal', text: 'ai goal two', evidence: SAID('two again') });
    const again2 = await mcp.call('suggest_new_objective', { project: '', kind: 'project', text: 'AI Project', evidence: SAID('again') });
    ok(again1.error && /deleted this proposal/.test(again1.error) && again2.error && /deleted this proposal/.test(again2.error) && text() === before4,
      'a deleted goal or project proposed again (in any case) is refused: "' + again1.error + '"');
    const rp = (await mcp.call('get_objectives', {})).rejected_proposals;
    ok(rp.length === 2 && rp.some(r => r.kind === 'goal' && r.project === B.name && r.text === 'AI GOAL TWO') && rp.some(r => r.kind === 'project' && r.text === 'AI PROJECT'),
      'get_objectives lists both in rejected_proposals, so an AI can see what Craig already turned down');
    const n4 = await mcp.call('suggest_new_objective', { project: B.name, kind: 'goal', text: 'AI GOAL FOUR', evidence: SAID('and four') });
    ok(n4.done && n4.pending_proposals === 2, 'once Craig has kept or deleted some, there is room for new proposals again');
    noteHistory('after');

    // ---- propose_checkin is as it was ----
    console.log('propose_checkin');
    const beforeProposal = text();
    const res = await mcp.call('propose_checkin', { summary: 'Test proposal.', changes: [{ title: 'Test only', objective: 'Check proposals still file.' }] });
    const filed = path.join(HOLD, res.filed);
    ok(fs.existsSync(filed) && path.dirname(filed) === path.join(HOLD, 'ai-context/pending') && JSON.parse(fs.readFileSync(filed, 'utf8')).status === 'pending', 'propose_checkin still files a pending proposal: ' + res.filed);
    ok(text() === beforeProposal && /Filed for review only/.test(res.note), 'and changes nothing in objectives.json');

    ok(fs.readFileSync(path.join(REPO, 'ai-context/objectives.json'), 'utf8') === REAL_AT_START, 'the real objectives.json was not touched');
  } finally {
    if (mcp) mcp.stop();
    if (chrome) await new Promise(r => { chrome.proc.once('exit', r); chrome.proc.kill(); });
    server.close();
    try { fs.rmSync(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
    catch (e) { console.warn('  (could not remove ' + WORK + ': ' + e.code + ')'); }
  }
  console.log('\nAll ' + checks + ' objectives checks passed.');
})().catch(e => { console.error('\nFAILED: ' + e.message); process.exit(1); });
