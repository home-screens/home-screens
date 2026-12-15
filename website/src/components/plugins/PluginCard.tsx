import clsx from 'clsx'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { BadgeCheck, Users } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { PermissionIcon } from '@/components/plugins/PermissionIcon'
import { formatShortDate, type DirectoryCard } from '@/lib/plugin-directory'
import { NO_PERMISSIONS_LABEL, orderedPermissions } from '@/lib/plugin-permissions'

export const VERIFIED_TITLE = 'Verified by the Home Screens team'

/**
 * The label on every listed plugin the team has not verified, drawn wherever
 * a plugin is shown so a missing check mark is never the only sign.
 */
export function CommunityBadge() {
  return (
    <Badge color="violet">
      <Users className="h-3 w-3" aria-hidden="true" />
      Community
    </Badge>
  )
}

const CARD_CLASS = 'relative flex min-h-[230px] min-w-0 flex-col rounded-2xl border border-[#222] bg-[#161616] p-[22px]'

/**
 * One plugin in the directory grid. The whole card is the link; the icon is
 * rendered by the server page and handed in, so this component can live in
 * the client bundle without the Lucide lookup table.
 *
 * `linked={false}` draws the same card without the link, for a plugin that
 * has no page yet: the submit page's preview would otherwise point at a
 * `/plugins/<id>` that does not exist until the plugin is listed.
 */
export function PluginCard({
  plugin,
  icon,
  linked = true,
}: {
  plugin: DirectoryCard
  icon: ReactNode
  linked?: boolean
}) {
  const permissions = orderedPermissions(plugin.permissions)
  const version = plugin.shownVersion
  const body = (
    <>
      {(plugin.isNew || plugin.isBeta) && (
        <div className="absolute right-[18px] top-[18px] flex gap-1.5">
          {plugin.isNew && <Badge color="green">New</Badge>}
          {plugin.isBeta && <Badge color="orange">Beta</Badge>}
        </div>
      )}
      <div className="flex items-start gap-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#2a2a2a] bg-[#0f0f0f] text-cyan-400/75 [&>svg]:h-[22px] [&>svg]:w-[22px]">
          {icon}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-[7px] text-[17px] font-semibold leading-[22px] text-white">
            <span className="truncate">{plugin.name}</span>
            {plugin.verified && (
              <BadgeCheck
                className="h-[17px] w-[17px] shrink-0 text-cyan-400"
                aria-label={VERIFIED_TITLE}
              >
                <title>{VERIFIED_TITLE}</title>
              </BadgeCheck>
            )}
          </div>
          <div className="mt-[3px] text-[13px] text-neutral-500">
            by <span className="font-medium text-neutral-400">{plugin.author}</span>
            {version && (
              <>
                <span className="mx-0.5 text-[#333]"> · </span>
                <span className="font-mono text-neutral-400">v{version.version}</span>
              </>
            )}
            {plugin.updatedAt && (
              <>
                <span className="mx-0.5 text-[#333]"> · </span>
                <span title="Last release">{formatShortDate(plugin.updatedAt)}</span>
              </>
            )}
          </div>
        </div>
      </div>
      <p className="mt-3.5 line-clamp-3 text-sm leading-[22px] text-neutral-400">{plugin.description}</p>
      <div className="mt-auto flex items-center justify-between gap-2.5 whitespace-nowrap pt-[18px] text-xs text-neutral-500">
        <div className="flex min-w-0 gap-1.5">
          {!plugin.verified && <CommunityBadge />}
          <Badge color="zinc">{plugin.category}</Badge>
        </div>
        {permissions.length ? (
          <div className="flex gap-1">
            {permissions.map((permission) => (
              <PermissionIcon key={permission} permission={permission} />
            ))}
          </div>
        ) : (
          <span className="text-neutral-600">{NO_PERMISSIONS_LABEL}</span>
        )}
      </div>
    </>
  )
  if (!linked) return <div className={CARD_CLASS}>{body}</div>
  return (
    <Link
      href={`/plugins/${plugin.id}`}
      className={clsx(
        CARD_CLASS,
        'transition-colors hover:border-cyan-500/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50',
      )}
    >
      {body}
    </Link>
  )
}
