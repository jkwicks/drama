import { NextResponse } from "next/server";
import { getRecommendations } from "@/lib/recommender";

export async function GET() {
  try {
    const recommendations = await getRecommendations();
    return NextResponse.json({ recommendations });
  } catch {
    return NextResponse.json({ error: "Couldn’t load TMDB data. Please retry." }, { status: 502 });
  }
}
