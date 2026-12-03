import type { Drama } from "@/generated/prisma/client";
import type { EpisodeTracker, ViewingStatus } from "@/lib/progress-rules";
import type { ServiceBadge } from "@/lib/my-services";

/** A viewing as the Library page sends it to the browser (no episodes). */
export interface LibraryViewing {
  id: string;
  seasonNumber: number;
  status: ViewingStatus;
  createdAt: Date;
  finishedAt: Date | null;
  episodeCount: number | null;
}

/** A Library title: the drama, its viewings, its "+1 Ep" tracker when Watching (Phase 5.1), and its services and cast IDs (Phase 4.6). */
export type LibraryDrama = Drama & {
  viewings: LibraryViewing[];
  tracker: EpisodeTracker | null;
  /** Every service its stored availability lists (keys), for the Library's service filter. */
  serviceKeys: string[];
  /** Your services that carry it, for the card. */
  services: ServiceBadge[];
  /** TMDB person IDs in its stored cast, for "Shows with [actor]". */
  personIds: number[];
};
