import { createContext, useContext } from 'react'

export interface AssistantControls {
  /** Open the inline assistant (UC-LLM-01 trigger), optionally pre-filling a question. */
  openAssistant: (prefill?: string) => void
}

export const AssistantContext = createContext<AssistantControls>({ openAssistant: () => {} })

export function useAssistant(): AssistantControls {
  return useContext(AssistantContext)
}
