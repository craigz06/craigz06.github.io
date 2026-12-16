// End to end: two moderators, their family copies, their change zips, and the
// admin's review. Works on a throwaway master made from this folder's
// records; the real records are only read.
// Usage: node tests/family-roles/e2e.js <empty work folder>
global.self = globalThis;
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');
const REPO = path.resolve(__dirname, '../..');
const dir = require('./node-fs.js');
const Operators = global.StoryholdOperators = require(REPO + '/assets/operators.js');
const Records = global.StoryholdRecords = require(REPO + '/assets/records.js');
require(REPO + '/assets/places.js');
if (!global.StoryholdPlaces) global.StoryholdPlaces = require(REPO + '/assets/places.js');
const Changes = global.StoryholdChanges = require(REPO + '/assets/change-package.js');
require(REPO + '/assets/contrib-records.js');
const Contrib = global.StoryholdContrib, Places = global.StoryholdPlaces;
const JSZip = require(REPO + '/assets/vendor/jszip.min.js');

const WORK = path.resolve(process.argv[2] || '');
if (!process.argv[2] || (fs.existsSync(WORK) && fs.readdirSync(WORK).length)) { console.error('give an empty work folder'); process.exit(1); }
const MASTER = path.join(WORK, 'master');
fs.mkdirSync(MASTER, { recursive: true });
for (const f of ['people', 'places', 'stories', 'eras', 'jobs', 'photos']) fs.cpSync(path.join(REPO, f), path.join(MASTER, f), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
const admin = { id: 'test-admin', name: 'Test Admin', role: 'admin' };
const modA = { id: 'test-mod-a', name: 'Ann Tester', role: 'moderator' };
const modB = { id: 'test-mod-b', name: 'Bea Tester', role: 'moderator' };

const read = (root, p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
let checks = 0;
const ok = (cond, what) => { assert.ok(cond, what); checks++; console.log('  ok  ' + what); };
const refused = async (fn, what) => { let msg = ''; try { await fn(); } catch (e) { msg = e.message; } ok(!!msg, what + ' → “' + msg + '”'); };

// Write a record the way a page does.
async function save(root, folder, record) {
  const d = await dir(root).getDirectoryHandle(folder, { create: true });
  const name = record.id + '.json';
  const text = await Records.prepare(d, name, JSON.stringify(record));
  const out = await (await d.getFileHandle(name, { create: true })).createWritable();
  await out.write(text); await out.close();
  const files = fs.readdirSync(path.join(root, folder)).filter(f => f.endsWith('.json') && f !== 'index.json').sort();
  const index = await Records.prepare(d, 'index.json', JSON.stringify({ files }, null, 2));
  fs.writeFileSync(path.join(root, folder, 'index.json'), index);
  return JSON.parse(text);
}

(async () => {
  const firstEra = () => read(MASTER, 'eras/index.json').files.find(f => f.endsWith('.json'));
  // An existing, public person both moderators will propose to change.
  const targetId = 'graham-gerrels';
  const target = read(MASTER, 'people/' + targetId + '.json');
  const existingStory = read(MASTER, 'stories/' + read(MASTER, 'stories/index.json').files.find(f => f.endsWith('.json')));
  // Something pending and something private, which no family copy may carry.
  fs.writeFileSync(path.join(MASTER, 'stories/zz-pending-secret.json'), JSON.stringify({ id: 'zz-pending-secret', title: 'PENDING SECRET', tags: ['holding'], people: [] }));
  fs.mkdirSync(path.join(MASTER, 'contributions/inbox/records/zz'), { recursive: true });
  fs.writeFileSync(path.join(MASTER, 'contributions/inbox/records/zz/secret.json'), '"PENDING SECRET"');
  fs.mkdirSync(path.join(MASTER, 'ai-context'), { recursive: true });
  fs.writeFileSync(path.join(MASTER, 'ai-context/primer.md'), 'PRIVATE PRIMER');
  const hash = await Operators.hashPasscode('test-passcode-1', 'abc');
  fs.writeFileSync(path.join(MASTER, 'operators.json'), JSON.stringify({ version: 1, copy_id: 'test-master', operators: [Object.assign({ salt: 'abc', hash }, admin), Object.assign({ salt: 'abc', hash }, modA), Object.assign({ salt: '', hash: '' }, modB)] }, null, 2));

  console.log('Passcodes');
  ok(await Operators.checkPasscode({ salt: 'abc', hash }, 'test-passcode-1'), 'the right passcode is accepted');
  ok(!(await Operators.checkPasscode({ salt: 'abc', hash }, 'test-passcode-2')), 'a wrong passcode is refused');
  ok(!fs.readFileSync(path.join(MASTER, 'operators.json'), 'utf8').includes('test-passcode'), 'no passcode is stored in plain text');

  console.log('Unused uploads');
  const gone = [], fake = name => ({ name });
  const take = (folder, name) => Operators.trackUpload(fake(folder), name, async function (n) { gone.push(this.name + '/' + n); });
  take('photos', 'orphan.jpg'); take('photos', 'orphan.json'); take('photos', 'used.jpg'); take('photos', 'used.json');
  take('photos', 'note-on-an-old-picture.json'); take('videos', 'clip.mp4'); take('videos', 'clip.poster.jpg'); take('videos', 'lost.mp4'); take('videos', 'lost.poster.jpg');
  Operators.noteSaved(JSON.stringify({ photos: ['used.jpg'], hero_video: 'clip.mp4' }, null, 2));
  await Operators.discardUploads();
  ok(gone.sort().join() === 'photos/orphan.jpg,photos/orphan.json,videos/lost.mp4,videos/lost.poster.jpg', 'only files no saved record names are removed; used files and notes on older pictures stay');
  gone.length = 0; await Operators.discardUploads();
  ok(!gone.length, 'nothing is removed twice');

  console.log('Family copies');
  const copies = {};
  for (const m of [modA, modB]) {
    copies[m.id] = path.join(WORK, 'copy-' + m.id);
    const r = spawnSync(process.execPath, [REPO + '/tools/make-family-copy.js', m.id, '--root', MASTER, '--out', copies[m.id]], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
  }
  const A = copies[modA.id], B = copies[modB.id];
  const grep = (root, text) => spawnSync('grep', ['-rIl', text, root], { encoding: 'utf8' }).stdout.trim();
  ok(!grep(A, 'PENDING SECRET') && !grep(A, 'PRIVATE PRIMER'), 'no pending item or AI Context file is in the copy');
  ok(!fs.existsSync(path.join(A, 'contributions')) && !fs.existsSync(path.join(A, 'editor/import-review.html')), 'no holding area or Import Review page');
  ok(!fs.readFileSync(path.join(A, 'lifeline.html'), 'utf8').includes("activeCategory === 'holding'\">"), 'the Import/Export screen is cut out of the home page');
  const famA = JSON.parse(fs.readFileSync(path.join(A, 'lifeline.html'), 'utf8').match(/__STORYHOLD_FAMILY__ = (\{.*?\});/)[1]);
  ok(famA.operator === modA.id && famA.name === modA.name && famA.rail.eras === false, 'the copy centers on its moderator, by name, with eras hidden');
  const opsA = read(A, 'operators.json');
  ok(opsA.operators.length === 1 && opsA.operators[0].id === modA.id && !opsA.operators[0].hash && !grep(A, hash), 'the copy lists only its moderator; no admin entry or hash');
  const quiet = (await Changes.collect(dir(A), modA)).manifest;
  ok(quiet.items.length === 0, 'an untouched copy has nothing to send');

  console.log('Moderator A works in her copy');
  Operators.useOperator(modA);
  const place = await (async () => {
    const draft = { id: Records.newId('test-person-nora'), name: 'Nora Testperson', public: true, stories: [], placesLived: ['12 Test Orchard Lane, Testville, NC'] };
    const placesDir = await dir(A).getDirectoryHandle('places');
    await Places.applyResidences(placesDir, draft, { choose: async () => 'new' });
    const saved = await save(A, 'people', draft);
    return { person: saved, placeId: saved.residences[0].place_id };
  })();
  const nora = place.person;
  ok(nora.created_by === modA.id && nora.edited_by === modA.id && !isNaN(Date.parse(nora.edited_at)), 'a new person is stamped with her id and an ISO time');
  ok(read(A, 'places/' + place.placeId + '.json').created_by === modA.id, 'the new place is stamped too');
  fs.writeFileSync(path.join(A, 'photos/test-picture-a1.png'), Buffer.from('89504e470d0a1a0a-test', 'utf8'));
  const story = await save(A, 'stories', { id: Records.newId('test-orchard-story'), type: 'story', title: 'The orchard (test)', people: [nora.id, targetId], photos: ['test-picture-a1.png'], description: 'A test story.' });
  await save(A, 'people', Object.assign(read(A, 'people/' + nora.id + '.json'), { stories: [story.id] }));
  const twin = await save(A, 'people', { id: Records.newId('graham-gerrels'), name: target.name, public: true, stories: [] });
  const proposed = await save(A, 'people', Object.assign(read(A, 'people/' + targetId + '.json'), { biography: 'Moderator A biography.', occupation: 'Beekeeper (test)' }));
  ok(proposed.edited_by === modA.id && !proposed.created_by, 'her proposal is stamped, and she is not made the creator');
  ok(read(MASTER, 'people/' + targetId + '.json').biography === target.biography, 'the master is untouched by her proposal');
  await save(A, 'stories', Object.assign(read(A, 'stories/' + story.id + '.json'), { description: 'A test story, corrected by its author.' }));
  ok(true, 'she can edit a record she created');
  await refused(() => save(A, 'stories', Object.assign(read(A, 'stories/' + existingStory.id + '.json'), { title: 'Changed' })), 'she cannot edit a story that was already there');
  await refused(() => save(A, 'eras', Object.assign(read(A, 'eras/' + firstEra()), { title: 'Changed' })), 'she cannot edit eras');
  await refused(() => save(A, 'people', Object.assign(read(A, 'people/' + targetId + '.json'), { public: false })), 'she cannot change who is public');
  await refused(async () => { const d = await dir(A).getDirectoryHandle('stories'); await Records.prepare(d, 'index.json', JSON.stringify({ files: [] })); }, 'she cannot delete records by emptying an index');
  await refused(() => Contrib.approve(dir(MASTER), { submission: 'x', folder: 'people', file: 'x.json' }, {}), 'she cannot approve anything');

  console.log('Both export');
  const zipFor = async (root, who, now) => {
    const made = await Changes.build(dir(root), who, JSZip, { now });
    return { manifest: made.manifest, bytes: await made.zip.generateAsync({ type: 'nodebuffer' }) };
  };
  const packA = await zipFor(A, modA, new Date('2026-11-29T10:00:00Z'));
  Operators.useOperator(modB);
  await save(B, 'people', Object.assign(read(B, 'people/' + targetId + '.json'), { nickname: 'Gee (test)' }));
  const storyB = await save(B, 'stories', { id: Records.newId('test-b-story'), type: 'story', title: 'B story (test)', people: [targetId], description: 'To be rejected.' });
  const packB = await zipFor(B, modB, new Date('2026-11-29T10:05:00Z'));
  const summary = m => m.items.map(i => i.kind + ' ' + i.type + ' ' + i.record_id).sort();
  console.log('  A sends:', summary(packA.manifest));
  console.log('  B sends:', summary(packB.manifest));
  ok(packA.manifest.items.length === 5 && packB.manifest.items.length === 2, 'each package holds exactly what that person added or edited');
  const editItem = packA.manifest.items.find(i => i.record_id === targetId);
  ok(editItem.kind === 'edited' && editItem.before.biography === target.biography && editItem.after.biography === 'Moderator A biography.', 'an edit carries before and after values');
  ok(packA.manifest.operator.id === modA.id && packA.manifest.snapshot.id === opsA.copy_id, 'the manifest names the operator and the snapshot');

  console.log('The admin changes the same person in the master, then reviews');
  Operators.useOperator(admin);
  await save(MASTER, 'people', Object.assign(read(MASTER, 'people/' + targetId + '.json'), { biography: 'Admin biography, written after the snapshot.' }));
  const masterRecords = () => spawnSync('bash', ['-c', 'cd "$1" && find people places stories photos -type f -exec shasum {} + | sort -k2', 'x', MASTER], { encoding: 'utf8' }).stdout;
  const before = masterRecords();
  const M = dir(MASTER);
  await Changes.load(M, packA.bytes, JSZip);
  await Changes.load(M, packB.bytes, JSZip);
  fs.rmSync(path.join(MASTER, 'contributions/inbox/records/zz'), { recursive: true });
  let waiting = (await Contrib.scan(M)).flatMap(s => s.items);
  ok(masterRecords() === before, 'loading and listing change no master record or picture');
  ok(waiting.length === 7 && waiting.every(i => i.family && i.from && i.family.edited_at), 'all 7 items wait, each with who made it and when');
  const item = (id, who) => waiting.find(i => i.id === id && (!who || i.family.operator.id === who));
  const conflicted = item(targetId, modA.id);
  const bio = conflicted.fields.find(f => f.name === 'biography'), job = conflicted.fields.find(f => f.name === 'occupation');
  ok(bio.conflict && !bio.safe && bio.base === target.biography && bio.before.startsWith('Admin biography'), 'the biography is flagged as a conflict, left unticked, with all three versions');
  ok(!job.conflict && job.safe, 'her other change is not a conflict');
  ok(item(twin.id).duplicates.length > 0 && item(twin.id).warnings.some(w => /duplicate person/.test(w)), 'the second “' + target.name + '” is flagged as a possible duplicate');
  ok(item(story.id).blockers.length > 0, 'her story waits until the new person is decided');
  ok(item(targetId, modB.id).fields.map(f => f.name).join() === 'nickname', 'B’s edit offers only what B changed, not the admin’s newer biography');

  console.log('Decisions');
  const again = async () => { waiting = (await Contrib.scan(M)).flatMap(s => s.items); };
  const accept = async (id, fields, who) => { await again(); const i = item(id, who); const r = await Contrib.approve(M, i, { fields: fields || i.fields.filter(f => f.safe).map(f => f.name), choose: async () => 'new' }); assert.ok(r.done); };
  await accept(place.placeId);
  await accept(nora.id);
  await accept(story.id);
  await again(); await Contrib.reject(M, item(twin.id));
  await again(); await Contrib.reject(M, item(storyB.id));
  // Resolve the conflict: reword, then accept.
  await again();
  await Contrib.saveEdit(M, item(targetId, modA.id), { biography: 'Merged biography, both versions.' });
  await again();
  const reworded = item(targetId, modA.id);
  ok(reworded.family.edited && reworded.fields.find(f => f.name === 'biography').after === 'Merged biography, both versions.', '“Edit then accept” shows the admin’s wording before it is accepted');
  await accept(targetId, ['biography', 'occupation'], modA.id);
  const logAfterA = fs.readFileSync(path.join(MASTER, 'contributions/merge-log.jsonl'), 'utf8');
  await accept(targetId, null, modB.id);

  console.log('The master');
  const mNora = read(MASTER, 'people/' + nora.id + '.json'), mStory = read(MASTER, 'stories/' + story.id + '.json'), mTarget = read(MASTER, 'people/' + targetId + '.json'), mPlace = read(MASTER, 'places/' + place.placeId + '.json');
  ok(mNora.created_by === modA.id && mNora.edited_at && mNora.stories.includes(story.id) && mNora.residences[0].place_id === place.placeId, 'the new person is in, credited to her, linked to the story and the place');
  ok(mPlace.residents.includes(nora.id) && mPlace.created_by === modA.id, 'the new place is in, with Nora as resident');
  ok(mStory.created_by === modA.id && mStory.edited_by === modA.id && mStory.description === 'A test story, corrected by its author.', 'the story is in as she last wrote it');
  ok(fs.existsSync(path.join(MASTER, 'photos/test-picture-a1.png')), 'its picture was copied');
  ok(mTarget.biography === 'Merged biography, both versions.' && mTarget.occupation === 'Beekeeper (test)' && mTarget.nickname === 'Gee (test)', 'the conflict is resolved with the merged wording; both moderators’ other changes are in');
  ok(mTarget.edited_by === modB.id && mTarget.stories.includes(story.id) && !mTarget.stories.includes(storyB.id), 'the last accepted author is stamped; the accepted story is linked, the rejected one is not');
  ok(!fs.existsSync(path.join(MASTER, 'people/' + twin.id + '.json')) && !fs.existsSync(path.join(MASTER, 'stories/' + storyB.id + '.json')), 'rejected items never reached the master');

  console.log('The merge log');
  const logText = fs.readFileSync(path.join(MASTER, 'contributions/merge-log.jsonl'), 'utf8');
  const log = logText.trim().split('\n').map(JSON.parse);
  ok(logText.startsWith(logAfterA), 'earlier lines are unchanged: the log only grows');
  ok(log.length === 7 && log.every(l => l.at && l.by === admin.id && l.operator && l.record_id && l.decision), '7 lines, each with who, what, when and the decision');
  console.log(log.map(l => '    ' + [l.decision, l.operator, l.folder, l.record_id].join('  ')).join('\n'));
  const merged = log.find(l => l.decision === 'accepted-with-edits');
  ok(merged && merged.sent.after.biography === 'Moderator A biography.' && merged.written.biography === 'Merged biography, both versions.' && merged.conflicts.some(c => c.field === 'biography' && c.took === 'theirs'), 'the reworded decision records what was sent, what was written and the conflict');

  console.log('Sending again');
  const second = await Changes.load(M, packA.bytes, JSZip);
  ok(second.loaded === 0 && second.skipped === 5, 'the same zip again: nothing is loaded');
  Operators.useOperator(modA);
  const re = await zipFor(A, modA, new Date('2026-11-30T09:00:00Z'));
  Operators.useOperator(admin);
  const third = await Changes.load(M, re.bytes, JSZip);
  ok(third.loaded === 0, 're-exporting from the same old copy brings back nothing already decided');
  Operators.useOperator(modA);
  await save(A, 'stories', Object.assign(read(A, 'stories/' + story.id + '.json'), { title: 'The orchard, renamed (test)' }));
  const next = await zipFor(A, modA, new Date('2026-11-30T09:30:00Z'));
  Operators.useOperator(admin);
  const fourth = await Changes.load(M, next.bytes, JSZip);
  await again();
  ok(fourth.loaded === 1 && waiting.length === 1 && waiting[0].family.kind === 'edited' && waiting[0].fields.map(f => f.name).join() === 'title', 'a later edit to an accepted story comes through as just that edit');
  await Contrib.reject(M, waiting[0]);

  console.log('A new snapshot');
  const fresh = path.join(WORK, 'copy-next');
  const r = spawnSync(process.execPath, [REPO + '/tools/make-family-copy.js', modA.id, '--root', MASTER, '--out', fresh], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  Operators.useOperator(modA);
  ok((await Changes.collect(dir(fresh), modA)).manifest.items.length === 0, 'a new copy made after merging has nothing to send');
  const refuse = spawnSync(process.execPath, [REPO + '/tools/make-family-copy.js', modA.id, '--root', MASTER, '--out', fresh], { encoding: 'utf8' });
  ok(refuse.status !== 0, 'the builder never writes over an existing copy');

  console.log('\nAll ' + checks + ' checks passed.');
})().catch(e => { console.error('\nFAILED:', e.message || e); process.exit(1); });
