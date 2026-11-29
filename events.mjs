// Builds events.json, the "events" source AnantPlay reads: today's sports events (live and coming up), each with the sites showing it.
// Usage: node events.mjs [out.json]   (default events.json). Exits 1 and writes nothing when no schedule answered.
import { writeFileSync } from 'node:fs';

// Matchora's developer API is public: free, no key (https://matchora.st/developers). CricHD has no feed: its front page lists the events.
const MATCHORA = 'https://matchora.st/api/v1/schedule?watchable=1';
const CRICHD = 'https://crichd.at/';
const MIN_EVENTS = 5;   // fewer means the schedule changed its format or was down: keep the last good file

// How long an event of each sport is listed as on, in hours, when its schedule gives no end
const HOURS = { Soccer: 2, 'Ice Hockey': 2.75, Basketball: 2.5, 'American Football': 3.5, Cricket: 4, Rugby: 2, Snooker: 4, Motorsport: 3, Fighting: 4, Darts: 4, Baseball: 3.5, Tennis: 3 };

// The sports a country follows most: the app lists those first there. Everywhere else the order is how many are watching
export const FAVORITES = {
  IN: ['Cricket'], PK: ['Cricket'], BD: ['Cricket'], LK: ['Cricket'], NP: ['Cricket'], AF: ['Cricket'],
  AU: ['Cricket', 'Rugby'], NZ: ['Rugby', 'Cricket'], ZA: ['Rugby', 'Cricket'],
  US: ['American Football', 'Basketball', 'Baseball', 'Ice Hockey'], CA: ['Ice Hockey', 'Basketball', 'American Football'],
};

// A channel's country comes as a flag: its two letters
const country = flag => { const c = [...String(flag || '')].map(x => x.codePointAt(0) - 0x1F1E6); return c.length === 2 && c.every(n => n >= 0 && n < 26) ? String.fromCharCode(65 + c[0], 65 + c[1]) : ''; };

/** Matchora's schedule as events. A game it calls in play stays on past the usual length; a finished one is left out. */
export function matchora(json, now) {
  const out = [];
  for (const e of json.events || []) {
    if (!e.home || !e.kickoff || !e.page_url || e.finished) continue;
    const end = e.kickoff + Math.round((HOURS[e.sport] || 3) * 3600);
    out.push({
      title: e.away ? `${e.home} vs ${e.away}` : e.home,
      league: e.league || '',
      sport: e.sport || '',
      start: e.kickoff,
      end: e.live ? Math.max(end, now + 1800) : end,
      logos: [e.home_badge, e.away_badge].filter(Boolean),
      // how big the game is: the channels carrying it (known before it starts) plus who is watching now; and where it is on TV
      popularity: (e.channel_count || 0) + (e.watching || 0),
      countries: [...new Set((e.channels || []).map(c => country(c.country)).filter(Boolean))].sort(),
      links: [{ name: 'Matchora', url: e.page_url }],
    });
  }
  return out;
}

const text = s => s.replace(/&amp;/g, '&').replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();

/** CricHD's front page as events: each is a link to /events/..., its start and end, and two named logos (two teams, or a tournament and "Live"). */
export function crichd(html, base = CRICHD) {
  const out = [];
  for (const m of html.matchAll(/<a href="(\/events\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const start = Date.parse((m[2].match(/data-start="([^"]+)"/) || [])[1]) / 1000, end = Date.parse((m[2].match(/data-end="([^"]+)"/) || [])[1]) / 1000;
    const sides = [...m[2].matchAll(/<img src="([^"]+)" alt="([^"]*?)(?: Logo)?"/g)].map(i => ({ logo: i[1], name: text(i[2]) }));
    if (!start || !end || !sides.length) continue;
    // a tournament's page ("/events/international-league-t20") shows its name twice, long and short: one name, not "A vs B"
    const teams = sides.filter(s => !/^live$/i.test(s.name)).slice(0, /-vs-/.test(m[1]) ? 2 : 1);
    out.push({
      title: teams.map(s => s.name).join(' vs '),
      league: '',
      sport: 'Cricket',
      start,
      end,
      logos: teams.map(s => s.logo),
      popularity: 0,
      countries: [],
      links: [{ name: 'CricHD', url: new URL(m[1], base).href }],
    });
  }
  return out;
}

// CricHD's stream hosts whose players the app can play. The others are left out: one answers browsers only, one is gone
const PLAYS = /(^|\.)trend8\.st$/;

/**
 * An event page's streams as links, each straight to the stream's own player: the page lists them in a table (Link n, channel,
 * ..., Watch) behind an ad page that carries the player's address in ?src=. Opening that address skips the page and its ads.
 */
export function streams(html) {
  const out = [];
  for (const row of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => text(c[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' '));
    const src = (row[1].match(/<a href="[^"]*[?&]src=([^"]+)"/) || [])[1];
    if (!src || cells.length < 2) continue;
    let url;
    try { url = new URL(decodeURIComponent(text(src))); } catch { continue; }
    if (!PLAYS.test(url.hostname) || out.some(l => l.url === url.href)) continue;
    out.push({ name: `CricHD: ${cells[1] || 'Stream'}`, url: url.href });
  }
  return out;
}

// "Australia Cricket vs England Cricket" and "England vs Australia" are one game
const key = e => e.title.toLowerCase().replace(/\b(cricket|fc|cf|women|men)\b/g, '').split(/\s+vs\.?\s+/).map(t => t.replace(/[^a-z0-9]+/g, ' ').trim()).sort().join('|');

/** One list, soonest first: the same game from two schedules (same sides, starting within three hours) becomes one event with both sites. */
export function merge(...lists) {
  const out = [];
  for (const e of lists.flat()) {
    const same = out.find(o => o.sport === e.sport && key(o) === key(e) && (Math.abs(o.start - e.start) < 3 * 3600 || (e.start <= o.start && o.start < e.end)));
    if (!same) { out.push({ ...e, links: [...e.links] }); continue; }
    for (const l of e.links) if (!same.links.some(x => x.url === l.url)) same.links.push(l);
    if (!same.logos.length) same.logos = e.logos;
    same.popularity = Math.max(same.popularity, e.popularity);
    same.countries = [...new Set([...same.countries, ...e.countries])].sort();
  }
  return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'AnantPlay-scraper (https://github.com/AnantPlay/scraper)' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.text();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] || 'events.json', now = Math.floor(Date.now() / 1000);
  // one schedule down does not empty the file: the other still fills it
  const lists = await Promise.all([
    get(MATCHORA).then(t => matchora(JSON.parse(t), now)),
    // each event's own page gives its streams; an event with none the app can play is left out
    get(CRICHD).then(async t => {
      const out = [];
      for (const e of crichd(t)) {
        e.links = await get(e.links[0].url).then(streams, () => []);
        if (e.links.length) out.push(e);
      }
      return out;
    }),
  ].map(p => p.catch(e => { console.error(String(e)); return []; })));
  const events = merge(...lists).filter(e => e.end > now);
  if (events.length < MIN_EVENTS) { console.error(`only ${events.length} events: kept the old file`); process.exit(1); }
  writeFileSync(out, JSON.stringify({ updated: now, favorites: FAVORITES, events }) + '\n');
  console.log(`${events.length} events (${lists.map(l => l.length).join(' + ')}) -> ${out}`);
}
