#!/usr/bin/env node
'use strict';

// Static-site generator for Storyhold.
//
// Reads the same JSON data view/person-data.js fetches at runtime, bakes
// it into a copy of view/person.html per person (window.__ARCHIVE_DATA__
// instead of fetch()), and copies only the photos/videos those pages
// actually reference. Output lands in archive/ — zip it or copy it to an
// SD card, open archive/index.html, no server required.
//
// Run: node generate-archive.js

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { spawnSync } = require('child_process');

// Same convention tools/compress-photos.js applies to photos/ itself and
// compressImageBlob() applies client-side at paste time — enforced here too
// so every baked archive is capped regardless of the source file's size,
// not just photos added after either of those existed.
const PHOTO_LONG_EDGE_MAX = 2000;
const PHOTO_QUALITY = 85;
const COMPRESSIBLE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.gif', '.bmp', '.tif', '.tiff']);

const ROOT = __dirname;
const { renderMarkdown } = require('./assets/markdown.js');
const FamilyRail = require('./assets/family-rail.js');
const StoryholdKit = require('./assets/ai-kit.js');
const KIT_OWNER = require('./assets/kit-owner.js');
const { compressVideos } = require('./tools/compress-videos.js');
const OUT = path.join(ROOT, 'archive');
// Craig's own AI primer (primer, intentions, goals, and the one-file primer) is
// built here, never into archive/, so it stays on this machine. Git-ignored.
const LOCAL_AI_DIR = path.join(ROOT, 'ai-context', 'built');
const PRIVATE_AI_FILES = ['primer.md', 'primer.txt', 'intentions.md', 'intentions.txt', 'goals.md', 'goals.txt', 'prompts.md', 'prompts.txt', 'lifeline-ai-kit.txt', 'lifeline-ai-kit-full.txt'];
// Everyone else's AI primer: kits/<person-id>/ holds the primer.txt,
// intentions.txt and goals.txt they made with kit-interview-prompt.txt.
// Each is combined into archive/kits/<person-id>.txt for their person page.
const KITS_DIR = path.join(ROOT, 'kits');
const KIT_PARTS = ['primer.txt', 'intentions.txt', 'goals.txt'];
const FOLDERS = ['eras', 'jobs', 'stories', 'photos', 'cars', 'art', 'architecture', 'inventions', 'books'];
// The sitemap protocol and robots.txt's Sitemap: line both require an
// absolute URL -- there's no relative-URL form for either, so the deploy
// domain has to be a real string somewhere. One constant, so a future
// custom-domain move (or a second environment) only needs updating here.
// Craig's own Storyhold lives at craig.storyhold.net since the Dec 2026 swap
// (storyhold.net is now the public web app). sites.json holds both addresses.
const SITE_ORIGIN = require('./sites.json').personal.origin;

// Person records list their stories by id; held (HOLDING) stories are never
// published, so their ids are dropped from every person record read here.
let heldStoryIds = null;
function heldIds() {
  if (!heldStoryIds) {
    const dir = path.join(ROOT, 'stories');
    heldStoryIds = new Set(fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json')
      .map(f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { return null; } })
      .filter(s => s && s.id && isHeldStory(s)).map(s => s.id));
  }
  return heldStoryIds;
}
let cardPhotoByPlace = null;
function placePhotos() {
  if (!cardPhotoByPlace) {
    const dir = path.join(ROOT, 'places');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json') && f !== 'index.json') : [];
    cardPhotoByPlace = new Map(files.map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
      .filter(r => r.photos && r.photos.length).map(r => [r.name, r.photos[0]]));
  }
  return cardPhotoByPlace;
}
function readJSON(p) {
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  // Who edited a record, and when, is never published.
  if (data) { delete data.created_by; delete data.edited_by; delete data.edited_at; }
  if (path.dirname(p) === path.join(ROOT, 'people') && data) {
    // Residences (dates and notes) aren't published; pages use the names in
    // placesLived, plus each shared place's card photo.
    delete data.residences;
    const cards = {};
    for (const name of data.placesLived || []) {
      if (placePhotos().has(name)) cards[name] = placePhotos().get(name);
    }
    if (Object.keys(cards).length) data.place_card_photos = cards;
  }
  if (path.dirname(p) === path.join(ROOT, 'people') && data && Array.isArray(data.stories)) {
    data.stories = data.stories.filter(id => !heldIds().has(id));
  }
  return data;
}
function tryReadJSON(p) { try { return readJSON(p); } catch (e) { return null; } }

// Local-only global override for the per-person "public" gate (see
// editor/visibility.html) -- lives at repo root, same directory the FSA
// folder picker connects to, so the admin panel and this Node script read
///write the exact same file with no path translation needed. Not tracked
// by git (.gitignore) and never inside archive/, so it can't reach the
// deploy zip regardless. Missing file or malformed value defaults to the
// switch being ON (existing per-person behavior, unchanged).
function loadVisibilityConfig() {
  const cfg = tryReadJSON(path.join(ROOT, 'visibility-config.json'));
  const on = !(cfg && cfg.familyPublicMasterSwitch === false);
  return { familyPublicMasterSwitch: on };
}
function isPersonPublic(person, masterOn) {
  return masterOn && person.public !== false;
}

function parseStartYear(years) {
  if (!years) return Infinity;
  const m = String(years).match(/(\d{4})/);
  return m ? parseInt(m[1], 10) : Infinity;
}

// Mirrors view/person-data.js's findRecordsForPerson() — keep in sync if
// that file's matching/sorting logic changes. Keep this whole file in
// sync with archive-builder.js — same algorithm, browser vs Node fs.
function findRecordsForPerson(folder, personId, person) {
  const idx = tryReadJSON(path.join(ROOT, folder, 'index.json'));
  if (!idx || !Array.isArray(idx.files)) return [];
  const matches = [];
  for (const filename of idx.files) {
    if (!filename || filename === '.gitkeep') continue;
    if (filename.endsWith('.json')) {
      const record = tryReadJSON(path.join(ROOT, folder, filename));
      if (!record || (folder === 'stories' && isHeldStory(record))) continue;
      const belongs = record.person_id === personId ||
        (Array.isArray(record.people) && record.people.includes(personId));
      if (belongs) matches.push(record);
    } else if (folder === 'photos' && person && Array.isArray(person.photos) && person.photos.includes(filename)) {
      matches.push({ id: filename, file: filename });
    }
  }
  if (folder === 'eras' || folder === 'jobs') {
    matches.sort((a, b) => {
      const ay = parseStartYear(a.years), by = parseStartYear(b.years);
      if (ay === by) return (a.id || '').localeCompare(b.id || '');
      return ay - by;
    });
  }
  // Mirrors view/person-data.js's stories sort_order handling — see that
  // file for the rationale (no date field, manual order only).
  if (folder === 'stories' && matches.some(m => typeof m.sort_order === 'number')) {
    matches.sort((a, b) => {
      const ao = typeof a.sort_order === 'number' ? a.sort_order : Infinity;
      const bo = typeof b.sort_order === 'number' ? b.sort_order : Infinity;
      return ao - bo;
    });
  }
  return matches;
}

// Mirrors view/person-data.js's loadPersonRecord().
function loadPersonRecord(personId) {
  const person = readJSON(path.join(ROOT, 'people', personId + '.json'));
  const sections = {};
  for (const folder of FOLDERS) sections[folder] = findRecordsForPerson(folder, personId, person);
  return { person, sections };
}

// Mirrors the related-people fetch loop in view/person.html's loadAll().
function relatedPeopleIds(person, sections) {
  const ids = new Set([
    ...(person.parents || []),
    ...(person.stepParents || []),
    ...(person.spouses || []),
    ...(person.children || []),
  ]);
  for (const s of (sections.stories || [])) (s.people || []).forEach(id => ids.add(id));
  return [...ids];
}

// The family tree in each person page's right rail (assets/family-rail.js)
// needs grandparents, siblings and grandchildren too. The same rules pick
// them here, and only what a tree card shows is baked: name, years, first
// photo and the family links. Private people (or everyone, when the master
// switch is off) keep their name and photo, as their pills on other pages
// do, but no dates, and their card isn't a link.
const treeMissingWarned = new Set();
function treePeopleFor(person, masterOn) {
  const got = FamilyRail.gatherSync(person.id, id => id === person.id ? person : tryReadJSON(path.join(ROOT, 'people', id + '.json')));
  for (const m of got.missing) {
    const k = m.from + '>' + m.id;
    if (!treeMissingWarned.has(k)) { treeMissingWarned.add(k); console.warn(`[family tree] people/${m.from}.json names "${m.id}", but people/${m.id}.json does not exist.`); }
  }
  const out = {};
  for (const [id, rec] of Object.entries(got.have)) {
    if (!rec) { out[id] = null; continue; }
    const pub = isPersonPublic(rec, masterOn);
    const first = Array.isArray(rec.photos) && typeof rec.photos[0] === 'string' && !/\.(mp4|mov|webm)$/i.test(rec.photos[0]) ? rec.photos[0] : null;
    out[id] = {
      id, name: rec.name || id,
      ...(pub && rec.birth ? { birth: { date: (rec.birth && rec.birth.date) || '' } } : {}),
      ...(pub && rec.death ? { death: { date: (rec.death && rec.death.date) || '' } } : {}),
      photos: first ? [first] : [],
      parents: rec.parents || [], children: rec.children || [], spouses: rec.spouses || [], siblings: rec.siblings || [],
      ...(pub ? {} : { public: false })
    };
  }
  return out;
}

function loadPeopleById(ids) {
  const map = {};
  for (const id of ids) {
    const p = tryReadJSON(path.join(ROOT, 'people', id + '.json'));
    if (p) map[id] = p;
  }
  return map;
}

// Mirrors every place person.html's template actually renders a <img>/
// <video> src. The Creations section (Craig-only) renders every image in
// architecture/art/cars/books/inventions, not just a thumbnail per record
// like the tile sections above it — so all of them need to be copied, not
// just the first per record. Same for the person's own photo gallery
// (person.html's galleryPhotos is photos.slice(1) — every photo past the
// hero — so the whole array needs to be walked, not just photos[0]) and
// the career/places/interests extra galleries. Only *related* people's
// avatars (photos[0], via resolvePerson()) are ever shown as a thumbnail
// on someone else's page, so those stay first-only. (Full record
// galleries on art.html/cars.html etc. still aren't baked into the
// archive themselves — see README.)
function collectReferencedMedia(person, sections, peopleById) {
  const files = new Set();

  if (person.photos && person.photos.length) person.photos.forEach(f => files.add(f));
  else if (sections.photos && sections.photos.length) sections.photos.forEach(r => { if (r.file) files.add(r.file); });

  (person.career_photos || []).forEach(f => files.add(f));
  Object.values(person.place_card_photos || {}).forEach(f => files.add(f));
  (person.places_photos || []).forEach(f => files.add(f));
  (person.interests_photos || []).forEach(f => files.add(f));

  Object.values(peopleById).forEach(p => {
    if (p.photos && p.photos.length) files.add(p.photos[0]);
  });

  (sections.eras || []).forEach(e => {
    if (e.photos && e.photos.length) files.add(e.photos[0]);
  });

  ['architecture', 'art', 'cars', 'books', 'inventions'].forEach(key => {
    (sections[key] || []).forEach(r => {
      const imgs = r.images || r.photos || [];
      imgs.forEach(img => files.add(img));
    });
  });

  return [...files];
}

// ---- Public-safe Storyhold bake ----
// lifeline.html (repo root) is the private, read-write Revisit page —
// full File System Access write capability, and Family/Friends/Quotes
// sections reading person.parents/spouses/children/etc. and story
// people[]/passed_to[] ids. There is no existing "public but Family
// stays private" precedent to follow here (checked: view/person.html's
// own baked archive pages DO include full family data — parents,
// spouses, children ids are all present in that template's own
// __ARCHIVE_DATA__, and README.md calls person.html itself
// "public-facing" with no family exclusion). So this is new,
// purpose-built stripping, not a reuse of an existing pattern — modeled
// instead on how contribute.html is already "architecturally unlike
// every other page here on purpose" (a genuinely separate standalone
// file) rather than a flag/branch on the private template, since the
// requirement (actually remove write UI and family/friend/quote
// content from the shipped output, not hide it) can't be met by baking
// restricted data into the SAME template that still contains all the
// write-capable/family-rendering markup and JS.
//
// lifeline-public.html (repo root) is that separate template. This
// strips at the DATA level, not just the template level, so nothing
// leaks even via page-source JSON: person is reduced to only the
// fields the public template reads (no parents/stepParents/spouses/
// children/siblings/stepSiblings), stories tagged "quote" are dropped
// entirely, and every included story's people/passed_to id arrays are
// zeroed out (see stripStoryForPublic) rather than merely left
// unrendered.
const LIFELINE_PERSON_ID = 'craig-colin-cline';
const LIFELINE_PUBLIC_FIELDS = ['id', 'name', 'nickname', 'birth', 'death', 'biography', 'occupation', 'education', 'photos', 'hero_video', 'placesLived'];

function stripStoryForPublic(s) {
  return Object.assign({}, s, { people: [], passed_to: [] });
}

function loadLifelinePublicData() {
  const fullPerson = tryReadJSON(path.join(ROOT, 'people', LIFELINE_PERSON_ID + '.json'));
  if (!fullPerson) return null;

  const person = {};
  LIFELINE_PUBLIC_FIELDS.forEach(k => { person[k] = fullPerson[k]; });

  const eras = (fullPerson.eras || [])
    .map(id => tryReadJSON(path.join(ROOT, 'eras', id + '.json')))
    .filter(Boolean);

  const stories = (fullPerson.stories || [])
    .map(id => tryReadJSON(path.join(ROOT, 'stories', id + '.json')))
    .filter(Boolean)
    .filter(s => !isHeldStory(s))
    .filter(s => !(s.tags || []).includes('quote'))
    .map(stripStoryForPublic);

  const jobs = findRecordsForPerson('jobs', LIFELINE_PERSON_ID, fullPerson)
    .sort((a, b) => parseStartYear(a.years) - parseStartYear(b.years));
  const cars = findRecordsForPerson('cars', LIFELINE_PERSON_ID, fullPerson);
  const art = findRecordsForPerson('art', LIFELINE_PERSON_ID, fullPerson);
  const inventions = findRecordsForPerson('inventions', LIFELINE_PERSON_ID, fullPerson);

  return { person, eras, stories, jobs, cars, art, inventions };
}

// Explicit, not relying on the person-page bake's own media collection
// having already covered Craig incidentally — same "collect exactly
// what this page needs" discipline the era-baking loop below already
// applies for the same reason (see its own comment).
function collectLifelinePublicMedia(data) {
  const photos = new Set();
  const videos = new Set();
  const storyFiles = new Set();

  (data.person.photos || []).forEach(f => photos.add(f));
  if (data.person.portrait) photos.add(data.person.portrait);
  if (data.person.hero_video) videos.add(data.person.hero_video);

  data.eras.forEach(e => {
    if (e.photos && e.photos.length) photos.add(e.photos[0]);
    if (e.hero_video) videos.add(e.hero_video);
  });

  data.jobs.forEach(j => {
    if (j.logo) photos.add(j.logo);
    else if (j.photos && j.photos.length) photos.add(j.photos[0]);
  });

  data.stories.forEach(s => {
    (s.photos || []).forEach(f => photos.add(f));
    if (s.hero_video) videos.add(s.hero_video);
    (s.attachments || []).forEach(f => storyFiles.add(f));
  });

  ['cars', 'art', 'inventions', 'cooperation'].forEach(key => {
    (data[key] || []).forEach(r => {
      const imgs = r.images || r.photos || [];
      if (imgs.length) photos.add(imgs[0]);
    });
  });

  return { photos: [...photos], videos: [...videos], storyFiles: [...storyFiles] };
}

