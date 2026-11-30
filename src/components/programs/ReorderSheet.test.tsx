import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReorderSheet } from './ReorderSheet'

const ITEMS = [
  { id: 'a', name: 'Push' },
  { id: 'b', name: 'Pull' },
  { id: 'c', name: 'Legs' },
]

function setup() {
  const onSave = vi.fn()
  const onOpenChange = vi.fn()
  render(
    <ReorderSheet
      open
      onOpenChange={onOpenChange}
      title="Day order"
      description="3-day cycle"
      items={ITEMS}
      itemLabel={(item) => item.name}
      positionLabel={(index) => `Day ${index + 1}`}
      renderItem={(item, handle) => <button {...handle}>{item.name}</button>}
      onSave={onSave}
    />,
  )
  const sheet = screen.getByRole('dialog', { name: 'Day order' })
  const names = () => within(sheet).getAllByRole('button', { name: /^Drag / }).map((b) => b.textContent)
  return { sheet, names, onSave, onOpenChange }
}

describe('ReorderSheet', () => {
  it('Move up / Move down move a row one step, the ends are disabled, and Save hands back the order', async () => {
    const user = userEvent.setup()
    const { sheet, names, onSave, onOpenChange } = setup()
    const button = (name: string) => within(sheet).getByRole('button', { name })

    expect(button('Move Push up')).toBeDisabled()
    expect(button('Move Legs down')).toBeDisabled()
    expect(button('Move Push down')).toBeEnabled()
    expect(button('Move Legs up')).toBeEnabled()

    await user.click(button('Move Legs up'))
    expect(names()).toEqual(['Push', 'Legs', 'Pull'])
    await user.click(button('Move Push down'))
    expect(names()).toEqual(['Legs', 'Push', 'Pull'])
    // The ends follow the rows: Legs is now first, Pull last.
    expect(button('Move Legs up')).toBeDisabled()
    expect(button('Move Pull down')).toBeDisabled()
    expect(button('Move Push up')).toBeEnabled()

    await user.click(button('Save'))
    expect(onSave).toHaveBeenCalledExactlyOnceWith(['c', 'a', 'b'])
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })
})
