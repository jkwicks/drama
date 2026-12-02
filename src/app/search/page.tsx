import { redirect } from "next/navigation"

// Temporary until Phase 4.7 builds Search: TMDB search through Browse.
export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const q = (await searchParams).q
  redirect(typeof q === "string" && q.trim() ? `/browse?q=${encodeURIComponent(q.trim())}` : "/browse")
}
