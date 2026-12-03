// Phase 4.8: actor pages (person cache on real databases) and Wikidata link-outs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestDatabase, importSource } from './support/real-db.mjs';

const person = await importSource('src/lib/person.ts');
const wikidata = await importSource('src/lib/wikidata.ts');
const DAY = 24 * 60 * 60 * 1000;

const tmdbPerson = (overrides = {}) => ({
  id: 7, name: 'Park Seo-jun', also_known_as: ['박서준', 'Park Seo-jun', ' '], birthday: '1988-12-16', biography: ' Actor. ',
  profile_path: '/p.jpg',
  tv_credits: { cast: [
    { id: 1, name: 'Itaewon Class', first_air_date: '2020-01-31', character: 'Park Sae-ro-yi', episode_count: 16, genre_ids: [18], origin_country: ['KR'] },
    { id: 2, name: 'Running Man', first_air_date: '2010-07-11', character: 'Himself', episode_count: 3, genre_ids: [10764], origin_country: ['KR'] },
    { id: 3, name: 'Cameo Show', first_air_date: '2023-01-01', character: 'Guest', episode_count: 1, genre_ids: [18] },
    { id: 1, name: 'Itaewon Class', first_air_date: '2020-01-31', character: 'Narrator', episode_count: 1, genre_ids: [18] },
    { id: 4, name: 'Undated', first_air_date: '', character: null, episode_count: null, genre_ids: [18] },
  ] },
  ...overrides,
});

test('Person data: roles in one show merge, aliases are cleaned, and talk/reality/short roles are minor', () => {
  const data = person.personFromTmdb(tmdbPerson());
  assert.deepEqual(data.alsoKnownAs, ['박서준']);
  assert.equal(data.biography, 'Actor.');
  const itaewon = data.credits.find(c => c.tmdbId === 1);
  assert.equal(itaewon.character, 'Park Sae-ro-yi / Narrator');
  assert.equal(itaewon.episodeCount, 17);
  assert.deepEqual(data.credits.filter(person.isMinorCredit).map(c => c.tmdbId), [2, 3]);
  assert.deepEqual(person.otherTv(data.credits, new Set([1])).map(c => c.tmdbId), [3, 2, 4], 'newest first, undated last, library titles left out');
});

test('Person cache: fetched once, reused for 7 days, stale (but shown) until 6 months, then fetched again', async () => {
  const { prisma } = await createTestDatabase();
  await prisma.person.create({ data: { id: 7, name: 'Old name', fetchedAt: new Date(0) } });
  let calls = 0;
  const fetchPerson = async () => { calls++; return tmdbPerson(); };
  const start = new Date('2026-12-03T00:00:00Z');
  const first = await person.getPerson(prisma, 7, fetchPerson, start);
  assert.equal(first.stale, false);
  assert.equal(calls, 1);
  assert.equal((await prisma.person.findUnique({ where: { id: 7 } })).name, 'Park Seo-jun', 'the Person row follows TMDB');
  assert.equal((await person.getPerson(prisma, 7, fetchPerson, new Date(start.getTime() + 6 * DAY))).stale, false);
  const stale = await person.getPerson(prisma, 7, fetchPerson, new Date(start.getTime() + 30 * DAY));
  assert.equal(stale.stale, true);
  assert.equal(calls, 1, 'stale data is shown without waiting for TMDB');
  const expired = await person.getPerson(prisma, 7, fetchPerson, new Date(start.getTime() + 200 * DAY));
  assert.equal(expired.stale, false);
  assert.equal(calls, 2, 'over 6 months is never served');
});

test('Person cache: TMDB 404 means no such person; other failures throw; old rows are purged', async () => {
  const { prisma } = await createTestDatabase();
  const notFound = Object.assign(new Error('404'), { response: { status: 404 } });
  assert.equal(await person.getPerson(prisma, 9, async () => { throw notFound; }), null);
  await assert.rejects(person.getPerson(prisma, 9, async () => { throw new Error('timeout'); }), /timeout/);
  const now = new Date('2026-12-03T00:00:00Z');
  await prisma.personCache.createMany({ data: [
    { personId: 1, data: '{}', fetchedAt: new Date(now.getTime() - 200 * DAY) },
    { personId: 2, data: '{}', fetchedAt: new Date(now.getTime() - 10 * DAY) },
  ] });
  assert.equal(await person.purgeOldPeople(prisma, now), 1);
  assert.deepEqual((await prisma.personCache.findMany()).map(r => r.personId), [2]);
});

test('Person rows no title credits any more are deleted; removed titles keep theirs (Phase 6.8)', async () => {
  const { prisma } = await createTestDatabase();
  const fetchedAt = new Date('2026-12-01T00:00:00Z');
  await prisma.person.createMany({ data: [1, 2, 3].map(id => ({ id, name: `Person ${id}`, fetchedAt })) });
  await prisma.drama.create({ data: { id: 'active', title: 'Active', country: 'KR', credits: { create: [{ personId: 1, order: 0 }] } } });
  await prisma.drama.create({ data: { id: 'removed', title: 'Removed', country: 'KR', removedAt: fetchedAt, credits: { create: [{ personId: 2, order: 0 }] } } });
  assert.equal(await person.purgeUnusedPeople(prisma), 1);
  assert.deepEqual((await prisma.person.findMany({ orderBy: { id: 'asc' } })).map(p => p.id), [1, 2]);
  assert.equal(await person.purgeUnusedPeople(prisma), 0);
});

test('Wikidata: one SPARQL request to query.wikidata.org with a descriptive User-Agent; IDs validated', async () => {
  const requests = [];
  const links = await wikidata.fetchLinks('person', 1347525, async (url, options) => {
    requests.push({ url: String(url), options });
    return { ok: true, json: async () => ({ results: { bindings: [{ mdl: { value: '2195' }, aw: { value: '78325' } }] } }) };
  });
  assert.deepEqual(links, { mdlId: '2195', asianWikiId: '78325' });
  assert.equal(requests.length, 1);
  const url = new URL(requests[0].url);
  assert.equal(url.hostname, 'query.wikidata.org');
  assert.match(url.searchParams.get('query'), /wdt:P4985 "1347525"/);
  assert.match(url.searchParams.get('query'), /P3862/);
  assert.match(requests[0].options.headers['User-Agent'], /^MyDramas\//);
  assert.match(wikidata.linksQuery('tv', 96162), /wdt:P4983 "96162".*P3868/);
  assert.deepEqual(wikidata.parseLinks({ results: { bindings: [{ mdl: { value: '../evil' }, aw: { value: 'x' } }] } }), { mdlId: null, asianWikiId: null });
  await assert.rejects(wikidata.fetchLinks('tv', 1, async () => ({ ok: false, status: 429 })), /429/);
  assert.throws(() => wikidata.linksQuery('tv', -1));
});

test('Wikidata: link formats and the 6-month re-check', () => {
  assert.equal(wikidata.mdlUrl('person', '2195'), 'https://mydramalist.com/people/2195');
  assert.equal(wikidata.mdlUrl('tv', '33898-itaewon-class'), 'https://mydramalist.com/33898-itaewon-class');
  assert.equal(wikidata.asianWikiUrl('78325'), 'https://asianwiki.com/index.php?curid=78325');
  const now = new Date('2026-12-03T00:00:00Z');
  assert.equal(wikidata.linksAreFresh(new Date(now.getTime() - 100 * DAY), now), true);
  assert.equal(wikidata.linksAreFresh(new Date(now.getTime() - 200 * DAY), now), false);
  assert.equal(wikidata.linksAreFresh(null, now), false);
});
