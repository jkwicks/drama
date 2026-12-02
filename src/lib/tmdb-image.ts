export const TMDB_IMAGE_BASE_URL = "https://image.tmdb.org/t/p";

/**
 * TMDB image sizes used by the interface (Phase 4.1): posters w342,
 * backdrops w780 (w1280 for the full-width title-page hero), provider logos
 * w92, cast photos w185.
 */
export const IMAGE_SIZES = {
  poster: "w342",
  backdrop: "w780",
  hero: "w1280",
  logo: "w92",
  profile: "w185",
} as const;

export function tmdbImage(path: string | null | undefined, size: keyof typeof IMAGE_SIZES): string | null {
  return path ? `${TMDB_IMAGE_BASE_URL}/${IMAGE_SIZES[size]}${path}` : null;
}
