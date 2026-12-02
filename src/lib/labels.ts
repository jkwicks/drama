import { Country, WatchStatus } from "@/generated/prisma/enums";

export const STATUS_LABELS: Record<WatchStatus, string> = {
  [WatchStatus.COMPLETED]: "Completed",
  [WatchStatus.WATCHING]: "Watching",
  [WatchStatus.PLAN_TO_WATCH]: "Plan to Watch",
  [WatchStatus.DROPPED]: "Dropped",
};

export const COUNTRY_LABELS: Record<Country, string> = {
  [Country.KR]: "Korean",
  [Country.CN]: "Chinese",
  [Country.OTHER]: "Other",
};
