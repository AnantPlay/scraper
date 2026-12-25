// Builds collections.json, the brand lists inside a platform (Disney+ > Marvel, Pixar...) that AnantPlay shows, from TMDB.
// Usage: TMDB_KEY=<v3 key or v4 token> node brands.mjs [out.json] [dir]   (default collections.json, brands: each brand's whole list in files)
//        TMDB_KEY=... node brands.mjs --check                        prints the names behind brands.json's company / network ids
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const API = 'https://api.themoviedb.org/3', IMG = 'https://image.tmdb.org/t/p/w342', WIDE = 'https://image.tmdb.org/t/p/w300';
const MIN = 10;      // fewer titles for a brand means a wrong id or a TMDB change: fail, keep the old file
const PAGES = 10;    // per query: the 200 most popular (a brand's `pages` in brands.json says otherwise: a big studio keeps its top 100)
const MIN_GROUP = 5;
const DEEP = 50;       // per query, for a brand's whole list: up to 1000 titles, most popular first
const PER_FILE = 100;  // titles per file of a whole list: brands/<brand>/<movie|series>-<n>.json, n from 1 (the app loads the next as you scroll)

const key = process.env.TMDB_KEY || '';
const wait = ms => new Promise(r => setTimeout(r, ms));
// TMDB allows about 40 requests a second: every request (from any number of parallel ones) takes the next slot of 35 a second
const GAP = 1000 / 35;
let nextSlot = 0;
async function slot() {
  const now = Date.now(), at = Math.max(now, nextSlot);
  nextSlot = at + GAP;
  if (at > now) await wait(at - now);
}