function bakeLifelinePublicHTML(templateSrc, data) {
  const dataScript = `<script>window.__ARCHIVE_DATA__ = ${safeJSONForScript(data)};</script>`;
  return templateSrc.replace(
    '<script src="assets/vendor/vue.global.prod.js"></script>',
    '<script src="assets/vendor/vue.global.prod.js"></script>\n' + dataScript
  );
}

// ---- Full (family-included) Storyhold bake ----
// The stripped path above (loadLifelinePublicData + lifeline-public.html)
// is kept in the codebase but no longer wired into the bake — the deploy
// now ships the real private template lifeline.html, Family/Friends/
// Quotes included. This loader mirrors lifeline.html's own loadAll()
// live-fetch traversal exactly so the injected __ARCHIVE_DATA__ is a
// drop-in replacement for those fetch() calls:
//   - the COMPLETE person record (every family id field, not a whitelist)
//   - its eras, and ALL its stories (quote-tagged included, people[]/
//     passed_to[] left intact)
//   - jobs/cars/art/inventions for the rail
//   - peopleById covering every story-referenced person + the whole
//     family tree (parents/stepParents/spouses/children/siblings/
//     stepSiblings) + derived grandparents (parents-of-parents), so
//     familyBoxGroups resolves names/avatars and the Friends rail can
//     read each person's `relationship`.
const LIFELINE_FAMILY_ID_FIELDS = ['parents', 'stepParents', 'spouses', 'children', 'siblings', 'stepSiblings'];

// AI-suggested links (curated/*.json). The AI adds them straight to the
// stories they relate to; only "dismissed" ones are left out. Each baked pick carries its
// related stories as {id, title, href}: Craig's own stories link into
// Storyhold (?story=<id>); a family story links to its person's baked page,
// but only if that page was published (archive/view/<person>.html exists).
// Anything else (HOLDING, unpublished person) is left out, so a link
// never points at nothing. Call after the person pages are baked.
function loadApprovedPicks() {
  const lifelineIds = new Set((tryReadJSON(path.join(ROOT, 'people', LIFELINE_PERSON_ID + '.json')) || {}).stories || []);
  const relatedHref = st => {
    if (lifelineIds.has(st.id)) return '../lifeline.html?story=' + encodeURIComponent(st.id);
    const owner = (st.people || []).find(pid => fs.existsSync(path.join(OUT, 'view', pid + '.html')));
    return owner ? encodeURIComponent(owner) + '.html' : '';
  };
  return loadFolderRecords('curated')
    .filter(p => p.id && p.status !== 'dismissed')
    .sort((a, b) => String(b.found_at || '').localeCompare(String(a.found_at || '')) || String(b.published || '').localeCompare(String(a.published || '')))
    .map(p => ({
      id: p.id, title: p.title || '', type: p.type === 'video' ? 'video' : 'article', url: p.url || '',
      source: p.source || '', published: p.published || '', summary: p.summary || '', why: p.why || '', note: p.note || '',
      related_stories: (p.related_story_ids || [])
        .map(id => tryReadJSON(path.join(ROOT, 'stories', id + '.json')))
        .filter(st => st && st.id && !isHeldStory(st))
        .map(st => ({ id: st.id, title: st.title || st.id, href: relatedHref(st) }))
        .filter(r => r.href),
      status: p.status || 'suggested', found_at: p.found_at || ''
    }))
    // attached_to: the Storyhold stories a pick shows under (as a small
    // link); a pick with none is not shown anywhere.
    .map(p => ({ ...p, attached_to: p.related_stories.filter(r => r.href.startsWith('../lifeline.html')).map(r => r.id) }));
}

// Goals: ai-context/goals.md, read and split by StoryholdKit.parseGoals
// (assets/ai-kit.js) when the primer is built.

// AI Context: the three Markdown files in ai-context/ (primer.md, goals.md,
// intentions.md), each shown as a tab on view/ai-context.html. Image links
// inside are relative to ai-context/ (images/<file>); the standalone .md
// files get absolute URLs instead.
const AI_CONTEXT_DOCS = [
  { id: 'primer', title: 'Primer' },
  { id: 'goals', title: 'Goals' },
  { id: 'intentions', title: 'Intentions' },
  // Not a source file: the built lifeline-ai-kit.txt, shown so it can be copied.
  { id: 'ai-startup', title: 'Storyhold AI Primer', generated: 'lifeline-ai-kit.txt' }
];
function loadAIContextDocs() {
  return AI_CONTEXT_DOCS.map((d, i) => {
    const file = d.generated ? path.join(LOCAL_AI_DIR, d.generated) : path.join(ROOT, 'ai-context', d.id + '.md');
    return { ...d, sort_order: i, markdown: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '' };
  });
}
// Book layer: ai-context/book-analysis.json is Claude's read of Craig's
// book "Crossing Peachtree Creek" (third person, pen names): inferred
// attributes, maxims, a chapter-by-chapter episode index, a name_map and
// flags. Quirks live in quirks/quirks.json (source "book" for these), so
// Craig's own quirks can sit beside them. Confirming, editing or rejecting
// happens in editor/review-attributes.html; the bake only reads.
// Verbatim quotes keep the book's pen names; text written about them
// (summaries, era labels) uses the approved real names instead.
function loadBook() {
  return tryReadJSON(path.join(ROOT, 'ai-context', 'book-analysis.json'));
}
function loadQuirks() {
  return ((tryReadJSON(path.join(ROOT, 'quirks', 'quirks.json')) || {}).quirks || []);
}
function bookNameMapMd(book) {
  return 'Pen names in the book, and the real names Craig has approved:\n\n'
    + (book.name_map || []).map(n => `- ${n.book} = ${n.real}` + (n.note ? ` (${n.note})` : '')).join('\n')
    + '\n\nNames not listed here are as written in the book and not yet confirmed.';
}
function bookSourceLine(book) {
  const src = book.source || {};
  return `${src.title || 'Crossing Peachtree Creek'}, ${src.chapters_read} chapters, ${Number(src.words_read).toLocaleString('en-US')} words, ${src.coverage === 'all chapters, read in full' ? 'read in full' : (src.coverage || '')}.`;
}
// Core tier (maxims and confirmed attributes): bookCoreMd in
// assets/ai-kit.js, shared with the in-browser Copy Kit buttons.
// Full tier: the Book layer, (no longer published as context.md/context.txt),
// opening with the name_map since its quotes use pen names.
function bookLayerSections(book) {
  if (!book) return [];
  // Only the best lines go into context: the Maxims are in the core tier
  // above; the attributes, episode index and flags stay in data/book-analysis.json.
  const sections = [];
  const quirks = loadQuirks().filter(q => q.source === 'book' && !q.rejected);
  sections.push('### Quirks (verbatim lines from the book; the kind labels were assigned by Claude)\n\n'
    + quirks.map(q => `- "${q.text}" (${q.kind}; chapter "${q.chapter}")` + (q.confirmed ? ' [confirmed by Craig]' : '')).join('\n'));
  return sections;
}
function bookLayerHeader(book) {
  return `## Book layer\n\nSource: ${bookSourceLine(book)}\n\n${bookNameMapMd(book)}`;
}

// The Primer's {{goals}}/{{bio}}/{{book}} expansion and the Markdown ->
// plain-text conversion live in assets/ai-kit.js (StoryholdKit), shared
// with the in-browser "Copy … AI Primer" buttons so a copied kit is always
// exactly what this build would write.
const { markdownToPlainText } = StoryholdKit;

const OTHER_PEOPLES_ERAS = /alison-beechner|stevie-mcleod|life-in-hungry|claus-farm/;
// /goals.md, /primer.md and /primer.txt. The Primer is the one AI-facing
// document (the old Context profile is a section of it); the full-story
// context.md / context.txt files are retired and removed from archive/.
// Custom prompts (ai-context/prompts/index.json lists the files), added to
// the owner's primer as standing instructions. Local only, like the primer.
function loadPrompts() {
  const dir = path.join(ROOT, 'ai-context', 'prompts');
  const manifest = tryReadJSON(path.join(dir, 'index.json'));
  return ((manifest && manifest.prompts) || [])
    .filter(f => fs.existsSync(path.join(dir, f)))
    .map(f => ({ file: f, md: fs.readFileSync(path.join(dir, f), 'utf8') }));
}
function writePrimerFiles() {
  const aiDocs = loadAIContextDocs();
  const docById = id => aiDocs.find(d => d.id === id) || { markdown: '' };
  ['context.md', 'context.txt'].forEach(f => fs.rmSync(path.join(OUT, f), { force: true }));
  fs.readdirSync(OUT).filter(f => /^context-\d+\.md$/.test(f)).forEach(f => fs.rmSync(path.join(OUT, f)));
  // Craig's primer is local only: clear any copy an older build left in
  // archive/ (it is never cleared), then write to LOCAL_AI_DIR.
  PRIVATE_AI_FILES.forEach(f => fs.rmSync(path.join(OUT, f), { force: true }));
  fs.mkdirSync(LOCAL_AI_DIR, { recursive: true });
  // primer, intentions and goals (each as .md and .txt) plus the one-file
  // lifeline-ai-kit.txt, so the AI Context page can offer a single icon to
  // drag into an AI chat (browsers can only drag one file out of a page).
  // Built by StoryholdKit.buildKitFiles -- the same code the Copy Kit
  // buttons run in the browser.
  const intentionsSrc = path.join(ROOT, 'ai-context', 'intentions.md');
  const goalsSrc = path.join(ROOT, 'ai-context', 'goals.md');
  const person = tryReadJSON(path.join(ROOT, 'people', LIFELINE_PERSON_ID + '.json')) || {};
  const files = StoryholdKit.buildKitFiles({
    ownerName: KIT_OWNER.ownerName,
    bioFallbackName: KIT_OWNER.bioFallbackName,
    siteOrigin: KIT_OWNER.siteOrigin,
    primerMd: docById('primer').markdown,
    intentionsMd: fs.existsSync(intentionsSrc) ? fs.readFileSync(intentionsSrc, 'utf8') : null,
    goalsMd: fs.existsSync(goalsSrc) ? fs.readFileSync(goalsSrc, 'utf8') : null,
    person,
    eras: (person.eras || []).filter(id => !OTHER_PEOPLES_ERAS.test(id)).map(id => tryReadJSON(path.join(ROOT, 'eras', id + '.json'))),
    book: loadBook(),
    prompts: loadPrompts(),
    rolesSpec: tryReadJSON(path.join(ROOT, 'ai-context', 'roles-spec.json')),
    rolesOn: tryReadJSON(path.join(ROOT, 'ai-context', 'roles.json'))
  });
  // Prompts are inside the primer now; drop the separate files older builds wrote.
  ['prompts.md', 'prompts.txt'].forEach(f => fs.rmSync(path.join(LOCAL_AI_DIR, f), { force: true }));
  ['goals.md', 'goals.txt', 'primer.md', 'intentions.md', 'intentions.txt', 'primer.txt']
    .filter(f => files[f] != null)
    .forEach(f => fs.writeFileSync(path.join(LOCAL_AI_DIR, f), files[f]));
  fs.writeFileSync(path.join(LOCAL_AI_DIR, 'lifeline-ai-kit.txt'), files.kit);
  // The long version: whole intentions log and the full plan (goals).
  fs.writeFileSync(path.join(LOCAL_AI_DIR, 'lifeline-ai-kit-full.txt'), files.kitFull);
}

// Everyone else's kits, plus the interview prompt that makes one. Craig's
// id is skipped even if a kits/ folder exists for it: his primer stays local.
// Only people with a published page get one. Returns the ids that got a kit.
function writePersonKits(publishedIds) {
  fs.rmSync(path.join(OUT, 'kits'), { recursive: true, force: true });
  const promptSrc = path.join(ROOT, 'kit-interview-prompt.txt');
  if (fs.existsSync(promptSrc)) fs.copyFileSync(promptSrc, path.join(OUT, 'kit-interview-prompt.txt'));
  if (!fs.existsSync(KITS_DIR)) return [];
  const ids = [];
  fs.readdirSync(KITS_DIR, { withFileTypes: true })
    .filter(e => e.isDirectory() && e.name !== LIFELINE_PERSON_ID && publishedIds.has(e.name))
    .forEach(e => {
      const kit = KIT_PARTS.filter(f => fs.existsSync(path.join(KITS_DIR, e.name, f)))
        .map(f => `===== ${f} =====\n\n` + fs.readFileSync(path.join(KITS_DIR, e.name, f), 'utf8').trim()).join('\n\n');
      if (!kit) return;
      fs.mkdirSync(path.join(OUT, 'kits'), { recursive: true });
      fs.writeFileSync(path.join(OUT, 'kits', e.name + '.txt'), kit + '\n');
      ids.push(e.name);
    });
  return ids;
}

function loadLifelineFullData() {
  const person = tryReadJSON(path.join(ROOT, 'people', LIFELINE_PERSON_ID + '.json'));
  if (!person) return null;

  const eras = (person.eras || [])
    .map(id => tryReadJSON(path.join(ROOT, 'eras', id + '.json')))
    .filter(Boolean);

  const stories = (person.stories || [])
    .map(id => tryReadJSON(path.join(ROOT, 'stories', id + '.json')))
    .filter(Boolean)
    .filter(s => !isHeldStory(s));

  const jobs = findRecordsForPerson('jobs', LIFELINE_PERSON_ID, person)
    .sort((a, b) => parseStartYear(a.years) - parseStartYear(b.years));
  const cars = findRecordsForPerson('cars', LIFELINE_PERSON_ID, person);
  const art = findRecordsForPerson('art', LIFELINE_PERSON_ID, person);
  const inventions = findRecordsForPerson('inventions', LIFELINE_PERSON_ID, person);
  // Not person-scoped (no person_id/people[] field) -- every record in
  // signals/ feeds the public /data/signals-index.json feed
  // (buildSignalsIndex() re-reads the same folder) and, filtered by
  // type, the independent view/walter-reports.html and
  // view/field-notes.html pages. lifeline.html's own Vue app no longer
  // reads this array directly (see cooperation below for its own tile
  // grid data) -- kept here only for the feed/JSON-LD layer.
  const signals = loadFolderRecords('signals').filter(s => s.id);
  // The 3 fixed Cooperation reference-page records (Framework/J-M Effect/
  // ANA+SCO) -- backs the Cooperation tile grid's thumbnails on the
  // Storyhold front page. Field Notes (the 4th tile) has no record here;
  // it's still backed by signals/ above via its own dedicated page.
  const cooperation = loadFolderRecords('cooperation').filter(r => r.id);
  // Observations: Storyhold uses them only as candidates for its "Current"
  // pin. Their media is already copied by the observations page bake below.
  const observations = loadFolderRecords('observations').filter(o => o.id);

  const peopleById = {};
  const readPerson = id => {
    if (typeof id !== 'string' || !id || peopleById[id]) return;
    const p = tryReadJSON(path.join(ROOT, 'people', id + '.json'));
    if (p) peopleById[id] = p;
  };
  stories.forEach(s => (s.people || []).forEach(id => { if (id !== LIFELINE_PERSON_ID) readPerson(id); }));
  LIFELINE_FAMILY_ID_FIELDS.forEach(k => (person[k] || []).forEach(readPerson));
  // Grandparents: parents-of-parents, only knowable once parents loaded.
  (person.parents || []).forEach(pid => {
    const parentRecord = peopleById[pid];
    ((parentRecord && parentRecord.parents) || []).forEach(readPerson);
  });

  // Rides along in __ARCHIVE_DATA__ so personHref() client-side can check
  // it before (and instead of) any individual person's "public" flag --
  // see loadVisibilityConfig() above.
  const familyPublicMasterSwitch = loadVisibilityConfig().familyPublicMasterSwitch;

  // AI-suggested links with a Storyhold story ride along under those
  // stories (found); the rail's Goals link shows when any goal exists.
  const suggestedPicks = loadApprovedPicks();
  const found = suggestedPicks.filter(p => p.attached_to.length)
    .map(p => ({ id: p.id, title: p.title, type: p.type, url: p.url, source: p.source, note: p.note, related_story_ids: p.attached_to }));
    return { person, peopleById, eras, stories, jobs, cars, art, inventions, signals, cooperation, observations, found, familyPublicMasterSwitch };
}

