// Which sites play right now: opens a well-known film, episode and anime episode on every site the title links can open, and looks
// for a video that really started. Writes working.json, which AnantPlay reads to try the sites that play first.
// Needs a Chrome that is already running with --remote-debugging-port (see .github/workflows/working.yml).
//   node working.mjs working.json            every site
//   ONLY=movy,bingr node working.mjs out.json     some of them, by name
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const LINKS = 'https://raw.githubusercontent.com/AnantPlay/sources/main/deeplinks.json';
const LONG = 600;          // seconds: a video this long is the title itself, not an advert or a trailer
const PATIENCE = 45000;    // ms a page gets
const AT_ONCE = 4;         // pages open together

// Two titles of each kind, so one that a site happens to lack does not count against it
export const TITLES = {
  movie: [{ tmdb: 27205, imdb: 'tt1375666' }, { tmdb: 155, imdb: 'tt0468569' }],
  episode: [{ tmdb: 1399, imdb: 'tt0944947', season: 1, episode: 1 }, { tmdb: 1396, imdb: 'tt0903747', season: 1, episode: 1 }],
  anime: [{ anilist: 16498, mal: 16498, episode: 1, season: 1 }, { anilist: 113415, mal: 40748, episode: 1, season: 1 }],
};

export const host = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const name = h => h.replace(/\.[^.]+$/, '');   // as the app: a site that moved to another ending is the same site

/** The address of a title on a site, by the site's link rule; null when the rule has no such kind or needs a number we lack. */
export function address(site, rule, kind, title) {
  let missing = false;
  const path = rule[kind]?.replace(/\{(\w+)\}/g, (_, k) => {
    const v = k === 'audio' ? rule.audio?.sub ?? 'sub' : title[k];
    if (v === undefined) missing = true;
    return v;
  });
  if (!path || missing) return null;
  try { return new URL(path, new URL(site).origin).href; } catch { return null; }
}

/** What to open: every site of the lists that has a link rule, once, at the lists' address. Sites behind a "verify you are human" page are left out. */
export function plan(sites, links) {
  const byName = {};
  for (const [h, rule] of Object.entries(links)) if (!h.startsWith('@')) byName[name(h)] ??= rule;
  const out = new Map();
  for (const row of ['movies', 'tv', 'anime', 'more']) for (const s of sites.rows[row] ?? []) {
    const h = host(s.url), rule = links[h] ?? byName[name(h)];
    if (!rule || rule.cloudflare || out.has(name(h))) continue;
    const jobs = {};
    for (const kind of Object.keys(TITLES)) {
      const urls = TITLES[kind].map(t => address(s.url, rule, kind, t)).filter(Boolean);
      if (urls.length) jobs[kind] = urls;
    }
    if (Object.keys(jobs).length) out.set(name(h), jobs);
  }
  return out;
}

/**
 * The new counts: checks in a row without a video, 0 when one played. A page that could not be looked at (blocked, a human check,
 * down for a moment) says nothing about the site, so its old count stays.
 */
export function merge(old, seen) {
  const out = {};
  for (const [site, kinds] of Object.entries(seen)) for (const [kind, what] of Object.entries(kinds)) {
    const before = old?.[site]?.[kind], now = what === 'played' ? 0 : what === 'nothing' ? Math.min(9, (before ?? 0) + 1) : before;
    if (now !== undefined) (out[site] ??= {})[kind] = now;
  }
  return out;
}

// ---- the browser, over its debugging socket ----

export class Browser {
  static async open(ws) {
    const b = new Browser();
    b.ws = new WebSocket(ws);
    b.id = 0; b.calls = new Map(); b.hooks = new Set();
    await new Promise((ok, no) => { b.ws.onopen = ok; b.ws.onerror = () => no(new Error('no browser at ' + ws)); });
    b.ws.onmessage = m => {
      const d = JSON.parse(m.data);
      if (d.id) { const c = b.calls.get(d.id); b.calls.delete(d.id); d.error ? c?.no(new Error(d.error.message)) : c?.ok(d.result); }
      else for (const h of b.hooks) h(d);
    };
    return b;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    return new Promise((ok, no) => {
      this.calls.set(id, { ok, no });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
      setTimeout(() => { if (this.calls.delete(id)) no(new Error(method + ' timed out')); }, 15000);
    });
  }
}

const QUIET = `(() => { const p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { this.muted = true; return p.call(this); }; })()`;
// In one frame: the longest video that has data, and where a play button is when nothing plays yet
const LOOK = `(() => {
  let long = 0;
  for (const v of document.querySelectorAll('video')) { v.muted = true; if (v.readyState >= 2 && v.duration > long) long = v.duration; }
  if (!long) {
    const b = [...document.querySelectorAll('button,[role=button],a,div,svg')].find(e => {
      const r = e.getBoundingClientRect();
      if (r.width < 24 || r.height < 24 || r.width > 400 || r.bottom < 0 || r.top > innerHeight) return false;
      return /\\b(play|watch now|big-play|vjs-big|jw-icon-display|plyr__control--overlaid)\\b/i.test([e.id, e.getAttribute('class'), e.getAttribute('aria-label'), e.children.length < 3 ? e.textContent.trim().slice(0, 20) : ''].join(' '));
    });
    if (b && b.click) b.click();
  }
  return { long: isFinite(long) ? long : 0, title: document.title, words: (document.body?.innerText || '').slice(0, 400) };
})()`;
const HUMAN = /just a moment|verify(ing)? you are (a )?human|attention required|checking your browser|access denied|ddos-guard|error 10(15|20)/i;
const DOWN = /domain (is )?for sale|this site can.t be reached|parked/i;

