// A local stand-in for TMDB's API v3 (Phase 6.6), serving e2e/fixtures.mjs.
// It answers only the endpoints the app uses (see docs/data-sources-and-terms.md
// §2.1). Anything else gets a 404 and is logged, so a new endpoint shows up.
import http from 'node:http';
import { SERVICES, SHOWS, byId } from './fixtures.mjs';

const listItem = (s) => ({
  id: s.id, name: s.name, original_name: s.original_name, overview: s.overview, poster_path: null, backdrop_path: null,
  first_air_date: s.first_air_date, vote_average: s.vote_average, vote_count: s.vote_count, popularity: s.popularity,
  origin_country: s.origin_country, original_language: s.original_language, genre_ids: s.genre_ids,
});

const offers = (s) => ({ id: s.id, results: s.providers.length ? { AU: { link: 'https://www.themoviedb.org/', flatrate: s.providers } } : {} });

const aggregateCast = (s) => ({ cast: s.cast.map(c => ({ id: c.id, name: c.name, profile_path: null, order: c.order, total_episode_count: 8, roles: [{ character: 'Lead', episode_count: 8 }] })) });

function details(s, append) {
  const body = {
    id: s.id, name: s.name, original_name: s.original_name, overview: s.overview, poster_path: null, backdrop_path: null,
    first_air_date: s.first_air_date, origin_country: s.origin_country, original_language: s.original_language,
    genres: s.genres, vote_average: s.vote_average, vote_count: s.vote_count, status: s.status,
    number_of_seasons: s.number_of_seasons, number_of_episodes: s.number_of_episodes, seasons: s.seasons,
    last_episode_to_air: s.last_episode_to_air, next_episode_to_air: s.next_episode_to_air,
  };
  if (append.includes('aggregate_credits')) body.aggregate_credits = aggregateCast(s);
  if (append.includes('alternative_titles')) body.alternative_titles = { results: [] };
  if (append.includes('watch/providers')) body['watch/providers'] = offers(s);
  return body;
}

const page = (results, number = 1) => ({ page: number, results, total_pages: 1, total_results: results.length });

function discover(params) {
  let results = SHOWS;
  const origins = params.get('with_origin_country');
  if (origins) results = results.filter(s => origins.split('|').some(o => s.origin_country.includes(o)));
  const providers = params.get('with_watch_providers');
  if (providers) {
    const ids = providers.split('|').map(Number);
    results = results.filter(s => s.providers.some(p => ids.includes(p.provider_id)));
  }
  return page(results.map(listItem));
}

/** TMDB's 404 for an ID it doesn't have. */
class NotFound { body = { status_code: 34, status_message: 'The resource you requested could not be found.' }; }

/** The response for one request, a NotFound, or null for an unknown endpoint. */
export function respond(pathname, params) {
  const path = pathname.replace(/^\/3/, '');
  if (path === '/search/tv') {
    const query = (params.get('query') ?? '').toLowerCase();
    return page(SHOWS.filter(s => s.name.toLowerCase().includes(query)).map(listItem));
  }
  if (path === '/discover/tv') return discover(params);
  if (path === '/genre/tv/list') return { genres: [{ id: 18, name: 'Drama' }, { id: 35, name: 'Comedy' }] };
  if (path === '/watch/providers/regions') return { results: [{ iso_3166_1: 'AU', english_name: 'Australia' }, { iso_3166_1: 'US', english_name: 'United States of America' }] };
  if (path === '/watch/providers/tv') return { results: params.get('watch_region') === 'US' ? [] : SERVICES };
  const tv = /^\/tv\/(\d+)(\/[a-z_/]+)?$/.exec(path);
  if (tv) {
    const s = byId.get(Number(tv[1]));
    if (!s) return new NotFound();
    switch (tv[2]) {
      case undefined: return details(s, (params.get('append_to_response') ?? '').split(','));
      case '/watch/providers': return offers(s);
      case '/credits': return { cast: s.cast };
      case '/aggregate_credits': return aggregateCast(s);
      case '/recommendations': return page(SHOWS.filter(o => o.id !== s.id).slice(0, 3).map(listItem));
      case '/similar': return page([]);
      case '/alternative_titles': return { results: [] };
    }
  }
  const person = /^\/person\/(\d+)$/.exec(path);
  if (person) {
    const id = Number(person[1]);
    const credits = SHOWS.filter(s => s.cast.some(c => c.id === id));
    const name = credits[0]?.cast.find(c => c.id === id)?.name ?? `Person ${id}`;
    return { id, name, also_known_as: [], biography: '', profile_path: null, known_for_department: 'Acting',
      tv_credits: { cast: credits.map(s => ({ ...listItem(s), character: 'Lead', episode_count: 8 })) }, external_ids: {} };
  }
  return null;
}

/** Starts the server; resolves to it once listening. */
export function startFakeTmdb(port = 4010) {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const answer = respond(url.pathname, url.searchParams);
    const status = answer && !(answer instanceof NotFound) ? 200 : 404;
    const body = answer instanceof NotFound ? answer.body : answer ?? { status_code: 34, status_message: 'Not in the fake TMDB' };
    if (!answer) console.warn(`[fake-tmdb] no fixture for ${url.pathname}${url.search}`);
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
