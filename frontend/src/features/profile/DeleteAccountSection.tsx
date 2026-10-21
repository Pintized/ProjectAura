import { Trash, TriangleAlert } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { errorMessage } from '@/api/http'
import { useDeleteAccount } from '@/api/profile'
import { Button } from '@/components/ui/Button'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Field, Input } from '@/components/ui/Field'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'

const CONFIRM_WORD = 'DELETE'

/** Everything DATA-USER deletion removes (Scope FR20), spelled out so nobody is surprised. */
const DELETED_DATA = [
  'Your linked accounts, balances, and investments',
  'Your full transaction history and any categories you changed',
  'Your budgets',
  'Your AI financial plans',
  'Your AI assistant chat history',
  'Your profile answers and settings',
]

/** Scope FR20: permanently delete the account and ALL associated data, behind a typed confirmation. */
export function DeleteAccountSection() {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const remove = useDeleteAccount()
  const navigate = useNavigate()

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) {
      setTyped('')
      remove.reset()
    }
  }

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            <TriangleAlert aria-hidden className="size-4 text-bad" />
            Danger zone
          </span>
        }
        description="Actions here can’t be undone."
      />
      <CardBody>
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-line-strong p-4">
          <div className="max-w-xl min-w-0">
            <h3 className="text-sm font-semibold text-ink">Delete account</h3>
            <p className="mt-0.5 text-sm text-ink-2">
              Permanently remove your Aura Economics account and all of its data. Your real bank accounts aren’t affected.
            </p>
          </div>
          <ConfirmDialog
            trigger={
              <Button variant="danger" icon={<Trash aria-hidden className="size-4" />}>
                Delete account
              </Button>
            }
            open={open}
            onOpenChange={onOpenChange}
            title="Delete your account?"
            description={
              <>
                This permanently deletes your Aura Economics account and <strong className="font-semibold text-ink">all</strong> of its data. It can’t be
                undone.
              </>
            }
            confirmLabel="Delete everything"
            confirmDisabled={typed.trim() !== CONFIRM_WORD}
            pending={remove.isPending}
            onConfirm={() => remove.mutate(undefined, { onSuccess: () => navigate('/login', { replace: true }) })}
            error={remove.isError ? errorMessage(remove.error) : undefined}
            errorTitle="We couldn’t delete your account"
            initialFocusRef={inputRef}
          >
            <div className="text-sm text-ink-2">
              <p className="font-medium text-ink">We’ll delete:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {DELETED_DATA.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className="mt-4">Your actual bank accounts stay exactly as they are. Aura Economics is read-only, so this only removes our copy of your data.</p>
            </div>
            <Field label={`Type ${CONFIRM_WORD} to confirm`} hint="Use capital letters.">
              {({ id, describedBy }) => (
                <Input
                  ref={inputRef}
                  id={id}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-describedby={describedBy}
                  disabled={remove.isPending}
                />
              )}
            </Field>
          </ConfirmDialog>
        </div>
      </CardBody>
    </Card>
  )
}
