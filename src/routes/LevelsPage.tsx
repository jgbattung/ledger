import { RecordsList } from '@/components/levels/RecordsList'

export function LevelsPage() {
  return (
    <div className="pt-6">
      <h1 className="text-2xl font-semibold">Levels</h1>
      <p className="mt-1 text-muted-foreground">All-time progress from your logged working sets.</p>
      <RecordsList />
    </div>
  )
}
