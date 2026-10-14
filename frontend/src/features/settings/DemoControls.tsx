/**
 * Settings → Demo controls (mock mode only). Toggles the mock backend's fault injection so the
 * failure flows can be shown live, and resets the in-browser demo database.
 */
import { useQueryClient } from '@tanstack/react-query'
import { FlaskConical, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { resetMockDb } from '@/api/mock/db'
import { type Faults, getFaults, resetFaults, setFaults } from '@/api/mock/faults'
import { resetSession } from '@/api/session'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Switch } from '@/components/ui/Switch'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'

const FAULT_SWITCHES: { key: keyof Faults; label: string; description: string }[] = [
  {
    key: 'llmUnavailable',
    label: 'Simulate AI outage',
    description: 'Shows how the AI plan, budget tips, and assistant explain that the AI is temporarily unavailable.',
  },
  {
    key: 'aggregatorDown',
    label: 'Simulate bank connection outage',
    description: 'Shows linking and refreshing failing while screens keep your last successful update and its time.',
  },
  {
    key: 'slowNetwork',
    label: 'Simulate slow network',
    description: 'Adds 2–3.5 seconds to every request so the loading states are easy to see.',
  },
]

export function DemoControls() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [faults, setFaultState] = useState<Faults>(getFaults)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState<string>()

  const toggle = (key: keyof Faults, value: boolean) => {
    setFaultState(setFaults({ [key]: value }))
    // Cached pages were fetched under the old conditions: refetch them on the next visit.
    void queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'auth' && query.queryKey[0] !== 'me', refetchType: 'none' })
  }

  const resetDemo = async () => {
    setResetting(true)
    setResetError(undefined)
    try {
      await resetMockDb()
      resetFaults()
      resetSession(queryClient, null)
      navigate('/login', { replace: true })
    } catch {
      setResetError('The demo data couldn’t be reset. Reload the page and try again.')
      setResetting(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <FlaskConical aria-hidden className="size-4 text-info" />
            Demo controls
          </span>
        }
        description="Try out how the app handles problems. These only affect the demo data in this browser."
        action={<Badge tone="info">Demo mode only</Badge>}
      />
      <CardBody className="flex flex-col gap-5">
        {FAULT_SWITCHES.map(({ key, label, description }) => (
          <Switch key={key} label={label} description={description} checked={faults[key]} onCheckedChange={(value) => toggle(key, value)} />
        ))}

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
          <div className="max-w-xl min-w-0">
            <h3 className="text-sm font-medium text-ink">Reset demo data</h3>
            <p className="text-sm text-ink-2">Start over with the original demo account. Anything created in this browser is erased.</p>
          </div>
          <ConfirmDialog
            trigger={
              <Button variant="secondary" icon={<RotateCcw aria-hidden className="size-4" />}>
                Reset demo data
              </Button>
            }
            open={confirmOpen}
            onOpenChange={(open) => {
              setConfirmOpen(open)
              if (!open) setResetError(undefined)
            }}
            title="Reset all demo data?"
            description="This erases every user, linked account, budget, AI plan, and chat created in this browser, restores the original demo account, and turns off all simulated outages. You’ll be signed out."
            confirmLabel="Reset and sign out"
            pending={resetting}
            onConfirm={() => void resetDemo()}
            error={resetError}
            errorTitle="Reset didn’t finish"
          />
        </div>
      </CardBody>
    </Card>
  )
}