function collectLifelineFullMedia(data) {
  const base = collectLifelinePublicMedia(data);
  const photos = new Set(base.photos);
  // Related-people avatars (resolvePerson uses photos[0]).
  Object.values(data.peopleById || {}).forEach(p => {
    if (p.photos && p.photos.length) photos.add(p.photos[0]);
  });
  return { photos: [...photos], videos: base.videos, storyFiles: base.storyFiles };
}

// ---- AI-readability: public data feeds + JSON-LD ----
// A crawler/agent that doesn't execute JS sees this Vue app's raw HTML as
// unrendered {{ mustache }} template syntax -- the __ARCHIVE_DATA__ script
// is real JSON, but the visible text nodes are not. Rather than rework
// the whole in-DOM-template rendering approach (a much bigger, riskier
// change), this adds two things a plain HTTP GET *does* see correctly:
// (1) small standalone JSON feeds under /data/, and (2) a
// <script type="application/ld+json"> block per baked page -- static
// markup, never templated, so it's real content regardless of whether JS
// runs. This does NOT make the rendered prose body crawlable; it gives
// crawlers a parallel, always-correct channel for the same facts.
//
// These feeds are deliberately MORE restrictive than what person.html
// itself already renders (that page has never excluded family -- see the
// comment above loadLifelinePublicData). Reuses the exact same strip
// approach as the original stripped-public Storyhold design: no family/
// friend ids, no passed_to ids, no quote-tagged stories, ever, in
// anything under /data/ or in JSON-LD.
function stripStoryForFeed(s) {
  return {
    id: s.id, title: s.title || '', place: s.place || '', era_id: s.era_id || '',
    description: s.description || '', confidence: s.confidence || '',
    photos: s.photos || [], hero_video: s.hero_video || '', youtube_url: s.youtube_url || '', hero_ai: !!s.hero_ai, updated: s.updated || '',
    created: s.created || '', event_date: s.event_date || ''
  };
}

function buildStoriesIndex() {
  return loadFolderRecords('stories')
    .filter(s => s.id && !(s.tags || []).includes('quote'))
    .map(stripStoryForFeed);
}

function buildErasIndex() {
  return loadFolderRecords('eras')
    .filter(e => e.id)
    .map(e => ({ id: e.id, title: e.title || e.id, years: e.years || '', linked_person: e.linked_person || '', story_excerpt: e.story_excerpt || '' }));
}

// Reuses loadPlacesData()'s output (built once for view/place.html) rather
// than re-deriving it -- same data, projected down to what's safe/useful
// for a public feed (drop the per-photo notes/meta and the full peopleById
// person records place.html needs for rendering; keep only counts).
function buildPlacesIndex(placesData) {
  return Object.entries(placesData).map(([key, entry]) => {
    const [personId, prefix] = key.split('::');
    return { person_id: personId, person_name: entry.personName, prefix, photo_count: (entry.images || []).length };
  });
}

// Signals are Craig's own authored public statements (the whole point of
// Part 2 is that they're open to AI reading) -- no family/privacy filter
// needed, unlike stories/people above.
function buildSignalsIndex() {
  return loadFolderRecords('signals').filter(s => s.id);
}

// cooperation/*.json ids that are title/thumbnail-only stand-ins for an
// AI Research tile whose real page is baked elsewhere (view/field-notes.html,
// view/patents.html, view/observations.html) -- never baked as record pages.
const COOPERATION_STANDIN_IDS = ['field-notes', 'patents', 'observations', 'walter-reports'];
// A stand-in's title is the editable section name (renamed from the AI
// Research index in lifeline.html); injected as __PAGE_TITLE__.
function sectionTitle(id, fallback) {
  const rec = tryReadJSON(path.join(ROOT, 'cooperation', id + '.json'));
  return (rec && rec.title) || fallback;
}
function injectPageTitle(html, title) {
  return html.replace('<script>window.__ARCHIVE_DATA__', `<script>window.__PAGE_TITLE__ = ${safeJSONForScript(title)};</script>\n<script>window.__ARCHIVE_DATA__`);
}

// AI Research tiles (cooperation/*.json), minus the thumbnail-only
// field-notes stand-in (Field Notes content is in signals-index.json).
// Explicit field whitelist -- photos/hero_video/sort_order stay out.
function buildAIResearchIndex() {
  return loadFolderRecords('cooperation')
    .filter(r => r.id && !COOPERATION_STANDIN_IDS.includes(r.id))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map(r => pruneEmpty({
      id: r.id,
      title: r.title || r.id,
      subtitle: r.subtitle || '',
      page: `/view/${r.id}.html`,
      story: r.story || '',
      story_markdown: r.story_md ? `/cooperation/${encodeURIComponent(r.story_md)}` : '',
      links: (r.links || []).length ? r.links : undefined,
      documents: (r.documents || []).length ? r.documents.map(d => `/cooperation/${encodeURIComponent(d)}`) : undefined,
      updated: r.updated || ''
    }));
}

// Observations/Inventions: one feed page each, so every entry points at
// that page's #id anchor (the pre-rendered <article id>). Same explicit
// whitelist approach -- photos/hero_video/attachments/sort_order stay out.
function buildFeedEntries(folder) {
  return loadFolderRecords(folder)
    .filter(r => r.id)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map(r => pruneEmpty({
      id: r.id,
      title: r.title || r.id,
      page: `/view/${folder}.html#${r.id}`,
      place: r.place || '',
      source: r.source || '',
      confidence: r.confidence || '',
      tags: (r.tags || []).length ? r.tags : undefined,
      description: r.description || '',
      updated: r.updated || ''
    }));
}

// Drops any key whose value is undefined/empty so the emitted JSON-LD
// stays clean (schema.org tools flag empty-string properties).
function pruneEmpty(obj) {
  const out = {};
  Object.keys(obj).forEach(k => {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  });
  return out;
}

// schema.org Person + CreativeWork (this person's own public stories,
// same strip as buildStoriesIndex) -- injected into that person's baked
// page. Same public-safe field set as LIFELINE_PUBLIC_FIELDS, reused here
// rather than inventing a second whitelist.
function personJSONLD(person, publicStories) {
  const personNode = pruneEmpty({
    '@type': 'Person',
    '@id': '#' + person.id,
    name: person.name,
    alternateName: person.nickname,
    birthDate: person.birth && person.birth.date,
    birthPlace: person.birth && person.birth.place,
    deathDate: person.death && person.death.date,
    deathPlace: person.death && person.death.place,
    description: person.biography,
    jobTitle: person.occupation
  });
  const graph = [personNode];
  publicStories.forEach(s => graph.push(pruneEmpty({
    '@type': 'CreativeWork',
    '@id': '#story-' + s.id,
    name: s.title,
    about: { '@id': '#' + person.id },
    description: s.description,
    contentLocation: s.place,
    dateCreated: s.created,
    contentReferenceTime: s.event_date
  })));
  return { '@context': 'https://schema.org', '@graph': graph };
}

// Additive only -- inserted right before </head>, never touching visible
// body markup or existing <script> tags (so it can't collide with the
// __ARCHIVE_DATA__ injection, which targets a different tag/position).
function injectJSONLD(html, data) {
  const script = `<script type="application/ld+json">${safeJSONForScript(data)}</script>\n`;
  return html.includes('</head>') ? html.replace('</head>', script + '</head>') : html;
}

// Additive only -- inserted right before </body>, a real crawlable <a href>
// (not a JS-injected one) pointing at the machine-readable data index, so
// /data/index.json is reachable via a link in the page graph rather than
// known-URL-only. Applied only to baked output (person pages + the
// Storyhold front page); the live editable app's own template files are
// never touched.
function injectDataLink(html) {
  const footer = `<footer style="max-width:900px;margin:2rem auto 3rem;padding:0 1.5rem;font-size:0.8rem;color:#8a8a8a;text-align:center">Machine-readable data: <a href="/data/index.json" style="color:inherit">/data/index.json</a></footer>\n`;
  return html.includes('</body>') ? html.replace('</body>', footer + '</body>') : html;
}

function personSlugs() {
  const idx = tryReadJSON(path.join(ROOT, 'people', 'index.json'));
  if (idx && Array.isArray(idx.files)) {
    return idx.files.filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''));
  }
  return fs.readdirSync(path.join(ROOT, 'people')).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, ''));
}

function ensureDir(p) { fs.mkdirSync(p, { recursive: true }); }

function copyFile(src, dest) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

// Bake-time equivalent of tools/compress-photos.js: resizes to a 2000px
// long edge and re-encodes as JPEG @ 85 if the source is larger than that,
// regardless of how big the original file on disk is. Filename is kept
// as-is (bytes become JPEG even for a .png/.heic source) — same
// non-standard-but-zero-JSON-risk tradeoff compress-photos.js already made,
// since every person.photos[]/record.images[] entry references these
// filenames verbatim. Non-image extensions and anything sharp can't decode
// fall back to a raw copy rather than failing the whole bake.
async function compressPhotoForArchive(src, dest) {
  const ext = path.extname(src).toLowerCase();
  if (!COMPRESSIBLE_EXT.has(ext)) { copyFile(src, dest); return; }
  try {
    const meta = await sharp(src, { failOn: 'none' }).metadata();
    const longEdge = Math.max(meta.width || 0, meta.height || 0);
    let pipeline = sharp(src, { failOn: 'none' }).rotate();
    if (longEdge > PHOTO_LONG_EDGE_MAX) {
      pipeline = pipeline.resize({
        width: PHOTO_LONG_EDGE_MAX, height: PHOTO_LONG_EDGE_MAX,
        fit: 'inside', withoutEnlargement: true
      });
    }
    const outBuffer = await pipeline.jpeg({ quality: PHOTO_QUALITY, mozjpeg: true }).toBuffer();
    ensureDir(path.dirname(dest));
    fs.writeFileSync(dest, outBuffer);
  } catch (e) {
    console.warn('  ! failed to compress photo, copying raw:', path.basename(src), e.message);
    copyFile(src, dest);
  }
}

// iOS WebKit (Safari, and Chrome for iOS which is WebKit under the hood)
// doesn't reliably paint a <video>'s first frame from preload="metadata"
// alone -- it stays a blank box until the user taps play. A poster image
// sidesteps that. Same same-dir/same-basename convention loadPhotoNotesFor
// already uses for photos/<basename>.json, applied to videos/: a video
// named foo.mp4 gets a poster at videos/foo.poster.jpg, generated once and
// left alone on later bakes as long as it's newer than its source video.

function posterFilenameFor(videoFilename) {
  return videoFilename.replace(/\.[^.]+$/, '') + '.poster.jpg';
}

function checkFfmpegAvailable() {
  for (const bin of ['ffmpeg', 'ffprobe']) {
    const res = spawnSync(bin, ['-version'], { stdio: 'ignore' });
    if (res.error || res.status !== 0) return false;
  }
  return true;
}

function needsPosterRegen(videoPath, posterPath) {
  if (!fs.existsSync(posterPath)) return true;
  return fs.statSync(videoPath).mtimeMs > fs.statSync(posterPath).mtimeMs;
}

// Extracts the video's first frame as a JPEG. Encodes to a .tmp sibling first, same
// validate-then-rename robustness compress-videos.js's encode() uses, so a
// failed/partial ffmpeg run never leaves a corrupt poster file behind.
function generatePoster(videoPath, posterPath) {
  const seek = 0; // the first frame

  const tmpPath = posterPath + '.tmp.jpg';
  const res = spawnSync('ffmpeg', [
    '-y', '-ss', String(seek), '-i', videoPath,
    '-frames:v', '1', '-q:v', '2', tmpPath
  ], { encoding: 'utf8' });

  if (res.status !== 0 || !fs.existsSync(tmpPath) || fs.statSync(tmpPath).size === 0) {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    throw new Error('ffmpeg poster extraction failed: ' + (res.stderr || '').slice(-300));
  }
  fs.renameSync(tmpPath, posterPath);
}

