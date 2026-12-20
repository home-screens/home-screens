import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRight, Package } from 'lucide-react'

import { Container } from '@/components/Container'
import { JsonLd } from '@/components/JsonLd'
import { GetListed } from '@/components/plugins/GetListed'
import { PluginDirectory } from '@/components/plugins/PluginDirectory'
import { PluginIcon } from '@/components/plugins/PluginIcon'
import { Badge } from '@/components/ui/badge'
import { toDirectoryCard } from '@/lib/plugin-directory'
import { PLUGIN_CATEGORIES } from '@/lib/plugin-registry-types'
import { getDirectoryPlugins } from '@/lib/plugins'
import { MODULE_COUNT } from '@/lib/stats'

const DESCRIPTION =
  `Optional extras for Home Screens, on top of the ${MODULE_COUNT} modules that come built in: Home Assistant, Garmin, Strava and more. Each one installs in two clicks from the editor and runs on your Pi, not in the cloud.`

export const metadata: Metadata = {
  title: 'Plugins',
  description: DESCRIPTION,
  alternates: { canonical: 'https://homescreens.dev/plugins' },
  openGraph: {
    title: 'Plugins for your Home Screens display',
    description: DESCRIPTION,
    url: 'https://homescreens.dev/plugins',
  },
  twitter: {
    title: 'Plugins for your Home Screens display',
    description: DESCRIPTION,
  },
}

export default async function PluginsPage() {
  const plugins = await getDirectoryPlugins()
  const icons: Record<string, ReactNode> = {}
  for (const plugin of plugins) {
    icons[plugin.id] = <PluginIcon name={plugin.icon} />
  }

  return (
    <Container>
      <div className="pb-20">
        <div className="pt-16 text-center sm:pt-24">
          <Badge color="cyan">
            <Package className="h-3 w-3" aria-hidden="true" />
            Plugin directory
          </Badge>
          <h1 className="mt-6 text-4xl font-semibold tracking-tight text-white sm:text-5xl">
            Plugins for your display
          </h1>
          <p className="mx-auto mt-4 max-w-[620px] text-base text-neutral-400 sm:text-lg">
            Home Assistant, Garmin, Strava and more. Every plugin here installs in two clicks from
            the editor and runs on your Pi, not in the cloud.
          </p>
          <div className="mx-auto mt-8 grid max-w-[640px] grid-cols-1 gap-3 text-left sm:grid-cols-2">
            <Link
              href="/#modules"
              className="group rounded-2xl border border-[#222] bg-[#161616] p-5 transition-colors hover:border-[#444]"
            >
              <div className="text-xs font-semibold uppercase tracking-[0.08em] text-neutral-500">
                Built in
              </div>
              <div className="mt-2 text-xl font-semibold text-white">{MODULE_COUNT} modules</div>
              <p className="mt-1.5 text-sm leading-[22px] text-neutral-400">
                Clock, calendar, weather, chores and more. Already on your display.
              </p>
              <span className="mt-3 inline-flex items-center gap-1 text-sm text-cyan-300 group-hover:text-cyan-200">
                See what is built in
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </Link>
            <div className="rounded-2xl border border-cyan-400/40 bg-cyan-400/[0.06] p-5">
              <div className="text-xs font-semibold uppercase tracking-[0.08em] text-cyan-300">
                Plugins &middot; this page
              </div>
              <div className="mt-2 text-xl font-semibold text-white">Optional extras</div>
              <p className="mt-1.5 text-sm leading-[22px] text-neutral-400">
                Made by the team and the community. Add only the ones you want.
              </p>
            </div>
          </div>
        </div>

        <PluginDirectory
          plugins={plugins.map(toDirectoryCard)}
          icons={icons}
          categories={PLUGIN_CATEGORIES}
        />

        <GetListed />
      </div>
      <JsonLd
        schema={{
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: 'Home Screens plugins',
          description: DESCRIPTION,
          url: 'https://homescreens.dev/plugins',
          mainEntity: {
            '@type': 'ItemList',
            itemListElement: plugins.map((plugin, i) => ({
              '@type': 'ListItem',
              position: i + 1,
              url: `https://homescreens.dev/plugins/${plugin.id}`,
              name: plugin.name,
            })),
          },
        }}
      />
    </Container>
  )
}
