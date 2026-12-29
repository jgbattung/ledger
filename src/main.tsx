import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { openDatabase } from '@/db/repos/openDatabase'
import { APP_NAME } from './config/app'
import { useCustomExerciseStore } from '@/stores/customExerciseStore'

document.title = APP_NAME

// Request persistent storage so the offline-precached exercise dataset and
// images survive storage pressure eviction (PRD §2.2).
navigator.storage?.persist?.().catch(() => {})

async function boot() {
  try {
    await openDatabase()
  } catch (error) {
    console.error('Could not open local workout data', error)
    return
  }

  // Dev-only seeded environments (`npm run dev:seed`). Vite replaces the mode
  // statically, so this branch and its import are dropped from production builds.
  const mode = import.meta.env.MODE
  if (mode === 'seed' || mode === 'seed-fresh') {
    const { ensureSeeded } = await import('@/db/seed')
    await ensureSeeded({ fresh: mode === 'seed-fresh', runId: __SEED_RUN_ID__ })
  }

  // Custom exercises resolve synchronously everywhere, so load them first.
  await useCustomExerciseStore.getState().hydrate()

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void boot()
