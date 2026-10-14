import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { request } from './http'
import { qk } from './keys'
import { InvestmentsSchema, type SummaryRange, SummarySchema } from './schemas'

/** Server-side aggregates for the dashboard (FR6–FR8 in the Scope doc). */
export const summaryApi = {
  get: (range: SummaryRange = '30d') => request('/summary', { query: { range }, schema: SummarySchema }),
  investments: () => request('/investments', { schema: InvestmentsSchema }),
}

export function useSummary(range: SummaryRange = '30d') {
  return useQuery({
    queryKey: qk.summary(range),
    queryFn: () => summaryApi.get(range),
    placeholderData: keepPreviousData,
  })
}

export function useInvestments() {
  return useQuery({ queryKey: qk.investments, queryFn: summaryApi.investments })
}
