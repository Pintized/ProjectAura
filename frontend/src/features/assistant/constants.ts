import { SendMessageInputSchema } from '@/api/schemas'

/** Starter questions shown on an empty conversation. */
export const SUGGESTED_QUESTIONS = [
  'How much did I spend on dining this month?',
  'Where does most of my money go?',
  'Did anything unusual happen recently?',
  'How are my budgets doing?',
] as const

/** Taken from the API contract so the counter and the server agree on the limit. */
export const MAX_QUESTION_LENGTH = SendMessageInputSchema.shape.content.maxLength ?? 1000

/** UC-LLM-01 alt 3a copy. */
export const ASSISTANT_UNAVAILABLE = 'AI assistant is temporarily unavailable.'
