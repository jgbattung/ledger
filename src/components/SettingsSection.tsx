import type { ReactNode } from 'react'

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 first:mt-6">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      <div className="mt-2 divide-y divide-border border-y border-border">{children}</div>
    </section>
  )
}
