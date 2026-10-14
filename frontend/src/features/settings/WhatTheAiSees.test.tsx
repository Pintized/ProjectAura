import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '@/test/utils'
import { WhatTheAiSees } from './WhatTheAiSees'

const explainer = () => screen.getByRole('region', { name: 'What the AI sees' })

describe('WhatTheAiSees (FR-LLM-001, contract §6.1)', () => {
  it('lists the self-reported monthly income as shared while the profile may be used', () => {
    renderWithProviders(<WhatTheAiSees usesProfile />)
    expect(explainer()).toHaveTextContent('Monthly income and spending totals from your linked accounts')
    expect(explainer()).toHaveTextContent('The monthly income you entered in your profile, if any. Your plan uses it instead of estimating your income from deposits.')
  })

  it('says the self-reported income is not shared while the profile is off', () => {
    renderWithProviders(<WhatTheAiSees usesProfile={false} />)
    expect(explainer()).toHaveTextContent('Not shared right now: your risk tolerance and goals, or the monthly income you entered')
    expect(explainer()).not.toHaveTextContent('The monthly income you entered in your profile')
  })
})
