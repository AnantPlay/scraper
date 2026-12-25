// node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toTitle, finish, groupsOf, tagsOf, pagesOf, series } from './brands.mjs';

test('toTitle: shape, and what is left out', () => {
  const t = toTitle('tv', { id: 85271, name: 'WandaVision', first_air_date: '2021-01-15', poster_path: '/a.jpg' }, 'tt9140560', '2026-11-14');
  assert.deepEqual(t, { id: 'tt9140560', type: 'series', name: 'WandaVision', year: '2021', poster: 'https://image.tmdb.org/t/p/w342/a.jpg', tmdb: '85271', pop: 0, date: '2021-01-15' });
  const rated = toTitle('movie', { id: 5, title: 'Rated', release_date: '2020-01-01', vote_average: 7.849, vote_count: 1200, popularity: 33.456 }, 'tt5', '2026-11-14');
  assert.deepEqual([rated.rating, rated.votes, rated.pop], ['7.8', 1200, 33.5]);
  assert.equal(toTitle('movie', { id: 1, title: 'No id', release_date: '2020-01-01' }, '', '2026-11-14'), null);
  const genred = toTitle('tv', { id: 7, name: 'G', first_air_date: '2020-01-01', genre_ids: [35, 10765, 99999] }, 'tt7', '2026-11-14');
  assert.deepEqual(genred.genres, ['Comedy', 'Sci-Fi & Fantasy']);   // an id TMDB adds later is left out
  assert.equal(toTitle('movie', { id: 2, title: 'Not out yet', release_date: '2027-05-01' }, 'tt1', '2026-11-14'), null);
  assert.equal(toTitle('movie', { id: 3, title: 'No date' }, 'tt2', '2026-11-14'), null);
});

test('finish: each title once, newest first, no working date, and a guard for a brand that came back nearly empty', () => {
  const titles = Array.from({ length: 11 }, (_, i) => ({ id: 'tt' + i, type: 'movie', name: 'T' + i, year: String(2000 + i), poster: '', tmdb: String(i), date: `${2000 + i}-01-01` }));
  const out = finish('marvel', [...titles, titles[3], null]);
  assert.equal(out.length, 11);
  assert.deepEqual(out.slice(0, 2).map(t => t.name), ['T10', 'T9']);
  assert.equal('date' in out[0], false);
  assert.throws(() => finish('marvel', titles.slice(0, 9)), /only 9 titles/);
});

test('tags: a brand group and animation; chips only for groups that narrow the list', () => {
  const item = { id: 1, title: 'What If', release_date: '2021-01-01', genre_ids: [16, 28] };
  assert.deepEqual(toTitle('movie', item, 'tt1', '2026-11-14', ['mcu']).tags, ['mcu', 'animation']);
  assert.equal('tags' in toTitle('movie', { ...item, genre_ids: [28] }, 'tt1', '2026-11-14'), false);
  const titles = Array.from({ length: 12 }, (_, i) => ({ id: 'tt' + i, tags: i < 6 ? ['mcu'] : i < 9 ? ['animation'] : [] }));
  assert.deepEqual(groupsOf([{ id: 'mcu', name: 'MCU', with_keywords: '180547' }], titles), [{ id: 'mcu', name: 'MCU' }]);   // 3 animated: too few
  assert.deepEqual(groupsOf(null, titles.map(t => ({ ...t, tags: ['animation'] }))), []);   // all of them: no chip
});

test('tagsOf: by narrowed query, by name, by kind, by years', () => {
  const groups = [{ id: 'mcu', name: 'MCU', with_keywords: '180547' }, { id: 'spiderman', name: 'Spider-Man', match: 'spider-man|venom' }, { id: 'both', name: 'Both', with_genres: '16', match: 'what if' },
    { id: 'infinity', name: 'Infinity', with_keywords: '180547', to: 2019 }, { id: 'channel', name: 'Channel', kind: 'tv', with_networks: '54' }];
  const t = (name, kind = 'movie', year = 2017) => ({ name, kind, year });
  assert.deepEqual(tagsOf(groups, t('Spider-Man: Homecoming'), ['mcu', 'infinity']), ['mcu', 'spiderman', 'infinity']);
  assert.deepEqual(tagsOf(groups, t('Spider-Man: No Way Home', 'movie', 2021), ['mcu', 'infinity']), ['mcu', 'spiderman']);
  assert.deepEqual(tagsOf(groups, t('Venom')), ['spiderman']);
  assert.deepEqual(tagsOf(groups, t('What If...?', 'tv'), ['both']), ['both']);
  assert.deepEqual(tagsOf(groups, t('What If...?', 'tv'), []), []);
  assert.deepEqual(tagsOf(groups, t('A show', 'tv'), ['channel']), ['channel']);
  assert.deepEqual(tagsOf(groups, t('A film'), ['channel']), []);
  assert.deepEqual(tagsOf(null, t('Anything')), []);
  assert.deepEqual(toTitle('movie', { id: 1, title: 'Doc', release_date: '2020-01-01', genre_ids: [99] }, 'tt1', '2026-11-14').tags, ['documentary']);
});

test('pagesOf: a whole list in files, each title once, most popular first, no working date', () => {
  const titles = Array.from({ length: 250 }, (_, i) => ({ id: 'tt' + i, type: 'movie', name: 'T' + i, pop: i, date: '2020-01-01' }));
  const pages = pagesOf([...titles, titles[5], null]);
  assert.deepEqual(pages.map(p => p.length), [100, 100, 50]);
  assert.equal(pages[0][0].name, 'T249');
  assert.equal('date' in pages[0][0], false);
  assert.deepEqual(pagesOf([]), []);
});

test('series: a film series is its collections and its shows, with the first picture; a short one passes its own minimum', async () => {
  const get = async path => ({
    '/collection/1': { backdrop_path: '/wide.jpg', parts: [{ id: 10, title: 'Panda', release_date: '2008-06-04' }, { id: 11, title: 'Panda 2', release_date: '2011-05-25' }] },
    '/tv/5': { id: 5, name: 'Panda: the show', first_air_date: '2018-11-16', genres: [{ id: 16, name: 'Animation' }] },
  })[path];
  const { found, image } = await series({ collections: [1], shows: [5] }, get);
  assert.deepEqual(found.map(f => f.kind + f.item.id), ['movie10', 'movie11', 'tv5']);
  assert.equal(image, 'https://image.tmdb.org/t/p/w300/wide.jpg');
  const titles = found.map(({ kind, item }) => toTitle(kind, item, 'tt' + item.id, '2026-12-25'));
  assert.deepEqual(finish('panda', titles, 2).map(t => t.name), ['Panda: the show', 'Panda 2', 'Panda']);
  assert.deepEqual(titles[2].tags, ['animation']);
  const more = await series({ movies: [7], queries: [{ kind: 'movie', with_keywords: '9' }] }, async p => ({ '/movie/7': { id: 7, title: 'On its own', genres: [] } })[p],
    async function* (kind, q) { yield { id: +q.with_keywords, title: 'Found', backdrop_path: '/found.jpg' }; });
  assert.deepEqual([more.found.map(f => f.kind + f.item.id), more.image], [['movie7', 'movie9'], 'https://image.tmdb.org/t/p/w300/found.jpg']);
  assert.throws(() => finish('panda', titles.slice(0, 1), 2), /only 1 titles/);
});