export async function tmdb(path, params = {}) {
  const u = new URL(API + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const bearer = key.length > 40;   // a v4 token goes in a header, a v3 key in the address
  if (!bearer) u.searchParams.set('api_key', key);
  for (let i = 0; ; i++) {
    let r;
    await slot();
    try {
      r = await fetch(u, bearer ? { headers: { Authorization: `Bearer ${key}` } } : {});
    } catch (e) {   // a dropped connection: a few more tries before giving up
      if (i >= 5) throw e;
      await wait(1500 * (i + 1));
      continue;
    }
    if (r.status === 429 && i < 5) { await wait(2000 * (i + 1)); continue; }
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
}

const GENRES = { 16: 'animation', 99: 'documentary' };   // TMDB's genre ids (the same for movies and series) that become tags
// Every TMDB genre's name, movies' and series' ids together: the app's genre chips filter New and Popular rows by them
const GENRE_NAMES = { 28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family',
  14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Science Fiction', 10770: 'TV Movie',
  53: 'Thriller', 10752: 'War', 37: 'Western', 10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News', 10764: 'Reality',
  10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics' };

/**
 * One TMDB result as the app's title; null without an IMDb id (the app keys titles by it) or before it is out.
 * `tags` are the brand's groups it belongs to (brands.json "groups": "mcu"); "animation" and "documentary" are added from its genres.
 * `pop`, `votes` and `rating` let the app make its Trending, Popular and Top rated rows.
 */
export function toTitle(kind, item, imdb, today, tags = []) {
  const date = item.release_date || item.first_air_date || '';
  if (!imdb || !/^tt\d+$/.test(imdb) || !date || date > today) return null;
  const all = [...tags, ...Object.keys(GENRES).filter(g => (item.genre_ids || []).includes(+g)).map(g => GENRES[g])];
  const genres = (item.genre_ids || []).map(g => GENRE_NAMES[g]).filter(Boolean);
  return { id: imdb, type: kind === 'tv' ? 'series' : 'movie', name: item.title || item.name || '', year: date.slice(0, 4),
    poster: item.poster_path ? IMG + item.poster_path : '', tmdb: String(item.id),
    ...(item.vote_count ? { rating: Number(item.vote_average || 0).toFixed(1), votes: item.vote_count } : {}), pop: Math.round((item.popularity || 0) * 10) / 10,
    ...(all.length ? { tags: all } : {}), ...(genres.length ? { genres } : {}), date };
}

/**
 * Which of a brand's groups a title ({name, kind, year}) is in. A group is the brand's own queries narrowed by more TMDB parameters
 * (`found` = the ids of the groups whose narrowed queries returned this title), by a `match` on the name, by `kind` (movie | tv),
 * by `from` / `to` years, or by several of these.
 */
export function tagsOf(groups, title, found = []) {
  return (groups || []).filter(({ id, name: label, match, kind, from, to, ...extra }) =>
    (!Object.keys(extra).length || found.includes(id)) && (!match || new RegExp(match, 'i').test(title.name)) &&
    (!kind || kind === title.kind) && (!from || title.year >= from) && (!to || title.year <= to)).map(g => g.id);
}

/**
 * The groups the app offers as rows on a brand's page: the brand's own (brands.json), then Animation and Documentaries. One that holds
 * fewer than MIN_GROUP titles, or nearly every title (Pixar is all animation), would be a row that says nothing: left out.
 */
export function groupsOf(own, titles) {
  return [...(own || []).map(g => ({ id: g.id, name: g.name })), { id: 'animation', name: 'Animation' }, { id: 'documentary', name: 'Documentaries' }].filter(g => {
    const n = titles.filter(t => (t.tags || []).includes(g.id)).length;
    return n >= MIN_GROUP && n <= titles.length * 0.9;
  });
}

/** A brand's titles: each once, newest first, without the working `date`. Throws when there are too few. */
export function finish(brand, titles, min = MIN) {
  const seen = new Set();
  const out = titles.filter(t => t && t.name && !seen.has(t.id) && seen.add(t.id)).sort((a, b) => b.date.localeCompare(a.date));
  if (out.length < min) throw new Error(`${brand}: only ${out.length} titles, keeping the old file`);
  return out.map(({ date, ...t }) => t);
}

/** A whole list in files: each title once, most popular first, PER_FILE to a file (the last one shorter). */
export function pagesOf(titles, per = PER_FILE) {
  const seen = new Set(), all = titles.filter(t => t && t.name && !seen.has(t.id) && seen.add(t.id)).sort((a, b) => b.pop - a.pop).map(({ date, ...t }) => t);
  const out = [];
  for (let i = 0; i < all.length; i += per) out.push(all.slice(i, i + per));
  return out;
}

/** A discover query's results, most popular first, PAGES pages at most. */
export async function* discover(kind, query, pages = PAGES) {
  const params = { sort_by: 'popularity.desc', include_adult: 'false', 'vote_count.gte': kind === 'tv' ? '10' : '30', ...query };
  for (let page = 1; page <= pages; page++) {
    const d = await tmdb(`/discover/${kind}`, { ...params, page: String(page) });
    yield* d.results;
    if (page >= d.total_pages) break;
  }
}

/**
 * A film series' titles as {kind, item}, and its picture: every film of its TMDB collections (brands.json "collections"), the
 * films and shows named by id ("movies", "shows"), and what its "queries" find (MCU: a keyword). Shaped as discover's results,
 * so toTitle takes them.
 */
export async function series(b, get = tmdb, find = discover) {
  const found = [];
  let image = '';
  for (const id of b.collections || []) {
    const c = await get(`/collection/${id}`);
    image = image || c.backdrop_path || (c.parts || []).map(p => p.backdrop_path).find(Boolean) || '';
    for (const item of c.parts || []) found.push({ kind: 'movie', item });
  }
  for (const [kind, ids] of [['movie', b.movies || []], ['tv', b.shows || []]]) for (const id of ids) {
    const d = await get(`/${kind}/${id}`);
    image = image || d.backdrop_path || '';
    found.push({ kind, item: { ...d, genre_ids: (d.genres || []).map(g => g.id) } });
  }
  for (const { kind, ...query } of b.queries || []) for await (const item of find(kind, query, DEEP)) {
    image = image || item.backdrop_path || '';
    found.push({ kind, item });
  }
  return { found, image: image && WIDE + image };
}

async function build(config, old, deep) {
  // IMDb ids found before are kept: one TMDB call per new title only (also those of the whole lists, in their files)
  const known = new Map();
  for (const p of Object.values((old && old.platforms) || {})) for (const b of p.brands || []) for (const t of b.titles || []) known.set(t.type + t.tmdb, t.id);
  for (const list of Object.values(deep)) for (const t of list) known.set(t.type + t.tmdb, t.id);
  const whole = {};   // brand > its whole list, both kinds
  const today = new Date().toISOString().slice(0, 10);
  const out = { platforms: {} };
  for (const [pid, p] of Object.entries(config.platforms)) {
    out.platforms[pid] = { brands: [] };
    for (const b of p.brands) {
      // A group is the brand's own queries narrowed further (MCU = Marvel's titles with TMDB's MCU keyword)
      const inGroup = new Map();   // "movie299534" > ["mcu"]
      for (const { id, name, match: byName, kind: only, from, to, ...extra } of b.groups || [])
        if (Object.keys(extra).length) for (const { kind, match, ...query } of b.queries.filter(q => !only || q.kind === only))
          for await (const item of discover(kind, { ...query, ...extra }, b.pages)) inGroup.set(kind + item.id, [...(inGroup.get(kind + item.id) || []), id]);
      const titles = [];
      whole[b.id] = [];
      const imdbOf = async (kind, id) => {
        const k = (kind === 'tv' ? 'series' : 'movie') + id;
        if (!known.get(k)) known.set(k, (await tmdb(`/${kind}/${id}/external_ids`)).imdb_id || '');
        return known.get(k);
      };
      if (pid.endsWith('series')) {   // a film series: the whole of it is one short list
        const { found, image } = await series(b);
        for (const { kind, item } of found) titles.push(toTitle(kind, item, await imdbOf(kind, item.id), today));
        const done = finish(b.id, titles, b.min);
        whole[b.id] = titles;
        console.log(`${pid} ${b.id}: ${done.length} titles`);
        out.platforms[pid].brands.push({ id: b.id, name: b.name, color: b.color, ...(b.genre ? { genre: b.genre } : {}), ...(image ? { image } : {}), titles: done });
        continue;
      }
      // `match`: only titles whose name fits (a studio that makes more than the brand: Lucasfilm also made Indiana Jones)
      // The first `pages` pages are the brand's list in collections.json (as before); DEEP pages are its whole list
      for (const { kind, match, ...query } of b.queries) {
        const fits = match ? new RegExp(match, 'i') : null;
        let n = 0;
        for await (const item of discover(kind, query, DEEP)) {
          const top = n++ < (b.pages || PAGES) * 20;
          if (fits && !fits.test(item.title || item.name || '')) continue;
          const imdb = await imdbOf(kind, item.id);
          const about = { name: item.title || item.name || '', kind, year: +(item.release_date || item.first_air_date || '').slice(0, 4) };
          const t = toTitle(kind, item, imdb, today, tagsOf(b.groups, about, inGroup.get(kind + item.id)));
          if (top) titles.push(t);
          whole[b.id].push(t);
        }
      }
      const done = finish(b.id, titles);
      console.log(`${pid} ${b.id}: ${done.length} titles`);
      const groups = groupsOf(b.groups, done);
      if (groups.length) console.log(`  rows: ${groups.map(g => `${g.name} ${done.filter(t => (t.tags || []).includes(g.id)).length}`).join(', ')}`);
      out.platforms[pid].brands.push({ id: b.id, name: b.name, color: b.color, ...(groups.length ? { groups } : {}), titles: done });
    }
  }
  return { out, whole };
}

/** The whole lists as files under `dir` (brands/): <brand>/<movie|series>-<n>.json, each {"titles": [...]}; old files go first. */
function writeWhole(dir, whole) {
  for (const [brand, titles] of Object.entries(whole)) {
    rmSync(`${dir}/${brand}`, { recursive: true, force: true });
    mkdirSync(`${dir}/${brand}`, { recursive: true });
    for (const kind of ['movie', 'series']) {
      const pages = pagesOf(titles.filter(t => t && t.type === kind));
      pages.forEach((p, i) => writeFileSync(`${dir}/${brand}/${kind}-${i + 1}.json`, JSON.stringify({ titles: p }) + '\n'));
      if (pages.length) console.log(`  ${brand} ${kind}: ${pages.reduce((n, p) => n + p.length, 0)} titles in ${pages.length} files`);
    }
  }
}

/** The titles of the whole lists written before (for their IMDb ids). */
function readWhole(dir) {
  const out = {};
  if (!existsSync(dir)) return out;
  for (const brand of readdirSync(dir)) {
    out[brand] = [];
    for (const f of readdirSync(`${dir}/${brand}`)) try { out[brand].push(...JSON.parse(readFileSync(`${dir}/${brand}/${f}`, 'utf8')).titles); } catch { }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!key) { console.error('TMDB_KEY is not set'); process.exit(1); }
  const config = JSON.parse(readFileSync('brands.json', 'utf8'));
  if (process.argv[2] === '--check') {
    for (const p of Object.values(config.platforms)) for (const b of p.brands) for (const id of b.collections || []) console.log(b.id, 'collection', id, (await tmdb(`/collection/${id}`)).name);
    for (const p of Object.values(config.platforms)) for (const b of p.brands) for (const q of b.queries || []) {
      for (const id of (q.with_companies || '').split('|').filter(Boolean)) console.log(b.id, 'company', id, (await tmdb(`/company/${id}`)).name);
      for (const id of (q.with_networks || '').split('|').filter(Boolean)) console.log(b.id, 'network', id, (await tmdb(`/network/${id}`)).name);
    }
  } else {
    const file = process.argv[2] || 'collections.json', dir = process.argv[3] || 'brands';
    const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    const { out, whole } = await build(config, old, readWhole(dir));
    writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
    writeWhole(dir, whole);
  }
}
