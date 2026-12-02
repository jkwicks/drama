import { Suspense } from "react";
import { LoadingGrid } from "@/components/loading-grid";
import { UpcomingBoard } from "@/components/upcoming-board";

export default function UpcomingPage() {
  return <Suspense fallback={<LoadingGrid />}><UpcomingBoard /></Suspense>;
}
