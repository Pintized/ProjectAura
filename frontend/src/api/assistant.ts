import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from './http'
import { qk } from './keys'
import { type ChatMessage, ChatHistorySchema, type SendMessageInput, SendMessageResultSchema } from './schemas'
import { useSessionMutation } from './session'

/** UC-LLM-01: the inline assistant answers from the user's own (masked, aggregated) data. */
export const assistantApi = {
  history: () => request('/assistant/messages', { schema: ChatHistorySchema }),
  send: (input: SendMessageInput) =>
    request('/assistant/messages', { method: 'POST', body: input, schema: SendMessageResultSchema }),
  clear: () => request('/assistant/messages', { method: 'DELETE' }),
}

export function useChatHistory() {
  return useQuery({ queryKey: qk.chat, queryFn: assistantApi.history, select: (data) => data.items })
}

/**
 * Sends a question. History is preserved on failure (UC-LLM-01 minimum guarantee): the server
 * only persists the pair on success, and the UI keeps the unsent text so the user can retry.
 * An answer that arrives after the session changed is dropped, so it never joins the next user's chat.
 */
export function useSendMessage() {
  const qc = useQueryClient()
  return useSessionMutation({
    mutationFn: assistantApi.send,
    onSuccess: ({ userMessage, reply }) => {
      qc.setQueryData<{ items: ChatMessage[] }>(qk.chat, (prev) => {
        const items = prev?.items ?? []
        // A history refetch during the send may already contain this pair: skip ids we have.
        const known = new Set(items.map((m) => m.id))
        return { items: [...items, ...[userMessage, reply].filter((m) => !known.has(m.id))] }
      })
    },
  })
}

export function useClearChat() {
  const qc = useQueryClient()
  return useSessionMutation({
    mutationFn: assistantApi.clear,
    onSuccess: () => qc.setQueryData(qk.chat, { items: [] }),
  })
}
