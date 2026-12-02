"use client"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]

export function MonthYearSelect({
  month,
  year,
  onChange,
  minYear = 2000,
  maxYear = new Date().getFullYear(),
}: {
  month: number | null
  year: number | null
  onChange: (month: number | null, year: number | null) => void
  minYear?: number
  maxYear?: number
}) {
  const years = Array.from(
    { length: maxYear - minYear + 1 },
    (_, i) => maxYear - i
  )

  return (
    <div className="flex gap-1.5">
      <Select
        value={month !== null ? String(month) : undefined}
        onValueChange={(v) => onChange(v ? Number(v) : null, year)}
      >
        <SelectTrigger size="sm" className="w-28">
          <SelectValue placeholder="Month" />
        </SelectTrigger>
        <SelectContent>
          {MONTHS.map((name, i) => (
            <SelectItem key={name} value={String(i + 1)}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={year !== null ? String(year) : undefined}
        onValueChange={(v) => onChange(month, v ? Number(v) : null)}
      >
        <SelectTrigger size="sm" className="w-20">
          <SelectValue placeholder="Year" />
        </SelectTrigger>
        <SelectContent>
          {years.map((y) => (
            <SelectItem key={y} value={String(y)}>
              {y}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
