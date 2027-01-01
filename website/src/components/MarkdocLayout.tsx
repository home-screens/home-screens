import { type Node } from '@markdoc/markdoc'

import { DocsLayout } from '@/components/docs/DocsLayout'
import { LegalPageLayout } from '@/components/LegalPageLayout'

export function MarkdocLayout({
  children,
  frontmatter,
  nodes,
}: {
  children: React.ReactNode
  frontmatter: Record<string, string | undefined>
  nodes: Array<Node>
}) {
  if (frontmatter?.layout === 'legal') {
    return (
      <LegalPageLayout frontmatter={frontmatter} nodes={nodes}>
        {children}
      </LegalPageLayout>
    )
  }

  return (
    <DocsLayout frontmatter={frontmatter} nodes={nodes}>
      {children}
    </DocsLayout>
  )
}
