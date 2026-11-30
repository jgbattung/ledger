import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { resetDb } from '@/db/test-utils'
import { SettingsProvider } from '@/settings/SettingsProvider'
import { SetTable } from '@/components/session/SetTable'
import { warmupRamp } from '@/workouts/warmups'
import type { Set as SetRecord } from '@/db/types'

function set(id: string, type: SetRecord['type'], orderIndex: number, weight: number, reps: number): SetRecord {
  return {
    id,
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    workoutExerciseId: 'we-1',
    orderIndex,
    type,
    weight,
    reps,
    rir: 0,
    rirIsPlus: false,
  }
}

/** Set 1 at `firstWeight` kg and `count` warm-ups sitting on their ramp steps. */
function renderTable(firstWeight: number, count: number) {
  const warmups = warmupRamp(firstWeight, count, 'kg').map((step, i) =>
    set(`w${i}`, 'warmup', i, step.weight, step.reps),
  )
  render(
    <SettingsProvider>
      <SetTable
        sets={[set('s0', 'working', 0, firstWeight, 0)]}
        warmups={warmups}
        onToggleWarmup={() => {}}
        previous={[]}
        snapshot={undefined}
        pad={null}
        onOpenPad={() => {}}
        onToggle={() => {}}
        onAddSet={() => {}}
        openSwipeSetId={null}
        onSwipeOpenChange={() => {}}
        onRemove={() => {}}
      />
    </SettingsProvider>,
  )
}

/** The Previous cell of a warm-up row: the cell right after its `W<n>` number cell. */
function previousCell(n: number) {
  const cells = within(screen.getByRole('row', { name: `Warm-up ${n}` })).getAllByRole('cell')
  return cells[cells.findIndex((cell) => cell.textContent === `W${n}`) + 1]
}

describe('SetTable warm-up Previous cell (LG-019, F3)', () => {
  beforeEach(async () => {
    await resetDb()
  })

  it('shows each warm-up as its ramp step percentage of set 1, not the rounded weight ratio', () => {
    renderTable(20, 4)
    expect(previousCell(1)).toHaveTextContent(/^40% of 20warm-up$/)
    expect(previousCell(2)).toHaveTextContent(/^55% of 20warm-up$/)
    expect(previousCell(3)).toHaveTextContent(/^70% of 20warm-up$/)
    expect(previousCell(4)).toHaveTextContent(/^85% of 20warm-up$/)
  })

  it('shows only "warm-up" while set 1 has no weight', () => {
    renderTable(0, 2)
    expect(previousCell(1)).toHaveTextContent(/^warm-up$/)
    expect(previousCell(2)).toHaveTextContent(/^warm-up$/)
  })
})
