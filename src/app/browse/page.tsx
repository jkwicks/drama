import { Suspense } from "react";
import { LoadingGrid } from "@/components/loading-grid";
import { CatalogBoard } from "@/components/catalog-board";

export default function BrowsePage() {
  return <Suspense fallback={<LoadingGrid />}><CatalogBoard /></Suspense>;
}
