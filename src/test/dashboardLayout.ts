import { screen, within } from '@testing-library/react'
import { settings } from '@/db/repos'
import type { Settings } from '@/db/types'

/** Stores a customized Dashboard layout as is, unknown entries included, as a restored backup can. */
export async function storeLayout(dashboardWidgets: unknown[]) {
  await settings.getOrInit()
  const patch: object = { dashboardWidgets, dashboardCustomizedAt: 1 }
  await settings.update(patch as Partial<Settings>)
}

/** Titles of the widgets on the Dashboard, top to bottom. */
export const widgetTitles = () =>
  screen
    .queryAllByRole('region')
    .flatMap((region) => within(region).queryAllByRole('heading', { level: 2 }))
    .map((heading) => heading.textContent)
