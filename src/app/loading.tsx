import { RailSkeleton } from "@/components/media/rail"

export default function Loading() {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-10 px-(--gutter) pt-6">
      <div className="skeleton h-9 w-48 rounded" />
      <RailSkeleton />
      <RailSkeleton />
    </div>
  )
}
