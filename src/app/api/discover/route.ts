import { NextRequest, NextResponse } from "next/server";
import { getUpcomingPage } from "@/lib/discover";

export async function GET(request: NextRequest) {
  try {
    const includeTracked = request.nextUrl.searchParams.get("includeTracked") === "true";
    const result = await getUpcomingPage({ includeTracked, page: Number(request.nextUrl.searchParams.get("page")) || 1, undated: request.nextUrl.searchParams.get("undated") === "true" });
    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ error: "Couldn’t load TMDB data. Please retry." }, { status: 502 });
  }
}
