import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Phase 4.3: the title page's data (availability groups, details, similar).
function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, {
    exports, require(name) {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    }, console: { warn() {}, error() {} },
  }, { filename: file });
  return exports;
}

// Values from the vm realm have other prototypes: compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value));

const services = load('src/lib/services.ts', {});
const standIns = load('src/lib/stand-ins.ts', {});
const availability = load('src/lib/availability.ts', { '@/lib/services': services, '@/lib/stand-ins': standIns });
const entry = (id, name, display_priority = 10) => ({ provider_id: id, provider_name: name, logo_path: `/${id}.png`, display_priority });

test('Availability: grouped by offer type, your services first, ad tiers folded into their service', () => {
  const result = availability.groupAvailability({
    link: 'https://www.themoviedb.org/tv/1/watch?locale=AU',
    flatrate: [entry(283, 'Crunchyroll', 1), entry(8, 'Netflix', 5), entry(1796, 'Netflix basic with Ads', 6)],
    free: [entry(132, 'SBS On Demand', 2)],
    rent: [entry(2, 'Apple TV', 1)],
    buy: [entry(2, 'Apple TV', 1), entry(3, 'Google Play Movies', 2)],
  }, 'AU', [8, 132]);
  assert.equal(result.link, 'https://www.themoviedb.org/tv/1/watch?locale=AU');
  assert.deepEqual(plain(result.groups.map(g => g.key)), ['subscription', 'free', 'rentbuy']);
  const subscription = result.groups[0].services;
  assert.deepEqual(plain(subscription.map(s => [s.name, s.yours])), [['Netflix', true], ['Crunchyroll', false]]);
  assert.equal(result.groups[1].services[0].yours, true);
  assert.deepEqual(plain(result.groups[2].services.map(s => [s.name, s.offers])), [['Apple TV', ['buy', 'rent']], ['Google Play Movies', ['buy']]]);
});

test('Availability: a region with no entry gives no groups and no link', () => {
  assert.deepEqual(plain(availability.groupAvailability(undefined, 'AU', [8])), { region: 'AU', link: null, groups: [] });
});

function titleDetails(get) {
  return load('src/lib/title-details.ts', {
    react: { cache: fn => fn },
    '@/lib/availability': availability,
    '@/lib/tmdb': {
      tmdb: { get },
      inferCountry: item => item.origin_country?.[0] === 'KR' ? 'KR' : 'OTHER',
      creditsFromTmdb: cast => (cast ?? []).map(c => ({ personId: c.id, name: c.name, profilePath: null, character: null, order: c.order, episodeCount: null })),
    },
  });
}

test('Title details: 404 means no such show (null); other failures throw', async () => {
  const notFound = Object.assign(new Error('404'), { response: { status: 404 } });
  assert.equal(await titleDetails(async () => { throw notFound; }).getTitleDetails(5), null);
  await assert.rejects(titleDetails(async () => { throw new Error('timeout'); }).getTitleDetails(5), /timeout/);
});

test('Title details: announced seasons with 0 episodes are unknown, specials are left out', async () => {
  const details = await titleDetails(async () => ({ data: {
    id: 5, name: 'Show', original_name: 'Show', poster_path: null, backdrop_path: null, first_air_date: '2024-05-01', origin_country: ['KR'],
    seasons: [{ season_number: 2, episode_count: 0 }, { season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 16, air_date: '2024-05-01' }],
    aggregate_credits: { cast: [{ id: 9, name: 'Actor', order: 0 }] },
  } })).getTitleDetails(5);
  assert.equal(details.originalTitle, null, 'same as the title, so not repeated');
  assert.deepEqual(plain(details.seasons.map(s => [s.seasonNumber, s.episodeCount, s.airYear])), [[1, 16, 2024], [2, null, null]]);
  assert.equal(details.country, 'KR');
  assert.equal(details.cast[0].personId, 9);
});

test('Similar: recommendations first, falling back to similar titles, never the show itself', async () => {
  const calls = [];
  const similar = await titleDetails(async url => {
    calls.push(url);
    return { data: { results: url.endsWith('/recommendations') ? [] : [{ id: 5, name: 'Self', poster_path: null }, { id: 6, name: 'Other', poster_path: null }] } };
  }).getSimilarTitles(5);
  assert.deepEqual(calls, ['/tv/5/recommendations', '/tv/5/similar']);
  assert.deepEqual(plain(similar.map(s => s.tmdbId)), [6]);
});

test('Viki and iQIYI: US listings form their own last group, unless your region lists them', () => {
  const results = {
    AU: { link: 'https://www.themoviedb.org/tv/1/watch?locale=AU', flatrate: [entry(8, 'Netflix')] },
    US: { flatrate: [entry(344, 'Rakuten Viki'), entry(8, 'Netflix'), entry(581, 'iQIYI')] },
  };
  const result = availability.groupAvailabilityWithStandIns(results, 'AU', [8, 344]);
  assert.deepEqual(plain(result.groups.map(g => g.key)), ['subscription', 'standin']);
  assert.equal(result.groups[1].label, 'Probably available (US listing)');
  assert.deepEqual(plain(result.groups[1].services.map(s => [s.name, s.yours, s.region])), [['Rakuten Viki', true, 'US'], ['iQIYI', false, 'US']]);
  const native = availability.groupAvailabilityWithStandIns({ ...results, AU: { flatrate: [entry(344, 'Rakuten Viki')] } }, 'AU', [344]);
  assert.deepEqual(plain(native.groups.map(g => g.key)), ['subscription', 'standin'], 'iQIYI still from the US');
  assert.deepEqual(plain(native.groups[1].services.map(s => s.id)), [581], 'Viki comes from your own region');
  assert.equal(availability.groupAvailabilityWithStandIns(results, 'US', [344]).groups.some(g => g.key === 'standin'), false);
});
