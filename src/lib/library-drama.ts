import type { Drama } from "@/generated/prisma/client";
import type { WatchingProgress, ViewingStatus } from "@/lib/progress-rules";

/** A viewing as the Library page sends it to the browser (no episodes). */
export interface LibraryViewing {
  id: string;
  seasonNumber: number;
  status: ViewingStatus;
  createdAt: Date;
  finishedAt: Date | null;
  episodeCount: number | null;
}

/** A Library title: the drama, its viewings, and progress when Watching (Phase 3). */
export type LibraryDrama = Drama & {
  viewings: LibraryViewing[];
  progress: WatchingProgress | null;
};
