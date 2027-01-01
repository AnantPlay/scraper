// node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { address, merge, plan, TITLES } from './working.mjs';

test('an address is filled from the link rule', () => {
  const rule = { movie: '/movie/{tmdb}?play=true', episode: '/tv/{tmdb}/{season}/{episode}', anime: '/watch/{anilist}?ep={episode}&a={audio}', audio: { sub: 'jp' } };
  assert.equal(address('https://a.sc/home', rule, 'movie', TITLES.movie[0]), 'https://a.sc/movie/27205?play=true');
  assert.equal(address('https://a.sc/', rule, 'episode', TITLES.episode[0]), 'https://a.sc/tv/1399/1/1');
  assert.equal(address('https://a.sc/', rule, 'anime', TITLES.anime[0]), 'https://a.sc/watch/16498?ep=1&a=jp');
  assert.equal(address('https://a.sc/', { anime: '/x/{kitsu}' }, 'anime', TITLES.anime[0]), null);
  assert.equal(address('https://a.sc/', {}, 'movie', TITLES.movie[0]), null);
});

test('every site with a rule once, at the lists\' address, without those behind a human check', () => {
  const sites = { rows: { movies: [{ url: 'https://movy.sc/' }, { url: 'https://none.to/' }, { url: 'https://cf.st/' }], tv: [{ url: 'https://movy.sc/' }] } };
  const work = plan(sites, { 'movy.sx': { movie: '/movie/{tmdb}' }, 'cf.st': { movie: '/{tmdb}', cloudflare: true }, '@late': ['x'] });
  assert.deepEqual([...work.keys()], ['movy']);
  assert.deepEqual(work.get('movy').movie, ['https://movy.sc/movie/27205', 'https://movy.sc/movie/155']);
});

test('counts: played clears, nothing adds one, blocked keeps what was known', () => {
  const old = { a: { movie: 2 }, b: { movie: 1 }, c: { movie: 1 }, gone: { movie: 0 } };
  assert.deepEqual(merge(old, { a: { movie: 'played' }, b: { movie: 'nothing' }, c: { movie: 'blocked' }, d: { movie: 'blocked', episode: 'nothing' } }),
    { a: { movie: 0 }, b: { movie: 2 }, c: { movie: 1 }, d: { episode: 1 } });
  assert.deepEqual(merge(undefined, { a: { movie: 'played' } }), { a: { movie: 0 } });
});
