import type { UseQueryResult } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { errorMessage } from '@/api/http'
import { ErrorState, PageLoader } from './ui/Feedback'

/**
 * Standard loading/error handling for a query. Renders `children(data)` once data exists.
 * While a refetch is in flight it keeps the previous render (dataviz: no skeleton flash).
 */
export function QueryState<T>({ query, children, loading, errorTitle }: { query: UseQueryResult<T>; children: (data: T) => ReactNode; loading?: ReactNode; errorTitle?: string }) {
  if (query.data !== undefined) return <>{children(query.data)}</>
  if (query.isError) return <ErrorState title={errorTitle} message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
  return <>{loading ?? <PageLoader />}</>
}
