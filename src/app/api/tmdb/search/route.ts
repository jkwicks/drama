import { NextRequest, NextResponse } from "next/server";
import { searchTvShows } from "@/lib/tmdb";

export async function GET(request: NextRequest) {
  try {
    const query = request.nextUrl.searchParams.get("q") ?? "";
    const results = await searchTvShows(query);
    return NextResponse.json({ results });
  } catch {
    return NextResponse.json({ error: "Couldn’t load TMDB data. Please retry." }, { status: 502 });
  }
}