/** Opens one address and waits for a video: "played", "nothing", or "blocked" when the site did not let us look. */
export async function look(b, url, patience = PATIENCE) {
  const { targetId } = await b.send('Target.createTarget', { url: 'about:blank', background: true });
  const sessions = new Map(), extra = new Set();   // the page and its frames that run in processes of their own
  const ready = s => Promise.all([
    b.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, s),
    b.send('Page.enable', {}, s), b.send('Page.addScriptToEvaluateOnNewDocument', { source: QUIET }, s),
  ]).catch(() => {}).then(() => b.send('Runtime.runIfWaitingForDebugger', {}, s)).catch(() => {});
  let status = 0, page;
  const hook = d => {
    if (d.method === 'Target.attachedToTarget' && sessions.has(d.sessionId)) { sessions.set(d.params.sessionId, 1); ready(d.params.sessionId); }
    if (d.method === 'Target.detachedFromTarget') sessions.delete(d.params.sessionId);
    if (d.method === 'Target.targetCreated' && d.params.targetInfo.openerId === targetId) extra.add(d.params.targetInfo.targetId);   // an advert's tab
    if (d.method === 'Network.responseReceived' && d.sessionId === page && d.params.type === 'Document') status ||= d.params.response.status;
  };
  b.hooks.add(hook);
  try {
    page = (await b.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    sessions.set(page, 1);
    await b.send('Network.enable', {}, page);
    await ready(page);
    await b.send('Emulation.setFocusEmulationEnabled', { enabled: true }, page);   // a tab in the background counts as the one in front: players wait for that
    const nav = await b.send('Page.navigate', { url }, page);
    if (nav.errorText) return 'blocked';
    const end = Date.now() + patience;
    let human = false, down = false;
    for (let n = 0; Date.now() < end; n++) {
      await new Promise(r => setTimeout(r, 2500));
      for (const t of extra) { extra.delete(t); b.send('Target.closeTarget', { targetId: t }).catch(() => {}); }
      for (const s of [...sessions.keys()]) {
        for (const contextId of await frames(b, s)) {
          const r = await b.send('Runtime.evaluate', { expression: LOOK, returnByValue: true, contextId }, s).catch(() => null), v = r?.result?.value;
          if (!v) continue;
          if (v.long >= LONG) return 'played';
          if (s === page) { human = HUMAN.test(v.title + ' ' + v.words); down ||= DOWN.test(v.title + ' ' + v.words); }
        }
      }
      if (human && n > 8) return 'blocked';
      if (n % 3 === 1) {   // a player that waits for a real press
        const at = { x: 640, y: 360, button: 'left', clickCount: 1 };
        await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at }, page).catch(() => {});
        await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at }, page).catch(() => {});
      }
    }
    return human || (!down && (status === 403 || status === 429 || status >= 500)) ? 'blocked' : 'nothing';
  } catch {
    return 'blocked';
  } finally {
    b.hooks.delete(hook);
    for (const t of [...extra, targetId]) b.send('Target.closeTarget', { targetId: t }).catch(() => {});
  }
}

/** A world of our own in each of the page's frames (the ones in its process). */
async function frames(b, s) {
  const out = [], walk = t => { out.push(t.frame.id); for (const c of t.childFrames ?? []) walk(c); };
  try { walk((await b.send('Page.getFrameTree', {}, s)).frameTree); } catch { return [undefined]; }
  const ids = await Promise.all(out.map(frameId => b.send('Page.createIsolatedWorld', { frameId }, s).then(r => r.executionContextId, () => null)));
  return ids.filter(Boolean);
}

export async function check(b, work, log = () => {}) {
  await b.send('Target.setDiscoverTargets', { discover: true });   // tells of the tabs adverts open
  const queue = [...work].flatMap(([site, jobs]) => Object.entries(jobs).map(([kind, urls]) => ({ site, kind, urls }))), seen = {};
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let j; (j = queue.shift()); ) {
      const t = Date.now(), got = [];
      for (const u of j.urls) { got.push(await look(b, u)); if (got.at(-1) !== 'nothing') break; }   // the second title only when the first did nothing
      (seen[j.site] ??= {})[j.kind] = got.at(-1);
      log(`${j.site} ${j.kind}: ${got.at(-1)} (${Math.round((Date.now() - t) / 1000)} s)`);
    }
  }));
  return seen;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2] ?? 'working.json';
  const sites = JSON.parse(await readFile(new URL('sites.json', import.meta.url), 'utf8'));
  const links = await (await fetch(process.env.LINKS ?? LINKS)).json();
  const old = await readFile(file, 'utf8').then(JSON.parse, () => ({}));
  const work = plan(sites, links), only = process.env.ONLY?.split(',');
  if (only) for (const k of work.keys()) if (!only.includes(k)) work.delete(k);
  const ws = process.env.CDP ?? (await (await fetch('http://127.0.0.1:9222/json/version')).json()).webSocketDebuggerUrl;
  const b = await Browser.open(ws), seen = await check(b, work, console.log);
  b.ws.close();
  const all = Object.values(seen).flatMap(Object.values), played = all.filter(x => x === 'played').length;
  console.log(`${work.size} sites: ${played} of ${all.length} played, ${all.filter(x => x === 'blocked').length} could not be looked at`);
  if (!only && played < 10) { console.error('Too few play: the check itself is broken, the last good file stays'); process.exit(1); }
  await writeFile(file, JSON.stringify({ at: Math.floor(Date.now() / 1000), sites: merge(old.sites, seen) }, null, 1) + '\n');
}
