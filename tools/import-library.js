#!/usr/bin/env node
/* Builds data/exercises.json and data/library-report.json from a library source.
 *
 *   node tools/import-library.js                     fetch from the source
 *   node tools/import-library.js --file raw.json     use a downloaded copy
 *
 * The app reads only data/exercises.json, never the source directly. Later the
 * same normalized rows are upserted into Supabase by (source, source_id).
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const source = require(path.join(root, 'js/features/library/free-exercise-db.js'));

async function main() {
  const i = process.argv.indexOf('--file');
  const raw = i > 0
    ? JSON.parse(fs.readFileSync(process.argv[i + 1], 'utf8'))
    : await source.fetchAll(fetch);

  const exercises = [];
  const skipped = [];
  const mapped = {};
  const seen = new Set();
  for (const r of raw) {
    const res = source.normalize(r);
    if (res.skip) { skipped.push({ id: r && r.id, reason: res.skip }); continue; }
    if (seen.has(res.exercise.key)) { skipped.push({ id: r.id, reason: 'duplicate id' }); continue; }
    seen.add(res.exercise.key);
    for (const n of res.notes) mapped[n] = (mapped[n] || 0) + 1;
    exercises.push(res.exercise);
  }
  exercises.sort((a, b) => a.name.localeCompare(b.name));

  const out = { meta: source.meta, count: exercises.length, exercises };
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/exercises.json'), JSON.stringify(out));
  const report = { source: source.meta.source, version: source.meta.version, raw: raw.length,
    imported: exercises.length, skipped, mapped };
  fs.writeFileSync(path.join(root, 'data/library-report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`Imported ${exercises.length} of ${raw.length}; skipped ${skipped.length}.`);
  for (const [k, v] of Object.entries(mapped)) console.log(`  ${v} x ${k}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
