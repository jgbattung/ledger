import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { resetDb } from '@/db/test-utils'
import { programs } from '@/db/repos'
import { programTreeToDraft } from '@/programs/model'
import { ProgramCompletePage } from '@/routes/ProgramCompletePage'
import { seedProgram } from '@/routes/editorTestUtils'
import { SettingsProvider } from '@/settings/SettingsProvider'

/** An active one-day program with a target of 1, ticked once so it is complete. */
async function seedCompleteProgram() {
  const id = await seedProgram('PPL', [{ name: 'Push', ids: ['barbell-bench-press'] }], {
    activate: true,
  })
  const tree = (await programs.loadTree(id))!
  await programs.saveTree({ ...programTreeToDraft(tree), targetCycleCount: 1 })
  await programs.completeDay(id, tree.days[0].day.id)
  return id
}

function renderComplete(id: string) {
  const router = createMemoryRouter(
    [
      { path: '/', element: <p>Dashboard</p> },
      { path: '/workout', element: <p>Workout tab</p> },
      { path: '/programs/:programId/complete', element: <ProgramCompletePage /> },
    ],
    { initialEntries: [{ pathname: `/programs/${id}/complete`, state: { returnTo: '/workout' } }] },
  )
  render(
    <SettingsProvider>
      <RouterProvider router={router} />
    </SettingsProvider>,
  )
  return router
}

describe('ProgramCompletePage actions', () => {
  beforeEach(async () => {
    await resetDb()
  })

  it('Keep going clears the target, keeps the program active and returns', async () => {
    const user = userEvent.setup()
    const id = await seedCompleteProgram()
    const router = renderComplete(id)
    await user.click(await screen.findByRole('button', { name: 'Keep going · Cycle 2' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workout'))
    const program = await programs.get(id)
    expect(program).not.toHaveProperty('targetCycleCount')
    expect(program).toMatchObject({ isActive: true, currentCycleIndex: 1 })
  })

  it('Wrap up deactivates the program and returns', async () => {
    const user = userEvent.setup()
    const id = await seedCompleteProgram()
    const router = renderComplete(id)
    await user.click(await screen.findByRole('button', { name: 'Wrap up program' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/workout'))
    expect(await programs.get(id)).toMatchObject({ isActive: false, targetCycleCount: 1 })
  })
})
