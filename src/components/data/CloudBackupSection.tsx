import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { accountStatus, countCopies, signIn, signOut, subscribeAccount } from '@/cloud/account'
import { openCloud } from '@/cloud/client'
import { SettingsSection } from '@/components/SettingsSection'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field-error'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { FIELD_CLASS } from '@/components/ui/text-field-sheet'
import { cn } from '@/lib/utils'

const FAILURES = {
  invalid: 'Check your email and password and try again.',
  unavailable: "Couldn't sign in. Check your connection and try again.",
  unsaved: "Couldn't save your sign-in on this phone. Try again.",
}

/** The number of copies, once the account has answered. */
type Check = number | 'failed' | null

function describe(status: 'connected' | 'expired' | 'off', check: Check) {
  if (status === 'off') return { title: 'Off', text: 'Sign in once to save dated copies automatically.' }
  if (status === 'expired') {
    return { title: 'Sign in again', text: 'Your latest changes are on this phone.' }
  }
  if (check === null) return { title: 'Checking your copies…' }
  if (check === 'failed') {
    return { title: "Couldn't check your copies", text: 'Your workouts are on this phone.' }
  }
  if (check === 0) return { title: 'Ready to back up', text: 'Automatic backup is off.' }
  return {
    title: `${check.toLocaleString('en-US')} ${check === 1 ? 'backup' : 'backups'} found`,
    text: 'Review your copies before turning on automatic backup.',
  }
}

/** The cloud account on the Data page (design-system 20). Test builds only. */
export function CloudBackupSection() {
  const status = useSyncExternalStore(subscribeAccount, accountStatus)
  const [visit, setVisit] = useState(0)
  const [check, setCheck] = useState<Check>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const openerRef = useRef<HTMLButtonElement>(null)
  const signOutRef = useRef<HTMLButtonElement>(null)

  // Cloud requests are possible only while this is mounted. Before the count, so
  // that the count finds the period open.
  useEffect(() => openCloud(), [visit])

  useEffect(() => {
    if (status !== 'connected') return
    let stale = false
    setCheck(null)
    countCopies().then(
      (count) => !stale && setCheck(count),
      () => !stale && setCheck('failed'),
    )
    return () => {
      stale = true
    }
  }, [status, visit])

  const { title, text } = describe(status, check)

  return (
    <SettingsSection title="Cloud backup">
      <div aria-live="polite" className="py-3">
        <p className="text-base font-semibold tabular-nums">{title}</p>
        {text && <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>}
      </div>
      <div className="flex flex-col items-start gap-1 py-3">
        {status !== 'connected' && (
          <Button
            ref={openerRef}
            type="button"
            className="h-12 w-full text-base"
            onClick={() => setSheetOpen(true)}
          >
            {status === 'off' ? 'Set up cloud backup' : 'Sign in'}
          </Button>
        )}
        {status === 'connected' && check === 'failed' && (
          <Button
            type="button"
            variant="secondary"
            className="h-12 w-full text-base"
            // A new period: the old client remembers a failed renewal.
            onClick={() => {
              setCheck(null)
              setVisit((current) => current + 1)
            }}
          >
            Retry
          </Button>
        )}
        {status !== 'off' && (
          <Button
            ref={signOutRef}
            type="button"
            variant="link"
            className="h-12 px-0 text-base"
            onClick={() => void signOut()}
          >
            Sign out
          </Button>
        )}
      </div>
      <SignInSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        onCloseAutoFocus={(event) => {
          // A sign-in removes the button that opened the sheet.
          if (openerRef.current) return
          event.preventDefault()
          signOutRef.current?.focus()
        }}
      />
    </SettingsSection>
  )
}

type SignInSheetProps = {
  open: boolean
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}

function SignInSheet({ open, onClose, onCloseAutoFocus }: SignInSheetProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<keyof typeof FAILURES | null>(null)
  const pendingRef = useRef(false)

  // The sheet stays mounted while closed, so nothing typed may outlive it.
  const close = () => {
    setEmail('')
    setPassword('')
    setFailure(null)
    onClose()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (pendingRef.current || !email || !password) return
    pendingRef.current = true
    setPending(true)
    setFailure(null)
    const result = await signIn(email, password).catch(() => 'unavailable' as const)
    pendingRef.current = false
    setPending(false)
    if (result === 'ok' || result === 'cancelled') return close()
    setPassword('')
    setFailure(result)
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next && !pendingRef.current) close()
      }}
    >
      <SheetContent
        className="mx-auto max-h-[88dvh] max-w-[560px]"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <form className="flex min-h-0 flex-col gap-3 overflow-y-auto p-4" onSubmit={submit}>
          <SheetTitle className="text-base font-semibold">Sign in for cloud backups</SheetTitle>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted-foreground">Email</span>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={cn(FIELD_CLASS, 'h-12 shrink-0')}
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm text-muted-foreground">Password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={cn(FIELD_CLASS, 'h-12 shrink-0')}
            />
          </label>
          <SheetDescription asChild>
            <div>
              {failure ? (
                <FieldError message={FAILURES[failure]} alert className="mt-0" />
              ) : (
                'You can log offline after setup.'
              )}
            </div>
          </SheetDescription>
          <div className="flex shrink-0 flex-col gap-2">
            <Button
              type="submit"
              disabled={pending || !email || !password}
              className="h-12 w-full text-base disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
            >
              {pending ? 'Signing in…' : 'Sign in'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={close}
              className="h-12 w-full text-base"
            >
              Cancel
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
