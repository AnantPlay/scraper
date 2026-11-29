// node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchora, crichd, merge, streams } from './events.mjs';

const NOW = 1795968000;
const game = (o = {}) => ({ home: 'Australia Cricket', away: 'England Cricket', league: 'T20 Series', sport: 'Cricket', kickoff: NOW - 3600, live: true, finished: false,
  home_badge: 'https://m/a.png', away_badge: 'https://m/e.png', page_url: 'https://matchora.st/match/aus-eng-1', ...o });

test('schedule games become events', () => {
  const [e] = matchora({ events: [game()] }, NOW);
  assert.equal(e.title, 'Australia Cricket vs England Cricket');
  assert.equal(e.start, NOW - 3600);
  assert.deepEqual(e.links, [{ name: 'Matchora', url: 'https://matchora.st/match/aus-eng-1' }]);
  assert.deepEqual(e.logos, ['https://m/a.png', 'https://m/e.png']);
  const [big] = matchora({ events: [game({ channel_count: 5, watching: 16, channels: [{ country: '🇬🇧' }, { country: '🇦🇺' }, { country: '🇬🇧' }, { country: '' }] })] }, NOW);
  assert.equal(big.popularity, 21);
  assert.deepEqual(big.countries, ['AU', 'GB']);
});

test('a game in play stays on past its usual length; a finished or unlinked one is dropped', () => {
  const long = matchora({ events: [game({ kickoff: NOW - 9 * 3600 })] }, NOW)[0];
  assert.ok(long.end > NOW);
  assert.equal(matchora({ events: [game({ live: false, kickoff: NOW + 600 })] }, NOW)[0].end, NOW + 600 + 4 * 3600);
  assert.equal(matchora({ events: [game({ finished: true }), game({ page_url: '' })] }, NOW).length, 0);
});

const PAGE = `<a href="/events/england-vs-australia" target="_blank"><div data-start="2026-11-29T15:00:00Z" data-end="2026-11-29T20:00:00Z">Live Now!</div>
 <img src="https://c/eng.webp" alt="England Logo" width="15" /> England <img src="https://c/aus.webp" alt="Australia Logo" /> Australia</a>
 <a href="/events/ilt20"><div data-start="2026-11-23T13:00:00Z" data-end="2026-12-20T23:00:00Z"></div><img src="https://c/ilt.webp" alt="International League T20 Logo" /><img src="https://c/live.webp" alt="Live Logo" /></a>
 <a href="/leagues/ipl">IPL</a>`;

test('front-page events: teams, times, link; a tournament has one name', () => {
  const [match, cup] = crichd(PAGE);
  assert.equal(match.title, 'England vs Australia');
  assert.equal(match.start, Date.UTC(2026, 10, 29, 15) / 1000);
  assert.equal(match.links[0].url, 'https://crichd.at/events/england-vs-australia');
  assert.equal(cup.title, 'International League T20');
  assert.deepEqual(cup.logos, ['https://c/ilt.webp']);
});

test('the same game from two schedules is one event with both sites', () => {
  const start = Date.UTC(2026, 10, 29, 15) / 1000;
  const all = merge(matchora({ events: [game({ kickoff: start + 1800 }), game({ home: 'Arsenal', away: 'Chelsea', sport: 'Soccer', kickoff: start - 60, page_url: 'https://matchora.st/match/2' })] }, NOW), crichd(PAGE));
  assert.deepEqual(all.map(e => e.title), ['International League T20', 'Arsenal vs Chelsea', 'Australia Cricket vs England Cricket']);
  assert.deepEqual(all[2].links.map(l => l.name), ['Matchora', 'CricHD']);
});

test('an event page: its playable streams, straight to their players, named by channel', () => {
  const row = (n, name, src) => `<tr> <td>Link ${n}</td> <td>${name}</td> <td>Yes</td> <td>1500</td> <td>3</td> <td>English</td> <td> <a href="https://ads.example/fr.php?src=${src}" target="_blank"> Watch </a> </td> </tr>`;
  const page = `<table><tr><th>Link</th><th>Channel</th></tr>${row(1, 'Willow 2 HD', 'https://gone.example/embed/willow-2')}${row(2, 'Willow 2 HD', 'https://trend8.st/live-tv?ch=willow2-usa')}
    ${row(3, 'Sony Ten 1', 'https://trend8.st/live-tv?ch=sony-in')}${row(4, 'Sony Ten 1', 'https://trend8.st/live-tv?ch=sony-in')}</table><a href="/cricket">Cricket</a>`;
  assert.deepEqual(streams(page), [
    { name: 'CricHD: Willow 2 HD', url: 'https://trend8.st/live-tv?ch=willow2-usa' },
    { name: 'CricHD: Sony Ten 1', url: 'https://trend8.st/live-tv?ch=sony-in' },
  ]);
  assert.deepEqual(streams('<p>nothing here</p>'), []);
});
