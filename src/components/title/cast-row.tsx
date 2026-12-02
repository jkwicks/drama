import Image from "next/image"
import Link from "next/link"
import { UserRoundIcon } from "lucide-react"
import type { CreditEntry } from "@/lib/tmdb"
import { tmdbImage } from "@/lib/tmdb-image"
import { Rail } from "@/components/media/rail"

function CastCard({ person }: { person: CreditEntry }) {
  const photo = tmdbImage(person.profilePath, "profile")
  return (
    <Link href={`/person/${person.personId}`} className="group/cast flex flex-col gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring">
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-surface-1 ring-1 ring-white/8">
        {photo
          ? <Image src={photo} alt="" fill sizes="160px" className="object-cover" />
          : <span className="flex size-full items-center justify-center text-muted-foreground"><UserRoundIcon className="size-8" aria-hidden="true" /></span>}
      </div>
      <div className="flex flex-col">
        <span className="line-clamp-2 text-sm leading-tight font-semibold group-hover/cast:underline">{person.name}</span>
        {person.character && <span className="line-clamp-2 text-xs text-muted-foreground">{person.character}</span>}
      </div>
    </Link>
  )
}

/** The cast in TMDB billing order, with no main/supporting split (Phase 4.3). Each links to the actor's page (Phase 4.8). */
export function CastRow({ cast }: { cast: CreditEntry[] }) {
  if (!cast.length) return <p className="text-sm text-muted-foreground">TMDB has no cast listed for this show.</p>
  return <Rail title="Cast">{cast.map(person => <CastCard key={person.personId} person={person} />)}</Rail>
}
