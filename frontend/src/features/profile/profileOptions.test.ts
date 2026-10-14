import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/http'
import { GOAL_IDS, RISK_TOLERANCES } from '@/api/schemas'
import {
  GOAL_OPTIONS,
  MonthlyIncomeInputSchema,
  RISK_OPTIONS,
  centsToIncomeInput,
  financialDefaults,
  incomeInputToCents,
  sortServerErrors,
} from './profileOptions'

describe('monthly income helpers', () => {
  it('turns typed dollars into integer cents, and blank into null', () => {
    expect(incomeInputToCents('4,500')).toBe(450_000)
    expect(incomeInputToCents('$1,250.50')).toBe(125_050)
    expect(incomeInputToCents('  ')).toBeNull()
    expect(incomeInputToCents('abc')).toBeNull()
  })

  it('round-trips cents back into an editable value', () => {
    expect(centsToIncomeInput(520_000)).toBe('5200')
    expect(centsToIncomeInput(125_050)).toBe('1250.50')
    expect(centsToIncomeInput(null)).toBe('')
    expect(incomeInputToCents(centsToIncomeInput(125_050))).toBe(125_050)
  })

  it('accepts blank or a sensible amount and rejects the rest', () => {
    expect(MonthlyIncomeInputSchema.safeParse('').success).toBe(true)
    expect(MonthlyIncomeInputSchema.safeParse('0').success).toBe(true)
    expect(MonthlyIncomeInputSchema.safeParse('6,000').success).toBe(true)
    expect(MonthlyIncomeInputSchema.safeParse('-10').success).toBe(false)
    expect(MonthlyIncomeInputSchema.safeParse('lots').success).toBe(false)
    expect(MonthlyIncomeInputSchema.safeParse('50,000,000').success).toBe(false)
  })

  it('accepts amounts the way people type them', () => {
    expect(incomeInputToCents('4500')).toBe(450_000)
    expect(incomeInputToCents('$ 4,500')).toBe(450_000)
    expect(incomeInputToCents('4500.')).toBe(450_000)
    expect(incomeInputToCents('4500.5')).toBe(450_050)
    expect(incomeInputToCents(' 12,345,678.90 ')).toBe(1_234_567_890)
  })

  it('rejects input that only looks like a number to a computer', () => {
    for (const input of ['1e3', '0x10', '12.345', '-0', '-10', '.', '.50', '1,2,3', '45,00', 'Infinity', '$', '4 500']) {
      expect(incomeInputToCents(input)).toBeNull()
      expect(MonthlyIncomeInputSchema.safeParse(input).success).toBe(false)
    }
  })
})

describe('sortServerErrors', () => {
  const isField = (name: string): name is 'goals' | 'monthlyIncome' => name === 'goals' || name === 'monthlyIncome'
  const validationError = (fieldErrors?: Record<string, string[]>) =>
    new ApiError(422, 'validation_error', 'Please fix the highlighted fields.', fieldErrors)

  it('puts errors under the inputs they belong to, using aliases and list-item keys', () => {
    const sorted = sortServerErrors(validationError({ monthlyIncomeCents: ['Too low'], 'goals.0': ['Unknown goal'] }), isField)
    expect(sorted).toEqual({ onFields: { monthlyIncome: 'Too low', goals: 'Unknown goal' }, formMessage: undefined })
  })

  it('never drops an error that matches no input', () => {
    expect(sortServerErrors(validationError({ body: ['Check your answers.'] }), isField)).toEqual({ onFields: {}, formMessage: 'Check your answers.' })
    expect(sortServerErrors(validationError({ goals: ['Unknown goal'], body: ['Check your answers.'] }), isField)).toEqual({
      onFields: { goals: 'Unknown goal' },
      formMessage: 'Check your answers.',
    })
    expect(sortServerErrors(validationError({}), isField).formMessage).toBe('Please fix the highlighted fields.')
    expect(sortServerErrors(new ApiError(500, 'server_error', 'Down for a moment.'), isField).formMessage).toBe('Down for a moment.')
  })

  it('has nothing to show when there is no error', () => {
    expect(sortServerErrors(null, isField)).toEqual({ onFields: {}, formMessage: undefined })
  })
})

describe('profile copy', () => {
  it('has a plain-language label and description for every option in the contract', () => {
    for (const id of RISK_TOLERANCES) expect(RISK_OPTIONS[id].description.length).toBeGreaterThan(0)
    for (const id of GOAL_IDS) expect(GOAL_OPTIONS[id].label.length).toBeGreaterThan(0)
  })

  it('prefills form defaults from a user without onboarding answers', () => {
    expect(financialDefaults(null)).toEqual({ riskTolerance: undefined, goals: [], monthlyIncome: '' })
  })
})
