import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router'
import { useMe } from '@/api/auth'
import { ErrorState, PageLoader } from '@/components/ui/Feedback'
import { safeNext } from '@/lib/safeNext'

/** Signed-in users only. Others go to /login?next=<where they were headed>. */
export function RequireAuth() {
  const me = useMe()
  const location = useLocation()
  if (me.isPending) return <PageLoader label="Checking your session" />
  if (me.isError) return <ErrorState title="We couldn’t check your session" message="The server didn’t respond." onRetry={() => void me.refetch()} />
  if (!me.data) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  return <Outlet />
}

/** UC-DASH-01 precondition: the onboarding questionnaire must be complete before the app. */
export function RequireOnboarding() {
  const me = useMe()
  if (me.data && !me.data.onboardingComplete) return <Navigate to="/onboarding" replace />
  return <Outlet />
}

/** /login and /register: bounce already-signed-in users into the app. */
export function PublicOnly() {
  const me = useMe()
  const [params] = useSearchParams()
  if (me.isPending) return <PageLoader />
  if (me.data) return <Navigate to={me.data.onboardingComplete ? safeNext(params.get('next')) : '/onboarding'} replace />
  return <Outlet />
}
