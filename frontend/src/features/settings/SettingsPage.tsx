import { useQueryClient } from '@tanstack/react-query'
import { CircleCheck, LoaderCircle, Monitor, Moon, Sun } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { IS_MOCK } from '@/api/config'
import { errorMessage } from '@/api/http'
import { qk } from '@/api/keys'
import { usePreferences, useUpdatePreferences } from '@/api/profile'
import type { Preferences, UpdatePreferencesInput } from '@/api/schemas'
import { QueryState } from '@/components/QueryState'
import { Alert } from '@/components/ui/Alert'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Skeleton, Spinner } from '@/components/ui/Feedback'
import { PageHeader } from '@/components/ui/PageHeader'
import { Switch } from '@/components/ui/Switch'
import { BUDGET_ALERT_THRESHOLD } from '@/lib/constants'
import { formatPercent } from '@/lib/format'
import { type ThemePreference, useTheme } from '@/lib/themeContext'
import { RadioCards, type RadioCardOption } from '@/components/ui/RadioCards'
import { TwoStepSection } from './TwoStepSection'
import { WhatTheAiSees } from './WhatTheAiSees'

/**
 * Mock mode only, and loaded on demand: a static import would put the mock backend (its database,
 * seed data and demo credentials) into a real-backend (http) build. The literal env check lets the
 * bundler drop the import there (see main.tsx).
 */
const DemoControls = import.meta.env.VITE_API_MODE !== 'http' && IS_MOCK ? lazy(() => import('./DemoControls').then((m) => ({ default: m.DemoControls }))) : null

const THEME_OPTIONS: RadioCardOption<ThemePreference>[] = [
  { value: 'system', label: 'System', icon: <Monitor aria-hidden className="size-4" />, description: 'Match your device’s light or dark setting.' },
  { value: 'light', label: 'Light', icon: <Sun aria-hidden className="size-4" />, description: 'Dark text on a light background.' },
  { value: 'dark', label: 'Dark', icon: <Moon aria-hidden className="size-4" />, description: 'Light text on a dark background.' },
]

const CADENCE_OPTIONS: RadioCardOption<Preferences['refreshCadence']>[] = [
  { value: 'daily', label: 'Daily (automatic)', description: 'We check your banks for new balances and transactions once a day.' },
  { value: 'manual', label: 'Manual only', description: 'Your data updates only when you press Refresh.' },
]

/** Instructor-required "Settings": appearance, two-step sign-in (Scope FR18), notifications, AI & privacy, data refresh (Scope FR3), and demo controls. */
export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" description="Choose how Aura Economics looks, what it alerts you about, and what the AI can use. Changes save automatically." />
      <div className="flex flex-col gap-6">
        <AppearanceSection />
        <TwoStepSection />
        <PreferenceSections />
        {DemoControls ? (
          <Suspense fallback={null}>
            <DemoControls />
          </Suspense>
        ) : null}
      </div>
    </>
  )
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme()
  return (
    <Card>
      <CardHeader title="Appearance" description="Saved on this device only." />
      <CardBody>
        <RadioCards legend="Theme" options={THEME_OPTIONS} value={theme} onChange={setTheme} optionsClassName="sm:grid-cols-3" />
      </CardBody>
    </Card>
  )
}

/** Sections backed by the server-side preferences (optimistic updates; they roll back on failure). */
function PreferenceSections() {
  const preferences = usePreferences()
  return (
    <QueryState query={preferences} loading={<PreferencesSkeleton />} errorTitle="We couldn’t load your settings">
      {(prefs) => (
        <>
          <NotificationsSection prefs={prefs} />
          <AiPrivacySection prefs={prefs} />
          <DataRefreshSection prefs={prefs} />
        </>
      )}
    </QueryState>
  )
}

type SaveState = 'idle' | 'saving' | 'saved'

/**
 * One save channel per section, so "Saving…", "Saved" and errors belong to the control that
 * changed even when saves overlap (a mutation only tracks its latest call). The shared hook rolls
 * back by restoring its whole snapshot, which can also undo another section's newer change, so
 * the preferences are re-read from the server each time a save settles.
 */
