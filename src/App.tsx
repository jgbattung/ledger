import { useState } from 'react'
import {
  createBrowserRouter,
  createRoutesFromElements,
  Route,
  RouterProvider,
  Navigate,
} from 'react-router-dom'
import { SettingsProvider } from '@/settings/SettingsProvider'
import { MusclePickerPage } from '@/routes/MusclePickerPage'
import { CustomExerciseFormPage } from '@/routes/CustomExerciseFormPage'
import { AppShell, ChromelessShell } from '@/routes/AppShell'
import { DashboardPage } from '@/routes/DashboardPage'
import { WorkoutPage } from '@/routes/WorkoutPage'
import { LevelsPage } from '@/routes/LevelsPage'
import { MusclePage } from '@/routes/MusclePage'
import { HistoryPage } from '@/routes/HistoryPage'
import { MorePage } from '@/routes/MorePage'
import { LibraryPage } from '@/routes/LibraryPage'
import { SettingsPage } from '@/routes/SettingsPage'
import { ProgramEditorPage } from '@/routes/ProgramEditorPage'
import { ExercisePickerPage } from '@/routes/ExercisePickerPage'
import { DayPage } from '@/routes/DayPage'
import { DataPage } from '@/routes/DataPage'
import { BodyweightPage } from '@/routes/BodyweightPage'
import { ProgramCompletePage } from '@/routes/ProgramCompletePage'
import { SessionPage } from '@/routes/SessionPage'
import { SessionAddPickerPage } from '@/routes/SessionAddPickerPage'
import { SwapPickerPage } from '@/routes/SwapPickerPage'
import { ExerciseDetailPage } from '@/routes/ExerciseDetailPage'
import { WorkoutSummaryPage } from '@/routes/WorkoutSummaryPage'
import { WorkoutEditAddPickerPage } from '@/routes/WorkoutEditAddPickerPage'
import { WorkoutEditPage } from '@/routes/WorkoutEditPage'
import { WorkoutSharePage } from '@/routes/WorkoutSharePage'
import { WidgetExercisePage } from '@/routes/WidgetExercisePage'

function createAppRouter() {
  return createBrowserRouter(
    createRoutesFromElements(
      <>
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="workout" element={<WorkoutPage />} />
          <Route path="levels" element={<LevelsPage />} />
          {/*
            `more/settings`, `more/library`, `more/bodyweight` and `more/data`
            are nested paths but NOT nested UI - they are siblings of the menu, so they must never
            render inside MorePage's row list.
          */}
          <Route path="more" element={<MorePage />} />
          <Route path="more/settings" element={<SettingsPage />} />
          <Route path="more/library" element={<LibraryPage />} />
          <Route path="more/bodyweight" element={<BodyweightPage />} />
          <Route path="more/data" element={<DataPage />} />
        </Route>
        {/* Full-screen takeovers (LG-020 editor, LG-022 Day page, LG-010 Ongoing Workout) mount here. */}
        <Route element={<ChromelessShell />}>
          <Route path="programs/new" element={<ProgramEditorPage />} />
          <Route path="programs/new/exercises" element={<ExercisePickerPage />} />
          <Route path="programs/:programId" element={<ProgramEditorPage />} />
          <Route path="programs/:programId/exercises" element={<ExercisePickerPage />} />
          <Route path="programs/:programId/days/:dayId" element={<DayPage />} />
          <Route path="programs/:programId/complete" element={<ProgramCompletePage />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="dashboard/exercise" element={<WidgetExercisePage />} />
          <Route path="levels/muscles/:muscle" element={<MusclePage />} />
          <Route path="session" element={<SessionPage />} />
          <Route path="session/swap/:workoutExerciseId" element={<SwapPickerPage />} />
          <Route path="session/add" element={<SessionAddPickerPage />} />
          <Route path="exercises/new" element={<CustomExerciseFormPage />} />
          <Route path="exercises/new/muscles" element={<MusclePickerPage />} />
          <Route path="exercises/custom/:id/edit" element={<CustomExerciseFormPage />} />
          <Route path="exercises/custom/:id/edit/muscles" element={<MusclePickerPage />} />
          <Route path="exercises/:source/:exerciseId" element={<ExerciseDetailPage />} />
          <Route path="workouts/:workoutId" element={<WorkoutSummaryPage />} />
          <Route path="workouts/:workoutId/share" element={<WorkoutSharePage />} />
          <Route path="workouts/:workoutId/edit" element={<WorkoutEditPage />} />
          <Route path="workouts/:workoutId/edit/add" element={<WorkoutEditAddPickerPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </>,
    ),
  )
}

function App() {
  // Created once per App mount (not at module scope) so tests that call
  // history.pushState before render still land on the intended route.
  const [router] = useState(createAppRouter)

  return (
    <SettingsProvider>
      <RouterProvider router={router} />
    </SettingsProvider>
  )
}

export default App
