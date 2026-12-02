import { NextRequest, NextResponse } from "next/server";
import {
  getCatalogPage,
  type AvailabilityFilter,
  type CountryFilter,
  type FormatFilter,
  type SortFilter,
} from "@/lib/catalog";

const AVAILABILITY_VALUES = new Set<AvailabilityFilter>(["all", "mine", "missing"]);
const COUNTRY_VALUES = new Set<CountryFilter>(["ALL", "KR", "CN"]);
const SORT_VALUES = new Set<SortFilter>(["popularity", "rating", "year"]);
const FORMAT_VALUES = new Set<FormatFilter>(["dramas", "all"]);

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;

    const query = params.get("q") ?? "";
    const page = Number(params.get("page")) || 1;

    const availabilityParam = params.get("availability") as AvailabilityFilter | null;
    const availability = AVAILABILITY_VALUES.has(availabilityParam as AvailabilityFilter)
      ? (availabilityParam as AvailabilityFilter)
      : "all";

    const countryParam = params.get("country") as CountryFilter | null;
    const country = COUNTRY_VALUES.has(countryParam as CountryFilter)
      ? (countryParam as CountryFilter)
      : "ALL";

    const sortParam = params.get("sort") as SortFilter | null;
    const sort = SORT_VALUES.has(sortParam as SortFilter) ? (sortParam as SortFilter) : "popularity";

    const formatParam = params.get("format") as FormatFilter | null;
    const format = FORMAT_VALUES.has(formatParam as FormatFilter)
      ? (formatParam as FormatFilter)
      : "dramas";

    const catalogPage = await getCatalogPage({ query, page, availability, country, sort, format });
    return NextResponse.json(catalogPage);
  } catch {
    return NextResponse.json({ error: "Couldn’t load TMDB data. Please retry." }, { status: 502 });
  }
}
