export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading title" className="flex flex-col">
      <div className="skeleton h-[min(62vw,34rem)] md:h-[30rem]" />
      <div className="mx-auto -mt-24 flex w-full max-w-7xl flex-col gap-3 px-(--gutter)">
        <div className="skeleton h-12 w-2/3 rounded" />
        <div className="skeleton h-5 w-1/3 rounded" />
        <div className="skeleton h-13 w-full max-w-md rounded-xl" />
      </div>
    </div>
  )
}
