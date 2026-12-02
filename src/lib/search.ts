import { tmdb, inferCountry } from "@/lib/tmdb";
import type { TmdbListItem } from "@/lib/title-details";

export interface SearchResultRow {
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  posterPath: string | null;
  releaseYear: number | null;
  country: "KR" | "CN" | "OTHER";
  originCountry: string | null;
  overview: string | null;
}

/** One page of TMDB TV search results (Phase 4.7). Throws on failure, so the page can offer Retry. */
export async function searchTmdb(query: string, page: number): Promise<{ results: SearchResultRow[]; totalPages: number }> {
  const { data } = await tmdb.get<{ results?: TmdbListItem[]; total_pages?: number }>("/search/tv", { params: { query, page } });
  return {
    totalPages: Math.min(data.total_pages ?? 1, 500),
    results: (data.results ?? []).map(item => ({
      tmdbId: item.id,
      title: item.name,
      originalTitle: item.original_name && item.original_name !== item.name ? item.original_name : null,
      posterPath: item.poster_path,
      releaseYear: item.first_air_date ? Number(item.first_air_date.slice(0, 4)) : null,
      country: inferCountry(item),
      originCountry: item.origin_country?.[0] ?? null,
      overview: item.overview || null,
    })),
  };
}

/** The first sentence (or line) of a synopsis, for result rows. */
export function firstLine(text: string | null): string | null {
  if (!text) return null;
  const line = text.split(/\n/)[0].trim();
  const sentence = line.match(/^.+?[.!?。！？](?=\s|$)/)?.[0] ?? line;
  return sentence.length > 160 ? `${sentence.slice(0, 157).trimEnd()}…` : sentence;
}
