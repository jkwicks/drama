import type { Metadata } from "next"
import { getStreamingPreferences } from "@/lib/streaming-preferences"
import { getStreamingOptions } from "@/lib/streaming-options"
import { ServicesForm } from "@/components/settings/services-form"
import { RegionSelect } from "@/components/settings/region-select"
import { Credits } from "@/components/shell/credits"
import { RefreshLibraryDialog } from "@/components/refresh-library-dialog"
import { LibraryTools } from "@/components/library-tools"
import { RetryButton } from "@/components/retry-button"

export const metadata: Metadata = { title: "Settings · My Dramas" }

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-20 flex-col gap-4">
      <div>
        <h2 id={`${id}-title`} className="font-display text-display-sm font-semibold">{title}</h2>
        {description && <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const preferences = await getStreamingPreferences()
  const draft = (await searchParams).region
  const region = typeof draft === "string" && /^[A-Z]{2}$/.test(draft) ? draft : preferences.region
  const options = await getStreamingOptions(region).catch(error => {
    console.warn("TMDB streaming options failed:", error instanceof Error ? error.message : error)
    return null
  })
  const regionName = options?.regions.find(r => r.code === region)?.name ?? region

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-12 px-(--gutter) pt-6 pb-10">
      <h1 className="font-display text-display-lg font-bold">Settings</h1>

      <Section id="services" title="My services"
        description={`Pick the services you subscribe to. Browse, Home and your cards show what’s on them in ${regionName}.`}>
        {options
          ? <ServicesForm key={region} region={region} regionName={regionName} savedRegion={preferences.region} savedIds={preferences.providerIds} services={options.services} />
          : <p role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">Couldn&rsquo;t load the list of services from TMDB. Your saved services are unchanged. <RetryButton /></p>}
      </Section>

      <Section id="advanced" title="Advanced">
        <details className="group rounded-xl bg-surface-1 ring-1 ring-white/8">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-medium">Watch region, backups and refresh</summary>
          <div className="flex flex-col gap-6 border-t border-white/8 p-4">
            {options
              ? <RegionSelect regions={options.regions} region={region} />
              : <p className="text-sm text-muted-foreground">Watch region: {region}</p>}
            <p className="max-w-prose text-xs text-muted-foreground">After you change region, your library&rsquo;s availability updates over the next few Library visits, or straight away with Refresh library.</p>
            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">Your library</h3>
              <p className="max-w-prose text-sm text-muted-foreground">Export or import a backup, restore removed titles, or refresh every title&rsquo;s details and availability from TMDB.</p>
              <div className="flex flex-wrap gap-2"><LibraryTools /><RefreshLibraryDialog /></div>
            </div>
          </div>
        </details>
      </Section>

      <Section id="about" title="About">
        <p className="max-w-prose text-sm text-muted-foreground">My Dramas is a personal tracker for Korean and Chinese dramas, running on your home network.</p>
        <Credits detailed />
      </Section>
    </div>
  )
}
