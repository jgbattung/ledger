import { useMemo } from 'react'
import { RecordsList } from '@/components/levels/RecordsList'
import { historyByExerciseFrom } from '@/workouts/analytics'
import { useFinishedSessions } from '@/workouts/useFinishedSessions'

export function LevelsPage() {
  const data = useFinishedSessions()
  const groups = useMemo(() => (data ? historyByExerciseFrom(data.sessions) : null), [data])
  return (
    <div className="pt-6">
      <h1 className="text-2xl font-semibold">Levels</h1>
      <p className="mt-1 text-muted-foreground">All-time progress from your logged working sets.</p>
      {groups ? <RecordsList groups={groups} /> : null}
    </div>
  )
}
