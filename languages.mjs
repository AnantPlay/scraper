// Builds languages/<Name>.json: for each language AnantPlay lists on its Movies and TV tabs, TMDB's new titles (newest release first, whatever
// their popularity), its popular ones (most votes), its top rated and its classics, movies and series. The app shows them as rows above the
// language's full list.
// Usage: TMDB_KEY=<v3 key or v4 token> node languages.mjs [Name ...]   (every language without names; one file each, the old one stays on a failure)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { discover, tmdb, toTitle } from './brands.mjs';

// The names the app's language lists use > TMDB's original_language
export const LANGUAGES = {
  Hindi: 'hi', Tamil: 'ta', Telugu: 'te', Malayalam: 'ml', Kannada: 'kn', Bengali: 'bn', Marathi: 'mr', Punjabi: 'pa', Gujarati: 'gu', Urdu: 'ur', Sinhalese: 'si',
  Nepali: 'ne', Japanese: 'ja', Korean: 'ko', Mandarin: 'zh', Malay: 'ms', Thai: 'th', Vietnamese: 'vi', Indonesian: 'id', Tagalog: 'tl',
  Turkish: 'tr', Persian: 'fa', Hebrew: 'he', Arabic: 'ar', Kurdish: 'ku', Russian: 'ru', Ukrainian: 'uk', Belarusian: 'be', Kazakh: 'kk',
  Uzbek: 'uz', Georgian: 'ka', Armenian: 'hy', Polish: 'pl', Czech: 'cs', Slovak: 'sk', Hungarian: 'hu', Romanian: 'ro', Bulgarian: 'bg',
  Greek: 'el', Serbian: 'sr', Croatian: 'hr', Slovenian: 'sl', Albanian: 'sq', German: 'de', French: 'fr', Italian: 'it', Dutch: 'nl',
  Spanish: 'es', Catalan: 'ca', Portuguese: 'pt', Swedish: 'sv', Norwegian: 'no', Danish: 'da', Finnish: 'fi', Estonian: 'et', Latvian: 'lv',
  Lithuanian: 'lt', Afrikaans: 'af', Zulu: 'zu', Swahili: 'sw', Somali: 'so', English: 'en', Irish: 'ga',
};
// Nothing is hidden: New is every release of the last year, Popular the 100 most voted for; the app shows 15 of a row and More opens all of it.
// What is left out: films under an hour (shorts) and titles TMDB has no IMDb id for (the app's title pages are built on it).
const POPULAR_TOP = 100;
// The app's full language list comes from a TMDB addon that has no list for these: their file carries it as `all` (most voted first)
export const FULL = new Set(['Gujarati']);
const NEW_DAYS = 365;
// The Movies and TV tabs with the All chip: Popular only, every language's 100 most voted (their New row is the catalog's own New list)
export const ALL = 'All';
// Two more rows, 60 each: Top rated (best score with enough votes that it means something: fewer for a smaller language, more for All)
// and Classics (the most voted from before 2000)
const MORE_TOP = 60, CLASSIC_BEFORE = '1999-12-31';
export const votesFloor = (code, kind) => (code ? 50 : 1000) / (kind === 'tv' ? 2 : 1);

/** A row as the app reads it: the titles without the working `date`. */
export function row(titles) {
  return titles.map(({ date, ...t }) => t);
}

/** The date `days` before `today` ("2026-11-15"). */
export function before(today, days) {
  return new Date(Date.parse(today + 'T00:00:00Z') - days * 86400000).toISOString().slice(0, 10);
}

async function build(code, old, today, full = false) {
  // IMDb ids found before are kept: one TMDB call per new title only
  const known = new Map();
  for (const rows of Object.values(old || {})) for (const list of Object.values(rows)) for (const t of list) known.set(t.type + t.tmdb, t.id);
  async function collect(kind, type, query, top = Infinity) {
    const titles = [], batch = [];
    const flush = async () => {   // a page's IMDb ids asked for at once (the request pace is kept in tmdb)
      const ids = await Promise.all(batch.map(async item => known.get(type + item.id) || (await tmdb(`/${kind}/${item.id}/external_ids`)).imdb_id || ''));
      batch.forEach((item, i) => {
        const t = titles.length < top ? toTitle(kind, item, ids[i], today) : null;   // one with no poster gets the app's letter tile
        if (t) titles.push(t);
      });
      batch.length = 0;
    };
    for await (const item of discover(kind, { ...(code ? { with_original_language: code } : {}), ...query }, top === Infinity ? 100 : Math.ceil(top / 20) * 2)) {
      if (titles.length >= top) break;
      batch.push(item);
      if (batch.length === 20) await flush();
    }
    if (batch.length) await flush();
    return titles;
  }
  const out = {};
  for (const [kind, type] of [['movie', 'movie'], ['tv', 'series']]) {
    const voted = await collect(kind, type, { sort_by: 'vote_count.desc', 'vote_count.gte': '0' }, full ? Infinity : POPULAR_TOP);   // most voted first, no floor
    out[type] = { popular: row(voted.slice(0, POPULAR_TOP)) };
    if (full) out[type].all = row(voted);
    out[type].top = row(await collect(kind, type, { sort_by: 'vote_average.desc', 'vote_count.gte': String(votesFloor(code, kind)) }, MORE_TOP));
    const first = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
    out[type].classic = row(await collect(kind, type, { sort_by: 'vote_count.desc', [first + '.lte']: CLASSIC_BEFORE, 'vote_count.gte': '0' }, MORE_TOP));
    if (!code) continue;   // All: no New of its own
    // New: every release of the last year, newest first, whatever its votes (a film just out has none yet); films of an hour or more
    const date = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
    const fresh = await collect(kind, type, { sort_by: date + '.desc', [date + '.lte']: today, [date + '.gte']: before(today, NEW_DAYS), 'vote_count.gte': '0',
      ...(kind === 'movie' ? { 'with_runtime.gte': '60' } : {}) });
    out[type].new = row(fresh.sort((a, b) => b.date.localeCompare(a.date)));
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!process.env.TMDB_KEY) { console.error('TMDB_KEY is not set'); process.exit(1); }
  const names = process.argv.length > 2 ? process.argv.slice(2) : [...Object.keys(LANGUAGES), ALL];
  const today = new Date().toISOString().slice(0, 10);
  mkdirSync('languages', { recursive: true });
  let written = 0;
  async function one(name) {
    const file = `languages/${name}.json`;
    try {
      const data = await build(LANGUAGES[name] || '', existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null, today, FULL.has(name));
      const sizes = Object.entries(data).map(([type, rows]) => Object.entries(rows).map(([r, l]) => `${type} ${r} ${l.length}`)).flat();
      if (!sizes.some(s => !s.endsWith(' 0'))) { console.log(`${name}: nothing to show`); return; }
      writeFileSync(file, JSON.stringify(data) + '\n');
      written++;
      console.log(`${name}: ${sizes.join(', ')}`);
    } catch (e) {   // this language keeps its old file; the run only fails when none could be written
      console.error(`${name}: ${e.message}`);
    }
  }
  for (const name of names) if (!LANGUAGES[name] && name !== ALL) { console.error(`${name}: not a language of the table`); process.exit(1); }
  const queue = [...names];   // six languages at a time: their requests share tmdb's pace, so none waits on another's slow pages
  await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await one(queue.shift()); }));
  if (!written) process.exit(1);
}