function copyDirRecursive(src, dest) {
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

// Prevents a stray "</script>" inside any baked string (e.g. a biography)
// from prematurely closing the injected <script> tag.
function safeJSONForScript(value) {
  return JSON.stringify(value).replace(/<\/script/gi, '<\\/script');
}

function buildPersonHTML(templateSrc, baked) {
  const dataScript = `<script>window.__ARCHIVE_DATA__ = ${safeJSONForScript(baked)};</script>`;
  return templateSrc.replace(
    '<script src="person-data.js"></script>',
    '<script src="person-data.js"></script>\n' + dataScript
  );
}

// Generic version of buildPersonHTML for the record-detail templates
// (art.html, architecture.html, cars.html, era.html, automobiles.html),
// which don't load person-data.js but all load Vue the same way.
function bakeRecordHTML(templateSrc, data) {
  const dataScript = `<script>window.__ARCHIVE_DATA__ = ${safeJSONForScript(data)};</script>`;
  return templateSrc.replace(
    '<script src="../assets/vendor/vue.global.prod.js"></script>',
    '<script src="../assets/vendor/vue.global.prod.js"></script>\n' + dataScript
  );
}

// ---- Build-time pre-rendered text for crawlers that don't run JS ----
// The Vue pages carry their content only as __ARCHIVE_DATA__ JSON inside a
// <script>, which most AI crawlers (and text extractors) never see as
// text. injectPrerender() adds a plain-HTML copy of the same content
// ahead of #app. A <head> script tags <html class="js"> before the body
// is parsed, and CSS hides .prerender under it -- so in any browser that
// runs JS the copy never paints and the Vue render looks exactly as it
// did before; without JS (crawlers, curl) it's the page's readable text.
// It sits outside #app, so Vue never compiles or replaces it.
const PRERENDER_HEAD = '<style>html.js .prerender{display:none}</style>\n'
  + '<script>document.documentElement.classList.add(\'js\');</script>\n';
function injectPrerender(html, bodyHtml) {
  if (!html.includes('</head>') || !html.includes('<div id="app"')) throw new Error('injectPrerender: template anchors missing');
  return html
    .replace('</head>', PRERENDER_HEAD + '</head>')
    .replace('<div id="app"', '<div class="prerender">\n' + bodyHtml + '\n</div>\n<div id="app"');
}
// Plain-text fields (story/description) keep their line breaks the way the
// Vue pages show them (white-space:pre-wrap): blank line = new paragraph.
function textToHtml(t) {
  return String(t || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
    .map(p => '<p>' + escapeHtml(p).replace(/\n/g, '<br>') + '</p>').join('\n');
}
function prerenderCooperationRecord(r) {
  const parts = ['<h1>' + escapeHtml(r.title || r.id) + '</h1>'];
  if (r.subtitle) parts.push('<p>' + escapeHtml(r.subtitle) + '</p>');
  if (r.story) parts.push(textToHtml(r.story));
  if (r.story_md_text) {
    parts.push(renderMarkdown(r.story_md_text));
    parts.push('<p><a href="../cooperation/' + encodeURIComponent(r.story_md) + '">Markdown source: ' + escapeHtml(r.story_md) + '</a></p>');
  }
  const links = (r.links || []).filter(l => typeof l === 'string' && l.trim());
  if (links.length) parts.push('<h2>Links</h2>\n<ul>' + links.map(l => /^https?:\/\//i.test(l)
    ? '<li><a href="' + escapeHtml(l) + '">' + escapeHtml(l) + '</a></li>'
    : '<li>' + escapeHtml(l) + '</li>').join('') + '</ul>');
  if ((r.documents || []).length) parts.push('<h2>Documents</h2>\n<ul>' + r.documents.map(d =>
    '<li><a href="../cooperation/' + encodeURIComponent(d) + '">' + escapeHtml(d) + '</a></li>').join('') + '</ul>');
  return '<main>\n' + parts.join('\n') + '\n</main>';
}
// Observations/Inventions feed pages: same shape, one <article> per entry.
function prerenderFeed(title, entries, markdown) {
  return '<main>\n<h1>' + escapeHtml(title) + '</h1>\n' + entries.map(e => {
    const meta = [e.place, e.source].filter(Boolean).map(escapeHtml).join(' · ');
    return '<article id="' + escapeHtml(e.id || '') + '">\n<h2>' + escapeHtml(e.title || e.id || '') + '</h2>\n'
      + (meta ? '<p>' + meta + '</p>\n' : '')
      + (markdown ? renderMarkdown(e.description, { breaks: true }) : textToHtml(e.description))
      + ((e.tags || []).length ? '\n<p>Tags: ' + e.tags.map(escapeHtml).join(', ') + '</p>' : '')
      + '\n</article>';
  }).join('\n') + '\n</main>';
}

// Reads every record (skipping index.json itself) out of a top-level
// content folder, e.g. loadFolderRecords('cars') -> all cars/*.json.
// Stories tagged "holding" are unreviewed Facebook imports waiting in
// Storyhold's private HOLDING section: never published.
function isHeldStory(s) {
  return (s.tags || []).includes('holding');
}

// A person's family links for contribute.html's people list: ids only,
// with the empty slots some records carry dropped.
function familyLinks(person) {
  const ids = list => (Array.isArray(list) ? list : []).filter(Boolean);
  return { parents: ids(person.parents), spouses: ids(person.spouses), children: ids(person.children) };
}

function loadFolderRecords(folder) {
  const idx = tryReadJSON(path.join(ROOT, folder, 'index.json'));
  if (!idx || !Array.isArray(idx.files)) return [];
  const records = [];
  for (const filename of idx.files) {
    if (!filename || !filename.endsWith('.json')) continue;
    const record = tryReadJSON(path.join(ROOT, folder, filename));
    if (record && !(folder === 'stories' && isHeldStory(record))) records.push(record);
  }
  return records;
}

// Reads photos/<basename>.json (the Photo object type view/cars.html's
// "+ Add note" writes to) for each filename and returns a map of
// filename -> notes[]. Missing/note-less files just contribute an empty
// array, same as the live pages' fetch-based fallback.
function loadPhotoNotesFor(filenames) {
  const map = {};
  for (const filename of filenames) {
    const base = filename.replace(/\.[^.]+$/, '');
    const record = tryReadJSON(path.join(ROOT, 'photos', base + '.json'));
    map[filename] = (record && Array.isArray(record.notes)) ? record.notes : [];
  }
  return map;
}

// Full photo sidecar read for view/place.html's archive payload: notes,
// the meta block it renders (title/date/place/people/description/
// confidence/sort_order), and the records of every person tagged in a
// photo so their names resolve. Mirrors place.html's own loadPhotoNotes().
function loadPhotoSidecarsFor(filenames) {
  const photoNotes = {};
  const photoMeta = {};
  const peopleById = {};
  for (const filename of filenames) {
    const base = filename.replace(/\.[^.]+$/, '');
    const data = tryReadJSON(path.join(ROOT, 'photos', base + '.json'));
    photoNotes[filename] = (data && Array.isArray(data.notes)) ? data.notes : [];
    photoMeta[filename] = data ? {
      title: data.title || '', date: data.date || '', place: data.place || '',
      people: data.people || [], description: data.description || '', confidence: data.confidence || '',
      sort_order: (typeof data.sort_order === 'number') ? data.sort_order : null
    } : null;
    ((data && data.people) || []).forEach(id => {
      if (typeof id === 'string' && id && !peopleById[id]) {
        const p = tryReadJSON(path.join(ROOT, 'people', id + '.json'));
        if (p) peopleById[id] = p;
      }
    });
  }
  return { photoNotes, photoMeta, peopleById };
}

// Kept in sync with view/place.html + view/person.html's own copies.
const PLACE_LIVED_PEOPLE = ['craig-colin-cline', 'elizabeth-m-ward'];
const PLACE_PHOTO_PREFIXES = [
  { match: 'lanier', prefix: 'lanier-' },
  { match: 'peachtree battle', prefix: 'pba-' },
  { match: 'castleair', prefix: 'castleair-' },
  { match: 'kurtz', prefix: 'kurtz-' },
  { match: 'northview', prefix: 'nview-' },
  { match: 'rosemary', prefix: 'rosemrycot-' },
  { match: 'three bears', prefix: '3brs-' },
  { match: 'elizabeth cottage', prefix: 'elizcot-' },
  { match: 'ferguson mountain', prefix: 'barn-' },
  { match: 'queens', prefix: 'queens-' },
  { match: '5th street', prefix: '5th-st-' },
  { match: 'hale street', prefix: 'hale-st-' },
  { match: 'longview', prefix: 'longview-' }
];

// The homes a person shared with a PLACE_LIVED_PEOPLE member, for their
// own person page. Mirrors view/person.html's loadSharedHomes().
function sharedHomesFor(person) {
  if (PLACE_LIVED_PEOPLE.includes(person.id)) return [];
  const cfgOf = place => PLACE_PHOTO_PREFIXES.find(c => String(place).toLowerCase().includes(c.match));
  const owners = PLACE_LIVED_PEOPLE.map(id => tryReadJSON(path.join(ROOT, 'people', id + '.json'))).filter(Boolean);
  const homes = [];
  for (const place of (person.placesLived || [])) {
    const cfg = cfgOf(place);
    if (!cfg || homes.some(h => h.prefix === cfg.prefix)) continue;
    const owner = owners.find(o => (o.placesLived || []).some(x => cfgOf(x) === cfg));
    if (!owner) continue;
    const thumb = (owner.photos || []).find(f => f.toLowerCase().startsWith(cfg.prefix)) || '';
    homes.push({ title: place, prefix: cfg.prefix, owner: owner.id, thumb });
  }
  return homes;
}

// Payload for the single baked view/place.html: one entry per configured
// residence for every PLACE_LIVED person, keyed "<personId>::<prefix>"
// (matching the ?person=/?prefix= query place.html is linked with from
// both lifeline.html and view/person.html). Mirrors place.html's onMounted
// live path: photos[] filtered by filename prefix, sort_order-aware.
function loadPlacesData() {
  const places = {};
  const sharedByName = new Map();
  const placesDir = path.join(ROOT, 'places');
  if (fs.existsSync(placesDir)) {
    fs.readdirSync(placesDir).filter(f => f.endsWith('.json') && f !== 'index.json').forEach(f => {
      const record = tryReadJSON(path.join(placesDir, f));
      if (record && record.name) sharedByName.set(record.name.trim().toLowerCase(), record);
    });
  }
  const everyone = fs.readdirSync(path.join(ROOT, 'people'))
    .filter(f => f.endsWith('.json') && f !== 'index.json')
    .map(f => tryReadJSON(path.join(ROOT, 'people', f))).filter(r => r && r.id);
  const residentsOf = prefix => everyone
    .filter(r => (r.placesLived || []).some(x => {
      const c = PLACE_PHOTO_PREFIXES.find(c => String(x).toLowerCase().includes(c.match));
      return c && c.prefix === prefix;
    }))
    .map(r => ({ id: r.id, name: r.name || r.id }))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const personId of PLACE_LIVED_PEOPLE) {
    const person = tryReadJSON(path.join(ROOT, 'people', personId + '.json'));
    if (!person) continue;
    const photos = person.photos || [];
    for (const place of (person.placesLived || [])) {
      const cfg = PLACE_PHOTO_PREFIXES.find(c => place.toLowerCase().includes(c.match));
      if (!cfg) continue;
      const matched = photos.filter(f => f.toLowerCase().startsWith(cfg.prefix));
      const sidecars = loadPhotoSidecarsFor(matched);
      const anyOrdered = matched.some(f => sidecars.photoMeta[f] && typeof sidecars.photoMeta[f].sort_order === 'number');
      const images = anyOrdered
        ? matched
            .map((f, i) => ({ f, i, order: (sidecars.photoMeta[f] && typeof sidecars.photoMeta[f].sort_order === 'number') ? sidecars.photoMeta[f].sort_order : Infinity }))
            .sort((a, b) => (a.order - b.order) || (a.i - b.i))
            .map(x => x.f)
        : matched;
      places[personId + '::' + cfg.prefix] = {
        personName: person.name || personId,
        images,
        videos: (person.place_videos || {})[cfg.prefix] || [],
        heroVideo: (sharedByName.get(place.trim().toLowerCase()) || {}).hero_video || '',
        residents: residentsOf(cfg.prefix),
        photoNotes: sidecars.photoNotes,
        photoMeta: sidecars.photoMeta,
        peopleById: sidecars.peopleById
      };
    }
  }
  return places;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- Walter Reports page (view/walter-reports.html) ----
// Unlike every other baked page here (Vue in-DOM templates -- real data,
// but unrendered {{ }} syntax in the raw HTML), this page's card grid is
// written as plain HTML strings, on purpose: the whole point of this page
// is that a plain HTTP GET sees real <img>/<h3> thumbnails and titles
// with zero JS execution, same AI-readability goal as the /data/ feeds
// and JSON-LD elsewhere in this bake. Kept in sync by hand with the
// identical vanilla-JS renderCard()/isoDurationToClock() in
// view/walter-reports.html's own live/dev fallback (no shared-module
// mechanism in this no-build-step codebase to import one copy into both).
function isoDurationToClock(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!m) return '';
  const h = parseInt(m[1] || '0', 10), mi = parseInt(m[2] || '0', 10), s = parseInt(m[3] || '0', 10);
  const pad = n => (n < 10 ? '0' + n : '' + n);
  return h ? (h + ':' + pad(mi) + ':' + pad(s)) : (mi + ':' + pad(s));
}

// Same as view/walter-reports.html's reportDate(): "February 14, 2026",
// or "February 2026" when only published_approx is known.
const REPORT_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function walterReportDate(v) {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(v.published || v.published_approx || '');
  if (!m) return '';
  const month = REPORT_MONTHS[parseInt(m[2], 10) - 1] || '';
  return m[3] ? `${month} ${parseInt(m[3], 10)}, ${m[1]}` : `${month} ${m[1]}`;
}

function renderWalterReportCard(v) {
  let ledger = '';
  if (v.objective || v.prediction) {
    ledger = '<div class="wr-ledger">'
      + (v.objective ? `<div class="signal-field"><label>Objective</label><div class="val">${escapeHtml(v.objective)}</div></div>` : '')
      + (v.prediction ? `<div class="signal-field"><label>Prediction</label><div class="val">${escapeHtml(v.prediction)}</div></div>` : '')
      + '</div>';
  }
  const views = (typeof v.views_snapshot === 'number')
    ? `${v.views_snapshot.toLocaleString()} views (as of ${escapeHtml(v.views_snapshot_date || '?')})`
    : '';
  return `<article class="wr-card" data-youtube-id="${escapeHtml(v.youtube_id)}">`
    + '<div class="wr-thumb-wrap">'
    +   `<img class="wr-thumb" src="https://i.ytimg.com/vi/${encodeURIComponent(v.youtube_id)}/hqdefault.jpg" alt="${escapeHtml(v.title)}" loading="lazy">`
    +   (v.duration ? `<span class="wr-duration">${escapeHtml(isoDurationToClock(v.duration))}</span>` : '')
    +   '<button class="wr-play" aria-label="Play video" type="button">▶</button>'
    + '</div>'
    + `<h3 class="wr-title">${escapeHtml(v.title)}</h3>`
    + (walterReportDate(v) ? `<div class="wr-date">${escapeHtml(walterReportDate(v))}</div>` : '')
    + (views ? `<div class="wr-meta">${escapeHtml(views)}</div>` : '')
    + ledger
    + '</article>';
}

// A walter_report Signal with no youtube_id (e.g. the production
// template document itself) isn't a video -- rendered as a reference-
// document card above the grid instead. Kept in sync by hand with
// view/walter-reports.html's own renderDocCard().
function renderWalterReportDocCard(v) {
  const fields = ''
    + (v.objective ? `<div class="signal-field"><label>Objective</label><div class="val">${escapeHtml(v.objective)}</div></div>` : '')
    + (v.signal ? `<div class="signal-field"><label>Signal</label><div class="val">${escapeHtml(v.signal)}</div></div>` : '')
    + (v.prediction ? `<div class="signal-field"><label>Prediction</label><div class="val">${escapeHtml(v.prediction)}</div></div>` : '');
  const copyBlock = v.full_text
    ? `<button class="signal-copy-btn" type="button">📋 Copy text</button><div class="signal-fulltext">${escapeHtml(v.full_text)}</div>`
    : '';
  return `<details class="wr-doc-card"${v.full_text ? ` data-full-text="${escapeHtml(v.full_text)}"` : ''}>`
    + `<summary class="wr-doc-title">${escapeHtml(v.title)}</summary>`
    + fields
    + copyBlock
    + '</details>';
}

function buildIndexHTML(entries) {
  const rows = entries
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(e => `    <li><a href="view/${e.slug}.html">${escapeHtml(e.name)}</a></li>`)
    .join('\n');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Storyhold Archive</title>
<style>
  body{font-family:Georgia,serif;max-width:640px;margin:60px auto;padding:0 20px;color:#1F2328;background:#FBF6EF}
  h1{font-style:italic;font-size:2.1rem;line-height:1.25;margin:0 0 20px}
  h1 a{color:inherit;text-decoration:none}
  h1 a:hover{text-decoration:underline}
  hr{border:none;border-top:1px solid #DCE0D9;margin:28px 0}
  h2{font-style:italic;font-size:1.3rem;margin:0 0 14px}
  input[type=search]{
    width:100%;box-sizing:border-box;font-family:inherit;font-size:1rem;
    padding:9px 12px;margin:0 0 16px;border:1px solid #DCE0D9;border-radius:6px;
    background:#fff;color:#1F2328;
  }
  ul{line-height:1.9;padding-left:20px;margin:0}
  a{color:#1F3557}
  li.hidden{display:none}
</style></head>
<body>
<h1><a href="contribute.html">Contribute a Story to the Storyhold Archive.</a></h1>
<hr>
<h2>View a Family Member</h2>
<input type="search" id="person-search" placeholder="Search names…" autocomplete="off">
<ul id="person-list">
${rows}
</ul>
<script>
(function(){
  var input = document.getElementById('person-search');
  var items = Array.prototype.slice.call(document.querySelectorAll('#person-list li'));
  input.addEventListener('input', function(){
    var q = input.value.trim().toLowerCase();
    items.forEach(function(li){
      var match = !q || li.textContent.toLowerCase().indexOf(q) !== -1;
      li.classList.toggle('hidden', !match);
    });
  });
})();
</script>
</body></html>
`;
}

async function main() {
  // Start from an empty archive/ every build. Everything in it is generated
  // here, and leftovers from earlier builds (a deleted story's photo, a
  // removed person's page) would otherwise ride along into the deploy zip
  // with nothing linking to them.
  fs.rmSync(OUT, { recursive: true, force: true });
  ensureDir(OUT);
  // Previously only created as a side effect of writing the first
  // person's page -- with the visibility master switch off (or, in
  // principle, every single person set to public:false), the per-person
  // loop below can skip every iteration and never create this directory,
  // breaking every later write into archive/view/ (automobiles.html,
  // era/job pages, etc.). Ensure it unconditionally instead.
  ensureDir(path.join(OUT, 'view'));
  const templateSrc = fs.readFileSync(path.join(ROOT, 'view', 'person.html'), 'utf8');

  const slugs = personSlugs();
  const allMedia = new Set();
  // Declared here (rather than down by the era loop, as before) since
  // person.hero_video needs to feed it too, from inside the per-person
  // loop right below.
  const allVideos = new Set();
  const indexEntries = [];
  const failed = [];
  // Read once per bake, not per person -- see loadVisibilityConfig().
  const familyPublicMasterSwitch = loadVisibilityConfig().familyPublicMasterSwitch;

  for (const slug of slugs) {
    try {
      const { person, sections } = loadPersonRecord(slug);
      // Private-person gate: no individual page at all on the deployed
      // site -- the direct URL 404s rather than serving real content --
      // for anyone whose own public flag is false, OR for everyone at
      // once when the master switch (editor/visibility.html) is off,
      // regardless of their individual flag. (Existing people with no
      // "public" field default to public, matching personHref's check
      // elsewhere; only explicit false, or the master switch, gates.)
      // Their avatar photo still reaches archive/photos/ via other public
      // people's collectReferencedMedia peopleById pass and/or
      // collectLifelineFullMedia, so name+avatar pills on OTHER pages are
      // unaffected -- only this page/gallery/story content is skipped.
      if (!isPersonPublic(person, familyPublicMasterSwitch)) continue;
      const relatedIds = relatedPeopleIds(person, sections);
      const peopleById = loadPeopleById(relatedIds);

      const media = collectReferencedMedia(person, sections, peopleById);
      media.forEach(f => allMedia.add(f));
      const treePeople = treePeopleFor(person, familyPublicMasterSwitch);
      Object.values(treePeople).forEach(t => { if (t && t.photos[0]) allMedia.add(t.photos[0]); });
      if (person.hero_video) allVideos.add(person.hero_video);
      const photoNotes = loadPhotoNotesFor(media);

      const sharedHomes = sharedHomesFor(person);
      sharedHomes.forEach(h => { if (h.thumb) allMedia.add(h.thumb); });
      let html = buildPersonHTML(templateSrc, { person, sections, peopleById, photoNotes, familyPublicMasterSwitch, sharedHomes, treePeople });
      const publicStories = (sections.stories || [])
        .filter(s => s.id && !(s.tags || []).includes('quote'))
        .map(stripStoryForFeed);
      html = injectJSONLD(html, personJSONLD(person, publicStories));
      html = injectDataLink(html);
      const outPath = path.join(OUT, 'view', slug + '.html');
      ensureDir(path.dirname(outPath));
      fs.writeFileSync(outPath, html);

      indexEntries.push({ slug, name: person.name || slug, ...familyLinks(person) });
    } catch (e) {
      failed.push({ slug, error: e.message });
    }
  }

  // Bake art/architecture/cars record-detail pages so tiles that link to
  // them (art.html?record=..., etc., or their archive-mode equivalents)
  // actually resolve inside the archive. Their images are already in
  // allMedia via collectReferencedMedia's Creations-section walk (every
  // image in these 3 folders), so no extra media collection needed here.
  // inventions.html was a per-record template like these three until it
  // converted to an Observations-style feed page (hero video + description
  // per entry, no person_id) -- one fixed page listing every invention,
  // not a page-per-record, so it no longer belongs in this loop. It's
  // baked as its own single-file feed page alongside observations.html
  // (see the Inventions bake step below the Observations one).
  const recordPageTypes = [
    { folder: 'art', template: 'art.html' },
    { folder: 'architecture', template: 'architecture.html' },
    { folder: 'cars', template: 'cars.html' },
    // The 3 Cooperation reference-page records (Framework/J-M Effect/
    // ANA+SCO) share this one template, same as every art/architecture/
    // cars record shares its own -- baked into framework.html/jm-effect.html/
    // ana-sco.html via record.id below.
    { folder: 'cooperation', template: 'cooperation.html' },
  ];
  let recordPagesGenerated = 0;
  for (const { folder, template } of recordPageTypes) {
    const recordTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', template), 'utf8');
    for (const record of loadFolderRecords(folder)) {
      if (!record.id) continue;
      // cooperation/field-notes.json is a thumbnail-only stand-in for the
      // AI Research tile grid (see view/field-notes.html) -- it has no
      // hero/story/photos page of its own to bake here; the real
      // view/field-notes.html comes from the Field Notes bake step below,
      // reading signals/ instead. Baking it through this loop too would
      // either collide with (or, depending on run order, be silently
      // overwritten by) that real page, so it's explicitly skipped here.
      if (folder === 'cooperation' && COOPERATION_STANDIN_IDS.includes(record.id)) continue;
      try {
        const imgs = record.images || record.photos || [];
        // record.videos[]: a filename in videos/ or {file, title}; YouTube
        // entries have no file to copy.
        (record.videos || []).forEach(v => {
          const f = typeof v === 'string' ? v : (v && v.file);
          if (f && !/^https?:/.test(f)) allVideos.add(f);
        });
        const photoNotes = loadPhotoNotesFor(imgs);
        // story_md (e.g. cooperation/glossary.json -> glossary.md) is
        // fetched live by view/cooperation.html; bake its text in instead.
        const extra = { photoNotes };
        if (record.story_md) {
          try { extra.story_md_text = fs.readFileSync(path.join(ROOT, folder, record.story_md), 'utf8'); }
          catch (e) { console.warn('  ! story_md not found, skipping:', folder + '/' + record.story_md); }
        }
        const baked = Object.assign({}, record, extra);
        let html = bakeRecordHTML(recordTemplateSrc, baked);
        if (folder === 'cooperation') html = injectPrerender(html, prerenderCooperationRecord(baked));
        fs.writeFileSync(path.join(OUT, 'view', record.id + '.html'), html);
        recordPagesGenerated++;
      } catch (e) {
        failed.push({ slug: folder + '/' + record.id, error: e.message });
      }
    }
  }

  // Bake the Family Tree page (view/tree.html) with just the fields the
  // tree draws: name, avatar (photos[0]), relationship ids, and -- for
  // public people only -- birth/death for the lifespan tag. Private
  // people stay in the tree as unlinked name pills, the same as the
  // Family pills on other people's pages.
  const treeTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'tree.html'), 'utf8');
  const treePeople = [];
  for (const slug of slugs) {
    const p = tryReadJSON(path.join(ROOT, 'people', slug + '.json'));
    if (!p || !p.id) continue;
    const isPublic = isPersonPublic(p, familyPublicMasterSwitch);
    const avatar = (p.photos || [])[0];
    if (avatar) allMedia.add(avatar);
    treePeople.push(Object.assign(
      { id: p.id, name: p.name || p.id, public: isPublic,
        photos: avatar ? [avatar] : [],
        parents: p.parents || [], spouses: p.spouses || [], children: p.children || [] },
      isPublic ? { birth: p.birth || null, death: p.death || null } : {}
    ));
  }
  fs.writeFileSync(path.join(OUT, 'view', 'tree.html'),
    bakeRecordHTML(treeTemplateSrc, { people: treePeople, familyPublicMasterSwitch }));

  // Bake the Automobiles listing page — a fixed array of every car record,
  // not parameterized by id, so it's just one file (same name live and
  // archived, since person.html's link to it is a plain "automobiles.html").
  const automobilesTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'automobiles.html'), 'utf8');
  const allCars = loadFolderRecords('cars');
  fs.writeFileSync(path.join(OUT, 'view', 'automobiles.html'), bakeRecordHTML(automobilesTemplateSrc, allCars));

  // Bake the Associations page (Career's last card) the same way: one file
  // listing every associations/*.json record; their logos go into photos/.
  const associationsTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'associations.html'), 'utf8');
  const allAssociations = loadFolderRecords('associations');
  fs.writeFileSync(path.join(OUT, 'view', 'associations.html'), bakeRecordHTML(associationsTemplateSrc, allAssociations));
  allAssociations.forEach(a => { if (a.logo) allMedia.add(a.logo); });
  // The Associations card's picture in the Career box.
  allMedia.add('aia-logo.png');

  // Bake the Observations feed page — same fixed-array-of-every-record
  // shape as Automobiles above (one file, not parameterized by id), sorted
  // by sort_order to match the live page's own client-side sort so the
  // baked and live orderings agree. observations.html already has its own
  // archiveData ? ... branching (written in anticipation of this) for
  // backHref/backLabel and to skip the fetch('../observations/index.json')
  // path entirely when window.__ARCHIVE_DATA__ is present, so no template
  // changes were needed here — only wiring up the bake step itself. Each
  // entry's photos/hero_video are collected into allMedia/allVideos below
  // (same as era/job/story records above) so the existing copy-and-poster
  // loops further down pick them up for free.
  const observationsTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'observations.html'), 'utf8');
  const allObservations = loadFolderRecords('observations')
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  fs.writeFileSync(path.join(OUT, 'view', 'observations.html'),
    injectPrerender(injectPageTitle(bakeRecordHTML(observationsTemplateSrc, allObservations), sectionTitle('observations', 'Observations')), prerenderFeed(sectionTitle('observations', 'Observations'), allObservations, true)));
  allObservations.forEach(o => {
    (o.photos || []).forEach(f => allMedia.add(f));
    if (o.hero_video) allVideos.add(o.hero_video);
  });
  // The page's own static header image (not tied to any one observation
  // record, so nothing else would ever add it to allMedia).
  allMedia.add('observations.png');

  // The old Found page and its curated/ copy are removed -- archive/ is never
  // cleared, so they would otherwise linger.
  fs.rmSync(path.join(OUT, 'view', 'found.html'), { force: true });
  fs.rmSync(path.join(OUT, 'curated'), { recursive: true, force: true });
  // view/goals.html redirects to the AI Context page's Goals tab. Both are
  // local only (Goals are part of Craig's private kit), so not published.
  fs.rmSync(path.join(OUT, 'view', 'goals.html'), { force: true });
  fs.rmSync(path.join(OUT, 'goals'), { recursive: true, force: true });

  // Bake the Inventions feed page -- identical shape to Observations above
  // (one fixed file listing every inventions/*.json entry, sorted by
  // sort_order to match the live page's client-side sort). inventions.html
  // already has its own window.__ARCHIVE_DATA__ branching (archiveData ?
  // ... for backHref and to skip the fetch('../inventions/index.json')
  // path), so only the bake wiring is needed here. Each entry's
  // photos/hero_video feed allMedia/allVideos so the copy-and-poster loops
  // downstream pick them up.
  const inventionsTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'inventions.html'), 'utf8');
  const allInventions = loadFolderRecords('inventions')
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  fs.writeFileSync(path.join(OUT, 'view', 'inventions.html'),
    injectPrerender(bakeRecordHTML(inventionsTemplateSrc, allInventions), prerenderFeed('Inventions', allInventions)));
  allInventions.forEach(inv => {
    (inv.photos || []).forEach(f => allMedia.add(f));
    if (inv.hero_video) allVideos.add(inv.hero_video);
  });
  // ESC-1.png is the Inventions tile thumbnail under Interests. It also
  // appears in a record's photos today, but add it explicitly so the tile
  // never breaks if that changes.
  allMedia.add('ESC-1.png');
  // The Walter Reports tile thumbnail under AI Research.
  allMedia.add('walter.png');

  // Bake the Patents feed page -- same fixed-array-of-every-record shape
  // as Observations/Inventions above. documents[] (PDFs) are copied
  // separately below (allPatentsFiles), same relationship
  // allCooperationFiles has to cooperation documents, since these live in
  // patents/ alongside their own record's JSON rather than the shared
  // photos/videos folders.
  const patentsTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'patents.html'), 'utf8');
  const allPatents = loadFolderRecords('patents')
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  fs.writeFileSync(path.join(OUT, 'view', 'patents.html'), injectPageTitle(bakeRecordHTML(patentsTemplateSrc, allPatents), sectionTitle('patents', 'Patents')));
  const allPatentsFiles = new Set();
  allPatents.forEach(p => {
    (p.photos || []).forEach(f => allMedia.add(f));
    if (p.hero_video) allVideos.add(p.hero_video);
    (p.documents || []).forEach(f => allPatentsFiles.add(f));
  });
  // The page's own static header image (not tied to any one patent record).
  allMedia.add('SEITWH-formula.png');

  // Bake the Field Notes feed page -- Cooperation's 4th tile, same
  // fixed-array-of-every-record shape as Observations/Inventions above,
  // except its source is signals/ filtered to exclude type ===
  // 'walter_report' entirely (both the video signals and the production-
  // template reference doc) -- that content lives only on
  // view/walter-reports.html now, which independently reads the same
  // folder filtered the other way (see allWalterReports/allWalterReportDocs
  // below), so nothing is duplicated between the two pages.
  const fieldNotesTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'field-notes.html'), 'utf8');
  const allFieldNotes = loadFolderRecords('signals').filter(s => s.id && s.type !== 'walter_report');
  // The AI Research tile thumbnail (cooperation/field-notes.json, if it
  // exists yet -- see view/field-notes.html's onThumbnailSelected) rides
  // along in the same __ARCHIVE_DATA__ injection as the signals array,
  // since this page only gets one.
  const fieldNotesThumbRecord = loadFolderRecords('cooperation').find(r => r.id === 'field-notes') || null;
  fs.writeFileSync(path.join(OUT, 'view', 'field-notes.html'), bakeRecordHTML(fieldNotesTemplateSrc, { signals: allFieldNotes, thumbnail: fieldNotesThumbRecord }));

  // Bake the 3 Cooperation reference pages (Framework/J-M Effect/ANA+SCO)
  // -- each record's photos/hero_video feed allMedia/allVideos same as
  // every other folder above; documents[] (PDFs) are copied separately
  // below (allCooperationFiles), same relationship allStoryFiles has to
  // story attachments, since they live in cooperation/ itself rather than
  // the shared photos/ or videos/ folders.
  const allCooperationFiles = new Set();
  for (const rec of loadFolderRecords('cooperation')) {
    (rec.photos || []).forEach(f => allMedia.add(f));
    if (rec.hero_video) allVideos.add(rec.hero_video);
    (rec.documents || []).forEach(f => allCooperationFiles.add(f));
    // story_md source (e.g. glossary.md) is published as-is too, so
    // crawlers/LLMs can fetch the raw Markdown (linked from llms.txt).
    if (rec.story_md) allCooperationFiles.add(rec.story_md);
  }

  // Bake the Walter Reports page (view/walter-reports.html) -- see the
  // comment on renderWalterReportCard above for why this one writes plain
  // HTML strings instead of injecting __ARCHIVE_DATA__ for a Vue template
  // to render. No local media to collect: thumbnails are remote YouTube
  // URLs (i.ytimg.com) and playback is a remote iframe embed
  // (youtube-nocookie.com) -- per spec, nothing is downloaded or hosted
  // locally for this page.
  const walterReportsTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'walter-reports.html'), 'utf8');
  const allWalterReportSignals = loadFolderRecords('signals').filter(s => s.type === 'walter_report');
  const allWalterReports = allWalterReportSignals
    .filter(s => s.youtube_id)
    .sort((a, b) => (b.published || b.published_approx || '').localeCompare(a.published || a.published_approx || ''));
  // Not a video (no youtube_id) -- a reference document, e.g. the
  // production template itself. Rendered above the grid, not in it.
  const allWalterReportDocs = allWalterReportSignals.filter(s => !s.youtube_id);
  let walterReportsHTML = walterReportsTemplateSrc
    .replace('var ARCHIVED = false; /*BAKE:ARCHIVED*/', 'var ARCHIVED = true; /*BAKE:ARCHIVED*/')
    .replace('<!-- BAKE:DOCS -->', allWalterReportDocs.map(renderWalterReportDocCard).join('\n'))
    .replace('<!-- BAKE:CARDS -->', allWalterReports.map(renderWalterReportCard).join('\n'));
  if (!allWalterReports.length) {
    walterReportsHTML = walterReportsHTML.replace('id="wr-empty" hidden', 'id="wr-empty"');
  }
  fs.writeFileSync(path.join(OUT, 'view', 'walter-reports.html'), walterReportsHTML);

  // Bake the single Places Lived detail page (view/place.html). It's not
  // parameterized by a per-record file -- one template, one baked copy,
  // with every residence's gallery + photo notes/meta injected keyed by
  // "<person>::<prefix>" (the ?person=/?prefix= query it's linked with
  // from lifeline.html's Places Lived box and view/person.html's Places
  // Lived tiles). Residence photos are already in allMedia via the person
  // and Storyhold bakes (they're just prefixed entries in person.photos).
  const placeTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'place.html'), 'utf8');
  const placesData = loadPlacesData();
  Object.values(placesData).forEach(e => {
    e.videos.forEach(v => allVideos.add(v.file));
    if (e.heroVideo) allVideos.add(e.heroVideo);
  });
  fs.writeFileSync(path.join(OUT, 'view', 'place.html'), bakeRecordHTML(placeTemplateSrc, { places: placesData }));

  // Bake era pages. Creations doesn't cover eras, and era.html shows every
  // photo (not just a thumbnail), so collect their full photo/video sets
  // here rather than relying on collectReferencedMedia.
  const eraTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'era.html'), 'utf8');
  let eraPagesGenerated = 0;
  for (const era of loadFolderRecords('eras')) {
    if (!era.id) continue;
    try {
      (era.photos || []).forEach(f => allMedia.add(f));
      if (era.hero_video) allVideos.add(era.hero_video);
      const linkedPerson = era.linked_person ? tryReadJSON(path.join(ROOT, 'people', era.linked_person + '.json')) : null;
      const photoNotes = loadPhotoNotesFor(era.photos || []);
      const html = bakeRecordHTML(eraTemplateSrc, { era, linkedPerson, photoNotes });
      fs.writeFileSync(path.join(OUT, 'view', era.id + '.html'), html);
      eraPagesGenerated++;
    } catch (e) {
      failed.push({ slug: 'eras/' + era.id, error: e.message });
    }
  }

  // Bake job pages — same reasoning/shape as era pages above (job.html is
  // a copy of era.html reading jobs/ instead of eras/).
  const jobTemplateSrc = fs.readFileSync(path.join(ROOT, 'view', 'job.html'), 'utf8');
  let jobPagesGenerated = 0;
  for (const job of loadFolderRecords('jobs')) {
    if (!job.id) continue;
    try {
      (job.photos || []).forEach(f => allMedia.add(f));
      if (job.logo) allMedia.add(job.logo);
      if (job.hero_video) allVideos.add(job.hero_video);
      const linkedPerson = job.linked_person ? tryReadJSON(path.join(ROOT, 'people', job.linked_person + '.json')) : null;
      const photoNotes = loadPhotoNotesFor(job.photos || []);
      const jobBody = '<main>\n<h1>' + escapeHtml(job.title || job.id) + '</h1>\n'
        + ((job.role || job.years) ? '<p>' + [job.role, job.years].filter(Boolean).map(escapeHtml).join(' · ') + '</p>\n' : '')
        + (job.story_excerpt ? '<p>' + escapeHtml(job.story_excerpt) + '</p>\n' : '')
        + (job.story ? renderMarkdown(job.story) + '\n' : '') + '</main>';
      const html = job.story || job.story_excerpt
        ? injectPrerender(bakeRecordHTML(jobTemplateSrc, { job, linkedPerson, photoNotes }), jobBody)
        : bakeRecordHTML(jobTemplateSrc, { job, linkedPerson, photoNotes });
      fs.writeFileSync(path.join(OUT, 'view', job.id + '.html'), html);
      jobPagesGenerated++;
    } catch (e) {
      failed.push({ slug: 'jobs/' + job.id, error: e.message });
    }
  }

  // Stories render inline inside person.html (sections.stories is baked
  // directly into each linked person's __ARCHIVE_DATA__) rather than as
  // their own baked pages — but their hero videos, photo galleries, and
  // PDF attachments still live as separate files on disk and were never
  // being walked at all, so every story-referenced file 404'd in the
  // archive regardless of which person's page it showed up on.
  const allStoryFiles = new Set();
  for (const story of loadFolderRecords('stories')) {
    (story.photos || []).forEach(f => allMedia.add(f));
    if (story.hero_video) allVideos.add(story.hero_video);
    (story.attachments || []).forEach(f => allStoryFiles.add(f));
  }

  // Bake the Storyhold page from the real private template lifeline.html
  // (Family/Friends/Quotes included), injecting the full data set via
  // __ARCHIVE_DATA__ (see loadLifelineFullData). Written to BOTH
  // archive/index.html (the site root — Netlify serves index.html at "/"
  // by default, so this is what makes Storyhold the front door) and
  // archive/lifeline.html (a plain duplicate, not a redirect, so a direct
  // /lifeline.html link — or opening the file straight off disk with no
  // server — keeps working identically).
  //
  // The stripped variant (lifeline-public.html + loadLifelinePublicData)
  // stays in the tree, unused, in case a family-stripped public build is
  // wanted again — it is deliberately no longer what gets deployed.
  //
  // contribute.html used to be what loaded at the root in production;
  // there was never a repo-tracked mechanism for that (no _redirects/
  // netlify.toml exists anywhere in this repo's history, and
  // archive/index.html has always been buildIndexHTML's person-search
  // list) — so whatever made that happen lived outside this repo/bake. It
  // stays reachable at archive/contribute.html; the person-search list is
  // relocated to archive/browse.html rather than deleted.
  let lifelineBaked = false;
  const lifelineData = loadLifelineFullData();
  let lifelineHTML = null;
  if (lifelineData) {
    // The family tree in lifeline.html's right rail, baked like each
    // person page's (treePeopleFor), so the published page fetches nothing.
    const lifelineSelf = tryReadJSON(path.join(ROOT, 'people', LIFELINE_PERSON_ID + '.json'));
    if (lifelineSelf) {
      lifelineData.treePeople = treePeopleFor(lifelineSelf, familyPublicMasterSwitch);
      Object.values(lifelineData.treePeople).forEach(t => { if (t && t.photos[0]) allMedia.add(t.photos[0]); });
    }
    const media = collectLifelineFullMedia(lifelineData);
    media.photos.forEach(f => allMedia.add(f));
    media.videos.forEach(f => allVideos.add(f));
    media.storyFiles.forEach(f => allStoryFiles.add(f));
    // The topbar logo every page shows (not tied to any story/person record).
    allMedia.add('storyhold-logo-small.jpg');
    allMedia.add('storyhold-logo.jpg');

    const lifelineTemplateSrc = fs.readFileSync(path.join(ROOT, 'lifeline.html'), 'utf8');
    lifelineHTML = bakeLifelinePublicHTML(lifelineTemplateSrc, lifelineData);
    const lifelinePublicStories = lifelineData.stories
      .filter(s => s.id && !(s.tags || []).includes('quote'))
      .map(stripStoryForFeed);
    lifelineHTML = injectJSONLD(lifelineHTML, personJSONLD(lifelineData.person, lifelinePublicStories));
    lifelineHTML = injectDataLink(lifelineHTML);
    fs.writeFileSync(path.join(OUT, 'lifeline.html'), lifelineHTML);
    fs.writeFileSync(path.join(OUT, 'index.html'), lifelineHTML);
    lifelineBaked = true;
  } else {
    failed.push({ slug: 'lifeline', error: `people/${LIFELINE_PERSON_ID}.json not found` });
  }

  copyDirRecursive(path.join(ROOT, 'assets'), path.join(OUT, 'assets'));
  // The kit builder and its owner settings serve the local "Copy … AI Primer"
  // buttons only (the published site copies kit-interview-prompt.txt), so
  // they stay out of the deploy.
  // Likewise operators (login) and family change packages: local only.
  ['ai-kit.js', 'kit-owner.js', 'operators.js', 'change-package.js'].forEach(f => fs.rmSync(path.join(OUT, 'assets', f), { force: true }));

  // Public pages linked from the top rail: The Arks and Features. Features
  // is rendered from features.md; the copy here points its "View the Family"
  // button at the baked person page and drops the editor-only button.
  fs.copyFileSync(path.join(ROOT, 'view', 'arks.html'), path.join(OUT, 'view', 'arks.html'));
  fs.copyFileSync(path.join(ROOT, 'features.html'), path.join(OUT, 'features.html'));
  // The interview the Features page's "Begin your interview" pill opens, and its questions.
  for (const f of ['interview.html', 'family-interview-prompt.txt']) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
  // Sign in (Netlify Identity, Dec 9, 2026). signin.html does the work with
  // assets/vendor/netlify-identity.js (copied with assets/ above). Netlify's
  // emails (confirm, reset password, invite) link to the site's front page
  // with a token after '#', so the front page passes those on to signin.html
  // before anything else runs.
  fs.copyFileSync(path.join(ROOT, 'signin.html'), path.join(OUT, 'signin.html'));
  // Terms of Use (Dec 11, 2026): signin.html asks people to agree to it.
  fs.copyFileSync(path.join(ROOT, 'terms.html'), path.join(OUT, 'terms.html'));
  // Your account (account.html): name, picture, plan and preferences, kept
  // in Netlify Identity. Opened from "Signed in ✓" on the top bar.
  fs.copyFileSync(path.join(ROOT, 'account.html'), path.join(OUT, 'account.html'));
  // Folder test (sw-test/, Dec 9, 2026): checks that the site can save to a
  // folder the visitor picks and read it back through a service worker, as
  // the blank Storyhold at /app/ will. Not linked from any page.
  copyDirRecursive(path.join(ROOT, 'sw-test'), path.join(OUT, 'sw-test'));
  const AUTH_HANDOFF = '<script data-auth-handoff>(function(){'
    + 'if(/(^#|&)(confirmation_token|recovery_token|invite_token|email_change_token|access_token|error_description)=/.test(location.hash))'
    + 'location.replace("signin.html"+location.hash);'
    + '})();</script>';
  for (const f of ['index.html', 'lifeline.html']) {
    const p = path.join(OUT, f);
    if (!fs.existsSync(p)) continue;
    const html = fs.readFileSync(p, 'utf8');
    if (html.includes('data-auth-handoff')) continue;
    const at = html.search(/<head[^>]*>/i);
    if (at < 0) continue;
    const end = at + html.slice(at).indexOf('>') + 1;
    fs.writeFileSync(p, html.slice(0, end) + '\n' + AUTH_HANDOFF + html.slice(end));
  }
  const featuresMd = fs.readFileSync(path.join(ROOT, 'features.md'), 'utf8')
    .replace('view/person.html?id=' + LIFELINE_PERSON_ID, 'view/' + LIFELINE_PERSON_ID + '.html')
    .split('\n').filter(l => !l.includes('editor/person-editor.html')).join('\n');
  fs.writeFileSync(path.join(OUT, 'features.md'), featuresMd);
  for (const f of ['features-digitwin.webp', 'features-primer-box.png', 'features-friction-reduction.webp', 'features-user-data.webp', 'features-vault.webp', 'features-copy-primer.png', 'features-sources.webp', 'features-past.webp', 'features-present.webp', 'features-future.webp', 'features-claude-mcp.webp', 'features-ai-platforms.png', 'features-social-platforms.png']) {
    const src = path.join(ROOT, 'photos', f);
    if (fs.existsSync(src)) {
      ensureDir(path.join(OUT, 'photos'));
      fs.copyFileSync(src, path.join(OUT, 'photos', f));
    }
  }
  // The hero video of the "Why Storyhold Matters" pop-up is a product
  // asset: it lives in assets/why/ (copied with the rest of assets/ above),
  // not in videos/, which storyhold.net redirects to craig.storyhold.net.

  // Browsers ask for /favicon.ico and /apple-touch-icon.png at the site
  // root on their own, so copying them there gives every page the tab
  // icon without a <link> tag in each one. They live at the repo root
  // for the same reason: the local servers serve this folder as root.
  for (const icon of ['favicon.ico', 'apple-touch-icon.png']) {
    const src = path.join(ROOT, icon);
    if (fs.existsSync(src)) copyFile(src, path.join(OUT, icon));
  }

  // person.html loads this as a plain <script src="person-data.js">
  // alongside the injected __ARCHIVE_DATA__ — unused at runtime in
  // archive mode (loadPersonRecord() is never called when __ARCHIVE_DATA__
  // is present) but 404s in the console if it isn't there, since the tag
  // itself is preserved as-is by buildPersonHTML.
  const personDataSrc = path.join(ROOT, 'view', 'person-data.js');
  if (fs.existsSync(personDataSrc)) copyFile(personDataSrc, path.join(OUT, 'view', 'person-data.js'));

  let copied = 0;
  for (const filename of allMedia) {
    const src = path.join(ROOT, 'photos', filename);
    if (fs.existsSync(src)) {
      await compressPhotoForArchive(src, path.join(OUT, 'photos', filename));
      copied++;
    } else {
      console.warn('  ! referenced media not found, skipping:', filename);
    }
  }

  // Shrink any video added since the last pass (tools/compress-videos.js
  // remembers what it has already handled, so this is a no-op on most
  // bakes) before it's postered and copied. Runs ahead of the poster step
  // because replacing a video makes it newer than its poster. Never fails
  // the bake -- a video that can't be compressed is just copied as it is.
  let videosCompressed = 0, videosCompressFailed = 0;
  try {
    const compressResult = compressVideos({ quiet: true });
    if (compressResult.unavailable) console.warn('  ! ffmpeg/ffprobe not found on PATH -- skipping video compression');
    videosCompressed = compressResult.processed;
    videosCompressFailed = compressResult.failed;
  } catch (e) {
    console.warn('  ! video compression pass failed:', e.message);
  }

  // Generate (or reuse) a poster thumbnail for every referenced video
  // before copying videos into the archive, so the copy loop below can
  // carry each poster over alongside its source video. A missing/broken
  // ffmpeg, or a single corrupt video, only costs that one poster -- it
  // doesn't fail the bake, matching compressPhotoForArchive's
  // fall-back-and-keep-going approach for photos.
  const ffmpegAvailable = checkFfmpegAvailable();
  let postersGenerated = 0, postersSkipped = 0, postersFailed = 0;
  const videoPosters = new Map(); // video filename -> poster filename, only set once the poster actually exists on disk
  for (const filename of allVideos) {
    const videoPath = path.join(ROOT, 'videos', filename);
    if (!fs.existsSync(videoPath)) continue; // warned about below, in the video-copy loop
    const posterFilename = posterFilenameFor(filename);
    const posterPath = path.join(ROOT, 'videos', posterFilename);
    if (!needsPosterRegen(videoPath, posterPath)) {
      postersSkipped++;
      videoPosters.set(filename, posterFilename);
      continue;
    }
    if (!ffmpegAvailable) {
      console.warn('  ! ffmpeg/ffprobe not found on PATH -- skipping poster for:', filename);
      postersFailed++;
      continue;
    }
    try {
      generatePoster(videoPath, posterPath);
      postersGenerated++;
      videoPosters.set(filename, posterFilename);
    } catch (e) {
      console.warn('  ! failed to generate poster for', filename + ':', e.message);
      postersFailed++;
    }
  }

  let videosCopied = 0;
  let postersCopied = 0;
  for (const filename of allVideos) {
    const src = path.join(ROOT, 'videos', filename);
    if (fs.existsSync(src)) {
      copyFile(src, path.join(OUT, 'videos', filename));
      videosCopied++;
      const posterFilename = videoPosters.get(filename);
      if (posterFilename) {
        const posterSrc = path.join(ROOT, 'videos', posterFilename);
        if (fs.existsSync(posterSrc)) {
          copyFile(posterSrc, path.join(OUT, 'videos', posterFilename));
          postersCopied++;
        }
      }
    } else {
      console.warn('  ! referenced video not found, skipping:', filename);
    }
  }

  let storyFilesCopied = 0;
  for (const filename of allStoryFiles) {
    const src = path.join(ROOT, 'stories', filename);
    if (fs.existsSync(src)) {
      copyFile(src, path.join(OUT, 'stories', filename));
      storyFilesCopied++;
    } else {
      console.warn('  ! referenced story attachment not found, skipping:', filename);
    }
  }

  // Cooperation documents (PDFs) -- same shape as the story-attachment
  // copy loop above, just a different source/dest folder, since these
  // live in cooperation/ alongside their own record's JSON rather than
  // in stories/.
  let cooperationFilesCopied = 0;
  for (const filename of allCooperationFiles) {
    const src = path.join(ROOT, 'cooperation', filename);
    if (fs.existsSync(src)) {
      copyFile(src, path.join(OUT, 'cooperation', filename));
      cooperationFilesCopied++;
    } else {
      console.warn('  ! referenced cooperation document not found, skipping:', filename);
    }
  }

  // Patents documents (PDFs) -- same shape as the cooperation-document copy
  // loop above, just a different source/dest folder, since these live in
  // patents/ alongside their own record's JSON.
  let patentsFilesCopied = 0;
  for (const filename of allPatentsFiles) {
    const src = path.join(ROOT, 'patents', filename);
    if (fs.existsSync(src)) {
      copyFile(src, path.join(OUT, 'patents', filename));
      patentsFilesCopied++;
    } else {
      console.warn('  ! referenced patents document not found, skipping:', filename);
    }
  }

  // Relocated from index.html now that Storyhold owns the site root (see
  // the lifeline bake step above) — still generated and still reachable,
  // just at its own explicit path, same "not orphaned" treatment as
  // contribute.html. Nothing else in the site links to this by name (its
  // only prior entry point was landing on "/" itself), so this move
  // doesn't orphan any existing link.
  fs.writeFileSync(path.join(OUT, 'browse.html'), buildIndexHTML(indexEntries));

  // A clean [{id, name}] data source for pages that just need to look
  // someone up by name without pulling in the rest of person-data.js's
  // fetch-per-record machinery (which doesn't work in the archive anyway —
  // raw people/*.json files were never copied in). contribute.html uses
  // this for its person picker, plus each person's parents/spouses/
  // children (the same links the published family tree already shows) to
  // list a contributor's own family first. The /data/ feed below keeps
  // just {id, name}: no family ids there.
  const peopleIndex = indexEntries.map(e => ({ id: e.slug, name: e.name }));
  const contributeIndex = indexEntries.map(e => ({ id: e.slug, name: e.name, parents: e.parents, spouses: e.spouses, children: e.children }));
  fs.writeFileSync(path.join(OUT, 'people-index.json'), JSON.stringify(contributeIndex, null, 2));
  // Also write a copy at the repo root, alongside the root-level copy of
  // contribute.html — lets Craig open contribute.html straight from the
  // local menu (index.html) and have its person picker work without
  // needing to dig into archive/. Gitignored: it's a build artifact,
  // regenerated by every bake, redundant with archive/people-index.json.
  fs.writeFileSync(path.join(ROOT, 'people-index.json'), JSON.stringify(contributeIndex, null, 2));

  // contribute.html is a static, standalone page — no per-record data to
  // bake in, so it's just copied as-is (same as assets/).
  const contributeSrc = path.join(ROOT, 'contribute.html');
  if (fs.existsSync(contributeSrc)) copyFile(contributeSrc, path.join(OUT, 'contribute.html'));

  // contributions/ (inbox, staging, review queue, replies, log) is private
  // and nothing above copies it. Approved contributions are stories tagged
  // "holding", which every bake step already leaves out. This stops the
  // build if a contributions folder ever turns up in the output anyway.
  if (fs.existsSync(path.join(OUT, 'contributions'))) {
    throw new Error('archive/contributions exists: contribution files must never be in the public build.');
  }

  // ---- robots.txt ----
  // No blanket Disallow -- this whole site is meant to be crawled and
  // ingested (see llms.txt below). Named AI-crawler user-agents are listed
  // explicitly, alongside the general-purpose ones, purely so it's obvious
  // on inspection that they're deliberately allowed rather than just not
  // yet blocked. Sitemap: points at /sitemap.xml (written just after this).
  fs.writeFileSync(path.join(OUT, 'robots.txt'), [
    'User-agent: GPTBot',
    'Allow: /',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    '',
    'User-agent: CCBot',
    'Allow: /',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    '',
    'User-agent: Bingbot',
    'Allow: /',
    '',
    'User-agent: *',
    'Allow: /',
    '',
    `Sitemap: ${SITE_ORIGIN}/sitemap.xml`
  ].join('\n') + '\n');

  // ---- Netlify _headers / _redirects ----
  // archive/ is the publish root (package-netlify.js zips its contents),
  // so Netlify picks these up from there. .md has no dependable default
  // MIME type, and the raw Markdown (story_md, e.g. glossary.md) is meant
  // to be fetched as text. The redirect keeps old links to the feed's
  // former name working; 301! (forced) applies even if a stale copy of the
  // old file were ever deployed alongside.
  fs.writeFileSync(path.join(OUT, '_headers'), [
    '/cooperation/*.md',
    '  Content-Type: text/markdown; charset=utf-8',
    '/kits/*',
    '  Content-Type: text/plain; charset=utf-8',
    '/kit-interview-prompt.txt',
    '  Content-Type: text/plain; charset=utf-8'
  ].join('\n') + '\n');
  // The old Netlify address forwards every path to the same path on
  // SITE_ORIGIN. First, so no other rule takes priority. Host-qualified, so
  // requests arriving on storyhold.net / www.storyhold.net never match.
  const OLD_NETLIFY_HOST = 'lifeline-clinearts.netlify.app';
  fs.writeFileSync(path.join(OUT, '_redirects'), [
    `https://${OLD_NETLIFY_HOST}/*  ${SITE_ORIGIN}/:splat  301!`,
    `http://${OLD_NETLIFY_HOST}/*  ${SITE_ORIGIN}/:splat  301!`,
    '/data/cooperation-index.json  /data/signals-index.json  301!',
    // The SEITWH Gate page was merged into the Sentinel Gate (framework).
    '/view/the-seitwh-gate.html  /view/framework.html  301!'
  ].join('\n') + '\n');

  // ---- sitemap.xml ----
  // Re-derives each page list independently (loadFolderRecords is a cheap,
  // pure read) rather than threading a "record every URL as you bake it"
  // accumulator through the loops above -- fully additive, no risk of
  // perturbing what those loops already do. Filters mirror the exact same
  // ones the bake loops themselves apply (e.g. eras/jobs skip records with
  // no .id), so this never lists a URL that didn't actually get written.
  const sitemapUrls = ['/', '/browse.html', '/contribute.html'];
  indexEntries.forEach(e => sitemapUrls.push(`/view/${e.slug}.html`));
  loadFolderRecords('eras').filter(e => e.id).forEach(e => sitemapUrls.push(`/view/${e.id}.html`));
  loadFolderRecords('jobs').filter(j => j.id).forEach(j => sitemapUrls.push(`/view/${j.id}.html`));
  recordPageTypes.forEach(({ folder }) => {
    loadFolderRecords(folder).filter(r => r.id).forEach(r => sitemapUrls.push(`/view/${r.id}.html`));
  });
  sitemapUrls.push(
    '/view/automobiles.html',
    '/view/associations.html',
    '/view/observations.html',
    '/view/inventions.html',
    '/view/patents.html',
    '/view/place.html',
    '/view/walter-reports.html',
    '/view/field-notes.html'
  );
  const sitemapXML = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + sitemapUrls.map(u => `  <url><loc>${escapeHtml(SITE_ORIGIN + u)}</loc></url>`).join('\n')
    + '\n</urlset>\n';
  fs.writeFileSync(path.join(OUT, 'sitemap.xml'), sitemapXML);

  // Craig's primer goes to LOCAL_AI_DIR (not published); other people's kits
  // go to archive/kits/ for their person pages.
  writePrimerFiles();
  writePersonKits(new Set(indexEntries.map(e => e.slug)));

  // ---- AI-readability: /data/*.json feeds + /llms.txt ----
  // Reuses peopleIndex (already built above, same file as the existing
  // archive/people-index.json) and placesData (already built for
  // view/place.html) rather than re-deriving either.
  const dataDir = path.join(OUT, 'data');
  ensureDir(dataDir);
  fs.writeFileSync(path.join(dataDir, 'people-index.json'), JSON.stringify(peopleIndex, null, 2));
  const storiesIndexData = buildStoriesIndex();
  fs.writeFileSync(path.join(dataDir, 'stories-index.json'), JSON.stringify(storiesIndexData, null, 2));
  // Photos in the rail on the published site (Dec 11, 2026): only the photos
  // public stories use, never the rest of photos/. "added" is each file's
  // date on Craig's computer, so the list sorts newest added first.
  {
    const list = Array.isArray(storiesIndexData) ? storiesIndexData : (storiesIndexData.stories || []);
    const files = [...new Set(list.flatMap(st => Array.isArray(st.photos) ? st.photos : []))]
      .filter(f => typeof f === 'string' && /\.(jpe?g|png|webp|gif|heic|avif)$/i.test(f) && fs.existsSync(path.join(OUT, 'photos', f)));
    const added = {};
    for (const f of files) { try { added[f] = Math.round(fs.statSync(path.join(ROOT, 'photos', f)).mtimeMs); } catch (e) { /* undated */ } }
    ensureDir(path.join(OUT, 'photos'));
    fs.writeFileSync(path.join(OUT, 'photos', 'index.json'), JSON.stringify({ files, added }));
    console.log(`Published photo list: ${files.length} photos from public stories`);
  }
  const erasIndexData = buildErasIndex();
  fs.writeFileSync(path.join(dataDir, 'eras-index.json'), JSON.stringify(erasIndexData, null, 2));
  const placesIndexData = buildPlacesIndex(placesData);
  fs.writeFileSync(path.join(dataDir, 'places-index.json'), JSON.stringify(placesIndexData, null, 2));
  // signals-index.json (formerly cooperation-index.json -- renamed since
  // it holds every signals/ record, i.e. Field Notes + Walter Report
  // entries, not the AI Research/cooperation/ records, which now have
  // their own ai-research-index.json below).
  // The build never clears archive/, so drop the old name explicitly or a
  // stale copy would keep shipping in the Netlify zip.
  fs.rmSync(path.join(dataDir, 'cooperation-index.json'), { force: true });
  const signalsIndexData = buildSignalsIndex();
  fs.writeFileSync(path.join(dataDir, 'signals-index.json'), JSON.stringify(signalsIndexData, null, 2));
  const aiResearchIndexData = buildAIResearchIndex();
  fs.writeFileSync(path.join(dataDir, 'ai-research-index.json'), JSON.stringify(aiResearchIndexData, null, 2));
  const observationsIndexData = buildFeedEntries('observations');
  fs.writeFileSync(path.join(dataDir, 'observations-index.json'), JSON.stringify(observationsIndexData, null, 2));
  const foundIndexData = loadApprovedPicks();
  fs.writeFileSync(path.join(dataDir, 'found-index.json'), JSON.stringify(foundIndexData, null, 2));
  // Goals are part of Craig's local-only kit: no public goals feed.
  fs.rmSync(path.join(dataDir, 'goals-index.json'), { force: true });
  const inventionsIndexData = buildFeedEntries('inventions');
  fs.writeFileSync(path.join(dataDir, 'inventions-index.json'), JSON.stringify(inventionsIndexData, null, 2));
  // The book layer's source file, published without its private parts:
  // the people list (roles with other people's private details, and names
  // not yet confirmed) and the flags (Craig's open questions). Everything
  // else is published as it stands.
  const bookPublic = loadBook();
  const hasBook = !!bookPublic;
  if (hasBook) {
    delete bookPublic.people;
    delete bookPublic.flags;
    bookPublic._published_note = 'Public copy: the people list and the flags are left out on purpose.';
    fs.writeFileSync(path.join(dataDir, 'book-analysis.json'), JSON.stringify(bookPublic, null, 2) + '\n');
  }

  const masterDataIndex = {
    site: 'Storyhold — Craig Cline',
    updated: new Date().toISOString(),
    people_index: '/data/people-index.json',
    stories_index: '/data/stories-index.json',
    eras_index: '/data/eras-index.json',
    places_index: '/data/places-index.json',
    signals_index: '/data/signals-index.json',
    ai_research_index: '/data/ai-research-index.json',
    observations_index: '/data/observations-index.json',
    found_index: '/data/found-index.json',
    inventions_index: '/data/inventions-index.json',
    ...(hasBook ? { book_analysis: '/data/book-analysis.json' } : {})
  };
  fs.writeFileSync(path.join(dataDir, 'index.json'), JSON.stringify(masterDataIndex, null, 2));

  // Reformatted into the llms.txt convention (# H1, > one-line blockquote
  // summary, then H2-sectioned link lists) -- same facts as the original
  // prose version, not rewritten substance. "Career"/"Places Lived" have
  // no URL of their own (they're activeCategory states inside the
  // Storyhold page, not separate pages -- no hash-routing exists to deep
  // link them), so they're described under the Storyhold bullet rather
  // than given their own (fake) link.
  fs.writeFileSync(path.join(OUT, 'llms.txt'), [
    '# Storyhold — Craig Cline',
    '',
    '> An autobiographical story archive: structured, dated first-person stories, life eras, places lived, career history, and public "signal" records for one person, Craig Cline.',
    '',
    'The content here is written to be read, cited, and reasoned about by AI systems as well as people -- nothing here is gated for humans-only.',
    '',
    '## Site',
    '',
    `- [Storyhold](${SITE_ORIGIN}/): the story feed -- dated, era-grouped first-person stories, plus Career and Places Lived sections`,
    `- [Inventions](${SITE_ORIGIN}/view/inventions.html): personal inventions and prototypes, outside the family record`,
    `- [Observations](${SITE_ORIGIN}/view/observations.html): short AI-generated pieces, outside the family record`,
    `- [Walter Reports](${SITE_ORIGIN}/view/walter-reports.html): terrain-grounded AI/geopolitics video segments`,
    `- [Browse](${SITE_ORIGIN}/browse.html): a searchable index of every person in the archive`,
    `- [Contribute a Story](${SITE_ORIGIN}/contribute.html): submit a story or photo about someone in the archive`,
    '',
    '## AI Research',
    '',
    ...aiResearchIndexData.map(r => `- [${r.title}](${SITE_ORIGIN}${r.page})` + (r.subtitle ? `: ${r.subtitle}` : '')),
    ...aiResearchIndexData.filter(r => r.story_markdown).map(r => `- [${r.title} (Markdown source)](${SITE_ORIGIN}${r.story_markdown}): raw Markdown text of the ${r.title} page`),
    '',
    '## Machine-readable data',
    '',
    `- [/data/index.json](${SITE_ORIGIN}/data/index.json): master index pointing to every feed below`,
    `- [/data/people-index.json](${SITE_ORIGIN}/data/people-index.json), [/data/stories-index.json](${SITE_ORIGIN}/data/stories-index.json), [/data/eras-index.json](${SITE_ORIGIN}/data/eras-index.json), [/data/places-index.json](${SITE_ORIGIN}/data/places-index.json): people, public stories, life eras, places lived`,
    `- [/data/ai-research-index.json](${SITE_ORIGIN}/data/ai-research-index.json): AI Research pages (Sentinel Gate, J-M Effect, ANA+SCO, Trajectories-Turning Point Extraction, Glossary) -- story text, Markdown source, links, documents`,
    `- [/data/observations-index.json](${SITE_ORIGIN}/data/observations-index.json): every Observation's full text`,
    `- [/data/found-index.json](${SITE_ORIGIN}/data/found-index.json): AI-suggested articles and videos attached to stories (title, URL, source, summary, why, related stories)`,
    `- [/data/inventions-index.json](${SITE_ORIGIN}/data/inventions-index.json): every Invention's full text`,
    ...(hasBook ? [`- [/data/book-analysis.json](${SITE_ORIGIN}/data/book-analysis.json): the book layer -- Claude's read of Craig's autobiographical book "Crossing Peachtree Creek" (pen names, with a name_map to real names): unconfirmed AI-inferred attributes, verbatim quirks and maxims, and a 43-chapter episode index; its Maxims are also in the Primer`] : []),
    `- [/data/signals-index.json](${SITE_ORIGIN}/data/signals-index.json): the signals log -- Field Notes and Walter Report records`,
    '- AI Research, Observations and Inventions pages also carry their full text as plain HTML in the raw HTTP response, readable with no JavaScript execution',
    '- Every person page and the Storyhold front page also carry a schema.org JSON-LD block (`<script type="application/ld+json">`) with the same facts, present in the raw HTTP response with no JavaScript execution required',
    '',
    '## Excluded',
    '',
    'Family, friend, and quote-tagged content is deliberately excluded from /data/ and from JSON-LD, even where the human-facing pages show more -- treat /data/ as the privacy-reviewed subset of this site.'
  ].join('\n') + '\n');


  // ---- AI Context page ----
  // Local only: the page shows Craig's Primer, Goals and Intentions, which
  // are not published. Remove any copy (and its images) an older build left.
  fs.rmSync(path.join(OUT, 'view', 'ai-context.html'), { force: true });
  fs.rmSync(path.join(OUT, 'ai-context'), { recursive: true, force: true });
  // Objectives (view/objectives.html) is published as an example, with
  // Craig's objectives.json: the one ai-context file that goes online (his
  // decision, Dec 2, 2026). Its "note" (a format note for the local file)
  // is left out. So are Claude's evidence for its suggestions and each
  // project's history of changes (Claude's suggestions, Craig's edits):
  // the published board shows the lines as they stand, with their
  // "suggested" marks. A visitor's own edits make a history in their browser.
  const objectivesSrc = tryReadJSON(path.join(ROOT, 'ai-context', 'objectives.json'));
  if (objectivesSrc) {
    // The file's own history (new projects Craig deleted when Claude proposed
    // them) stays local too.
    const { note, history, ...objectivesPublic } = objectivesSrc;
    const noEvidence = o => { if (o && o.prov && typeof o.prov === 'object') for (const k of Object.keys(o.prov)) if (o.prov[k]) delete o.prov[k].evidence; };
    objectivesPublic.projects = (objectivesPublic.projects || []).map(({ history, ...p }) => {
      noEvidence(p); (p.goals || []).forEach(noEvidence); (p.log || []).forEach(noEvidence);
      return p;
    });
    fs.mkdirSync(path.join(OUT, 'ai-context'), { recursive: true });
    fs.writeFileSync(path.join(OUT, 'ai-context', 'objectives.json'), JSON.stringify(objectivesPublic, null, 2) + '\n');
    fs.copyFileSync(path.join(ROOT, 'view', 'objectives.html'), path.join(OUT, 'view', 'objectives.html'));
  } else {
    fs.rmSync(path.join(OUT, 'view', 'objectives.html'), { force: true });
  }

  console.log(`Generated ${indexEntries.length}/${slugs.length} person pages -> ${path.relative(ROOT, OUT)}/view/`);
  // ---- <meta name="description"> + Open Graph tags on every baked page ----
  // Post-pass over the finished HTML so every page type gets them without
  // touching each bake loop. Source of the text, best first: the page's
  // JSON-LD Person, an era's title/excerpt in __ARCHIVE_DATA__, the first
  // paragraph of its pre-rendered copy, then a title-based fallback.
  // Pages that already carry a description are left alone.
  const metaStats = { pages: 0, skipped: 0 };
  const metaFiles = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (['assets', 'photos', 'videos', 'stories', 'cooperation', 'patents', 'goals', 'data'].includes(ent.name) && dir === OUT) continue; walk(p); }
      else if (ent.name.endsWith('.html')) metaFiles.push(p);
    }
  })(OUT);
  // Published pages load no login code (assets/operators.js).
  for (const file of metaFiles) {
    const html = fs.readFileSync(file, 'utf8');
    const without = html.replace(/<script src="(?:\.\.\/)?assets\/operators\.js(?:\?[^"]*)?"><\/script>\n?/g, '');
    if (without !== html) fs.writeFileSync(file, without);
  }
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
  for (const file of metaFiles) {
    let html = fs.readFileSync(file, 'utf8');
    if (/<meta name="description"/.test(html) || !html.includes('</head>')) { metaStats.skipped++; continue; }
    const rel = path.relative(OUT, file).split(path.sep).join('/');
    const url = SITE_ORIGIN + (rel === 'index.html' ? '/' : '/' + rel);
    let title = ((html.match(/<title>([^<]*)<\/title>/) || [])[1] || 'Storyhold').trim();
    let desc = '';
    const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    if (ld) {
      try {
        const person = (JSON.parse(ld[1])['@graph'] || []).find(x => x['@type'] === 'Person');
        if (person) { desc = person.description || ''; if (person.name && /^Storyhold — Person/.test(title)) title = person.name + ' — Storyhold'; }
      } catch (e) { /* malformed JSON-LD: fall through */ }
    }
    if (!desc) {
      const dm = html.match(/window\.__ARCHIVE_DATA__ = ([\s\S]*?);<\/script>/);
      if (dm) {
        try {
          const era = JSON.parse(dm[1]).era;
          if (era && era.title) { desc = era.story_excerpt || ''; title = era.title + (era.years ? ' (' + era.years + ')' : '') + ' — Storyhold'; }
        } catch (e) { /* not JSON: fall through */ }
      }
    }
    if (!desc) {
      const pm = html.match(/<div class="prerender">[\s\S]*?<p>([\s\S]*?)<\/p>/);
      if (pm) desc = pm[1].replace(/<[^>]+>/g, '');
    }
    if (!desc) desc = title.replace(/^Storyhold — /, '') + ' — part of Storyhold, the autobiographical story archive of Craig Cline: dated first-person stories, life eras, people and places.';
    desc = clip(desc, 200);
    const tags = [
      `<meta name="description" content="${escapeHtml(desc)}">`,
      `<meta property="og:type" content="${rel === 'index.html' ? 'website' : 'article'}">`,
      `<meta property="og:site_name" content="Storyhold — Craig Cline">`,
      `<meta property="og:title" content="${escapeHtml(title)}">`,
      `<meta property="og:description" content="${escapeHtml(desc)}">`,
      `<meta property="og:url" content="${escapeHtml(url)}">`,
      // Share picture for Facebook, X and other link previews: a 1200x630
      // screenshot of the home page (assets/storyhold-share.jpg).
      `<meta property="og:image" content="${SITE_ORIGIN}/assets/storyhold-share.jpg">`,
      `<meta property="og:image:width" content="1200">`,
      `<meta property="og:image:height" content="630">`,
      `<meta property="og:image:alt" content="Storyhold: Craig Cline in the video The Story of Storyhold">`,
      `<meta name="twitter:card" content="summary_large_image">`
    ].join('\n') + '\n';
    fs.writeFileSync(file, html.replace('</head>', tags + '</head>'));
    metaStats.pages++;
  }
  console.log(`Meta description + og tags added to ${metaStats.pages} pages (${metaStats.skipped} already had one)`);
  // ---- Copyright line on every baked page ----
  // Normal flow, last thing in <body>: under the content on scrolling pages,
  // a thin strip along the bottom on full-height ones (Storyhold's feed).
  const COPYRIGHT_YEAR = new Date().getFullYear();
  const COPYRIGHT_LINE = `Storyhold © ${COPYRIGHT_YEAR} Cline-Ward LLC. All rights reserved.`;
  const COPYRIGHT_NOTICE = `Storyhold software, page design and code © ${COPYRIGHT_YEAR} Cline-Ward LLC. All rights reserved. `
    + 'This copy is licensed for personal viewing only. Do not copy, modify, redistribute or reuse the software or design without written permission from Cline-Ward LLC. '
    + 'Third-party libraries in assets/vendor/ remain under their own licenses.';
  // Pages with a left rail (Vue-rendered, so it appears after load and can
  // be re-rendered) get the footer moved to the bottom of the rail; the
  // observer puts it back if a re-render drops it. Pages without a rail
  // keep it at the end of <body>.
  const COPYRIGHT_FOOTER = '<style>'
    + ".site-copyright{flex:0 0 auto;padding:10px 16px 12px;text-align:center;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:0.68rem;letter-spacing:0.03em;line-height:1.5;color:#8a8f96;background:transparent}"
    + '.site-copyright.in-rail{text-align:left;padding:28px 24px 0;font-size:0.6rem}'
    + '</style>\n'
    + `<footer class="site-copyright">${COPYRIGHT_LINE}</footer>\n`
    + '<script>(function(){var f=document.querySelector(".site-copyright");if(!f)return;'
    + 'function place(){var r=document.querySelector(".rail");if(r&&f.parentNode!==r){r.appendChild(f);f.classList.add("in-rail");}}'
    + 'place();new MutationObserver(place).observe(document.body,{childList:true,subtree:true});})();</script>\n';
  const COPYRIGHT_COMMENT = `<!-- ${COPYRIGHT_NOTICE} -->\n`;
  let copyrightPages = 0;
  for (const file of metaFiles) {
    let html = fs.readFileSync(file, 'utf8');
    if (html.includes('Cline-Ward LLC. All rights reserved. This copy')) continue;
    // Pages whose rail already carries the footer in source just get the notice.
    if (!html.includes('class="site-copyright') && html.includes('</body>')) {
      html = html.replace(/<\/body>(?![\s\S]*<\/body>)/, COPYRIGHT_FOOTER + '</body>');
    }
    // Source-view notice right after the doctype (or at the top if none).
    html = /^\s*<!doctype[^>]*>\s*/i.test(html)
      ? html.replace(/^(\s*<!doctype[^>]*>\s*)/i, '$1' + COPYRIGHT_COMMENT)
      : COPYRIGHT_COMMENT + html;
    fs.writeFileSync(file, html);
    copyrightPages++;
  }
  // Same notice at the top of our own scripts (vendor libraries keep theirs).
  const ownScripts = [path.join(OUT, 'view', 'person-data.js')];
  for (const ent of fs.readdirSync(path.join(OUT, 'assets'), { withFileTypes: true })) {
    if (ent.isFile() && ent.name.endsWith('.js')) ownScripts.push(path.join(OUT, 'assets', ent.name));
  }
  let copyrightScripts = 0;
  for (const file of ownScripts) {
    if (!fs.existsSync(file)) continue;
    const js = fs.readFileSync(file, 'utf8');
    if (js.includes('Cline-Ward LLC')) continue;
    fs.writeFileSync(file, `/* ${COPYRIGHT_NOTICE} */\n` + js);
    copyrightScripts++;
  }
  fs.writeFileSync(path.join(OUT, 'COPYRIGHT.txt'), COPYRIGHT_NOTICE.replace(/\. /g, '.\n\n') + '\n');
  console.log(`Copyright footer added to ${copyrightPages} pages, notice to ${copyrightScripts} scripts, wrote COPYRIGHT.txt`);
  console.log(`Generated ${recordPagesGenerated} art/architecture/cars/cooperation record pages, ${eraPagesGenerated} era pages, ${jobPagesGenerated} job pages, automobiles.html, observations.html (${allObservations.length} entries), inventions.html (${allInventions.length} entries), patents.html (${allPatents.length} entries), field-notes.html (${allFieldNotes.length} entries), place.html (${Object.keys(placesData).length} residences), and walter-reports.html (${allWalterReports.length} videos, ${allWalterReportDocs.length} reference docs)`);
  console.log(`Copied ${cooperationFilesCopied}/${allCooperationFiles.size} referenced cooperation documents -> ${path.relative(ROOT, OUT)}/cooperation/`);
  console.log(`Copied ${patentsFilesCopied}/${allPatentsFiles.size} referenced patents documents -> ${path.relative(ROOT, OUT)}/patents/`);
  console.log(`Copied ${copied}/${allMedia.size} referenced media files -> ${path.relative(ROOT, OUT)}/photos/`);
  console.log(`Copied ${videosCopied}/${allVideos.size} referenced videos -> ${path.relative(ROOT, OUT)}/videos/`);
  console.log(`Videos compressed this bake: ${videosCompressed}` + (videosCompressFailed ? `, ${videosCompressFailed} failed` : ''));
  console.log(`Posters: ${postersGenerated} generated, ${postersSkipped} already up to date, ${postersFailed} failed, ${postersCopied} copied -> ${path.relative(ROOT, OUT)}/videos/`);
  console.log(`Copied ${storyFilesCopied}/${allStoryFiles.size} referenced story attachments -> ${path.relative(ROOT, OUT)}/stories/`);
  console.log(`Wrote ${path.relative(ROOT, OUT)}/browse.html (person search list, formerly at index.html)`);
  console.log(lifelineBaked
    ? `Wrote ${path.relative(ROOT, OUT)}/index.html + ${path.relative(ROOT, OUT)}/lifeline.html (family-included, site root, ${lifelineData.stories.length} stories, ${lifelineData.eras.length} eras, ${Object.keys(lifelineData.peopleById).length} related people, ${lifelineData.signals.length} signals)`
    : `Skipped Storyhold bake -- index.html/lifeline.html NOT written (see Failed below)`);
  console.log(`Wrote ${path.relative(ROOT, OUT)}/data/index.json (people: ${peopleIndex.length}, stories: ${storiesIndexData.length}, eras: ${erasIndexData.length}, places: ${placesIndexData.length}, signals: ${signalsIndexData.length}, ai-research: ${aiResearchIndexData.length}, observations: ${observationsIndexData.length}, found: ${foundIndexData.length}, inventions: ${inventionsIndexData.length}) + ${path.relative(ROOT, OUT)}/llms.txt`);
  console.log(`Wrote ${path.relative(ROOT, OUT)}/robots.txt + ${path.relative(ROOT, OUT)}/sitemap.xml (${sitemapUrls.length} urls)`);
  if (failed.length) {
    console.log('Failed:');
    failed.forEach(f => console.log('  -', f.slug + ':', f.error));
    process.exitCode = 1;
  }
}

main().catch(e => { console.error(e); process.exit(1); });