function usePreferenceSave() {
  const queryClient = useQueryClient()
  const update = useUpdatePreferences()
  const save = (input: UpdatePreferencesInput) => {
    void update
      .mutateAsync(input)
      .catch(() => undefined) // Shown through update.error below.
      .finally(() => void queryClient.invalidateQueries({ queryKey: qk.preferences }))
  }
  const status: SaveState = update.isPending ? 'saving' : update.isSuccess ? 'saved' : 'idle'
  return { save, status, error: update.isError ? errorMessage(update.error) : undefined }
}

/** UC-BUD-01: the budget alert preference. */
function NotificationsSection({ prefs }: { prefs: Preferences }) {
  const { save, status, error } = usePreferenceSave()
  return (
    <Card>
      <CardHeader title="Notifications" action={<SaveStatus state={status} />} />
      <CardBody className="flex flex-col gap-4">
        <Switch
          label="Budget alerts"
          description={`Show an alert when spending in a category reaches ${formatPercent(BUDGET_ALERT_THRESHOLD)} of its monthly budget.`}
          checked={prefs.budgetAlertsEnabled}
          onCheckedChange={(checked) => save({ budgetAlertsEnabled: checked })}
        />
        <SaveError message={error} />
      </CardBody>
    </Card>
  )
}

/** FR-LLM-001: whether the risk tolerance, goals, and self-reported income go to the AI, plus what it sees either way. */
function AiPrivacySection({ prefs }: { prefs: Preferences }) {
  const { save, status, error } = usePreferenceSave()
  return (
    <Card>
      <CardHeader title="AI & privacy" action={<SaveStatus state={status} />} />
      <CardBody className="flex flex-col gap-5">
        <Switch
          label="Use my profile in AI answers"
          description="Lets the AI consider your risk tolerance, goals, and the monthly income you entered so its plan and answers fit you. When it’s off, the AI uses your account totals only."
          checked={prefs.aiUsesProfile}
          onCheckedChange={(checked) => save({ aiUsesProfile: checked })}
        />
        <SaveError message={error} />
        <WhatTheAiSees usesProfile={prefs.aiUsesProfile} />
      </CardBody>
    </Card>
  )
}

/** Scope FR3: daily automatic refresh or manual only. */
function DataRefreshSection({ prefs }: { prefs: Preferences }) {
  const { save, status, error } = usePreferenceSave()
  return (
    <Card>
      <CardHeader title="Data refresh" action={<SaveStatus state={status} />} />
      <CardBody className="flex flex-col gap-4">
        <RadioCards
          legend="How often to update your bank data"
          hint="Either way, your dashboard, accounts, transactions, and budgets show when your data was last updated, and you can press Refresh on the Dashboard or Accounts page anytime."
          options={CADENCE_OPTIONS}
          value={prefs.refreshCadence}
          onChange={(refreshCadence) => save({ refreshCadence })}
          optionsClassName="sm:grid-cols-2"
        />
        <SaveError message={error} />
      </CardBody>
    </Card>
  )
}

/** A persistent polite live region, so "Saving…" / "Saved" is announced without moving focus. */
function SaveStatus({ state }: { state: SaveState }) {
  return (
    <span role="status" className="inline-flex min-h-5 items-center text-sm">
      {state === 'saving' ? (
        <span className="inline-flex items-center gap-1.5 text-ink-2">
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          Saving…
        </span>
      ) : null}
      {state === 'saved' ? (
        <span className="inline-flex items-center gap-1.5 text-good">
          <CircleCheck aria-hidden className="size-4" />
          Saved
        </span>
      ) : null}
    </span>
  )
}

function SaveError({ message }: { message: string | undefined }) {
  if (!message) return null
  return (
    <Alert tone="bad" title="We couldn’t save that change">
      {message} Your previous setting is back in place.
    </Alert>
  )
}

function PreferencesSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Spinner label="Loading your settings" className="sr-only" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="rounded-xl border border-line bg-surface p-5">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-4 h-4 w-full max-w-md" />
          <Skeleton className="mt-2 h-4 w-2/3 max-w-sm" />
        </div>
      ))}
    </div>
  )
}
