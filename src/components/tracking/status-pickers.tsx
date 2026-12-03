"use client"

import * as React from "react"
import type { FinishChoice } from "@/lib/progress"
import type { SeasonChoice } from "@/app/actions/seasons"
import { cn } from "@/lib/utils"

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const selectClass = "min-h-11 flex-1 rounded-lg bg-surface-3 px-2 text-sm ring-1 ring-white/12"
const primary = "flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground hover:bg-primary/85 disabled:opacity-50"
const secondary = "flex min-h-11 w-full items-center justify-center rounded-lg px-3 text-sm font-medium ring-1 ring-white/12 hover:bg-muted"

/** "Which season?" for Watching on a multi-season show (Phase 5.5). */
export function SeasonPicker({ choice, onPick }: { choice: SeasonChoice; onPick: (seasonNumber: number) => void }) {
  const [selected, setSelected] = React.useState(choice.defaultSeason)
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold">Which season are you watching?</p>
      <div role="radiogroup" aria-label="Season" className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {choice.seasons.map(season => (
          <button key={season.n} type="button" role="radio" aria-checked={selected === season.n} onClick={() => setSelected(season.n)}
            className={cn("flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 text-left text-sm ring-1",
              selected === season.n ? "bg-primary/15 ring-primary" : "ring-white/10 hover:bg-muted")}>
            {season.name}
            {season.n === choice.defaultSeason && <span className="text-xs text-muted-foreground">Up next</span>}
          </button>
        ))}
      </div>
      <button type="button" className={primary} onClick={() => onPick(selected)}>Start {choice.seasons.find(s => s.n === selected)?.name ?? `Season ${selected}`}</button>
    </div>
  )
}

/** "When did you finish?" for Watched (Phase 5.5): just now, a month and year (approximate), or not remembered. */
export function FinishedPicker({ onPick }: { onPick: (choice: FinishChoice) => void }) {
  const now = new Date()
  const [month, setMonth] = React.useState("")
  const [year, setYear] = React.useState("")
  const years = Array.from({ length: now.getFullYear() - 1999 }, (_, i) => now.getFullYear() - i)
  const future = month && year && Number(year) === now.getFullYear() && Number(month) > now.getMonth() + 1
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold">When did you finish it?</p>
      <button type="button" className={primary} onClick={() => onPick({ kind: "today" })}>Just finished</button>
      <div className="flex flex-col gap-1.5 pt-1">
        <span className="text-xs text-muted-foreground">Or roughly when</span>
        <div className="flex gap-1.5">
          <select aria-label="Month" value={month} onChange={event => setMonth(event.target.value)} className={selectClass}>
            <option value="">Month</option>
            {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
          </select>
          <select aria-label="Year" value={year} onChange={event => setYear(event.target.value)} className={selectClass}>
            <option value="">Year</option>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <button type="button" className={secondary} disabled={!month || !year || Boolean(future)}
          onClick={() => onPick({ kind: "month", month: Number(month), year: Number(year) })}>
          {future ? "That month hasn’t happened yet" : "Save"}
        </button>
      </div>
      <button type="button" className={cn(secondary, "ring-0 text-muted-foreground")} onClick={() => onPick({ kind: "unknown" })}>I don’t remember</button>
    </div>
  )
}
