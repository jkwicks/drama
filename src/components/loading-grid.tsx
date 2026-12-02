export function LoadingGrid() {
  return <div role="status" aria-label="Loading dramas" className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">{Array.from({length: 6}, (_, i) => <div key={i} aria-hidden="true" className="animate-pulse rounded-xl bg-muted"><div className="aspect-[2/3] rounded-t-xl bg-white/5" /><div className="m-3 h-5 rounded bg-white/10" /><div className="m-3 h-11 rounded bg-white/5" /></div>)}</div>
}
