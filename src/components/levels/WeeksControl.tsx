import { useSearchParams } from 'react-router-dom'
import { SegmentedControl } from '@/components/ui/segmented-control'
import type { WeeksWindow } from '@/workouts/analytics'

const OPTIONS = [
  { value: '4', label: '4 weeks' },
  { value: '8', label: '8 weeks' },
  { value: '12', label: '12 weeks' },
] as const

/** The sticky 4/8/12-week control; it writes `?weeks=` and keeps other parameters. */
export function WeeksControl({ weeks }: { weeks: WeeksWindow }) {
  const [, setSearchParams] = useSearchParams()
  return (
    <div className="sticky top-0 z-10 mt-1.5 bg-background py-2.5">
      <SegmentedControl
        aria-label="Weeks"
        value={`${weeks}`}
        onValueChange={(value) => {
          // Built from the browser's URL: the router's params lag behind it while a render is pending.
          const next = new URLSearchParams(window.location.search)
          if (value === '4') next.delete('weeks')
          else next.set('weeks', value)
          setSearchParams(next, { replace: true })
        }}
        options={OPTIONS}
      />
    </div>
  )
}
