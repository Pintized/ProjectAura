import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { assistantApi } from '@/api/assistant'
import { qk } from '@/api/keys'
import { setFaults } from '@/api/mock/faults'
import { server } from '@/api/mock/node'
import { renderApp, renderWithProviders, signInAsDemo } from '@/test/utils'
import AssistantPanel from './AssistantPanel'
import { SUGGESTED_QUESTIONS } from './constants'

function renderPanel(props: { prefill?: string; onOpenChange?: (open: boolean) => void } = {}) {
  const utils = renderWithProviders(<AssistantPanel open prefill={props.prefill} onOpenChange={props.onOpenChange ?? (() => {})} />)
  const dialog = () => screen.getByRole('dialog', { name: 'Ask about your money' })
  const textbox = () => within(dialog()).getByRole('textbox', { name: 'Your question' })
  const messages = () => within(within(dialog()).getByRole('list', { name: 'Messages' })).getAllByRole('listitem')
  return { ...utils, dialog, textbox, messages }
}

/** The mock answers instantly in tests, so hold sends open to observe the in-flight state. Returns the release. */
function holdSends() {
  const realSend = assistantApi.send
  let release = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.spyOn(assistantApi, 'send').mockImplementation(async (input) => {
    await gate
    return realSend(input)
  })
  return () => release()
}

const serverError = (message: string) => () => HttpResponse.json({ error: { code: 'server_error', message } }, { status: 500 })

/** Mirrors how AppShell drives the panel: a plain open, or an open with a pre-filled question. */
function Harness() {
  const [state, setState] = useState<{ open: boolean; prefill?: string }>({ open: false })
  return (
    <>
      <button type="button" onClick={() => setState({ open: true })}>
        Open
      </button>
      <button type="button" onClick={() => setState({ open: true, prefill: 'About my plan: ' })}>
        Open with a prefill
      </button>
      <AssistantPanel open={state.open} prefill={state.prefill} onOpenChange={(open) => setState((s) => ({ ...s, open }))} />
    </>
  )
}

describe('AssistantPanel (UC-LLM-01)', () => {
  it('opens from the app shell, offers suggestions, and answers one with a labeled AI reply', async () => {
    await signInAsDemo()
    const { user } = renderApp('/dashboard')
    // The header's "Ask AI" comes first in the DOM, ahead of anything a page might add.
    const [askAi] = await screen.findAllByRole('button', { name: 'Ask AI' })
    if (!askAi) throw new Error('Ask AI button not found')
    await user.click(askAi)

    const dialog = await screen.findByRole('dialog', { name: 'Ask about your money' })
    await waitFor(() => expect(within(dialog).getByRole('textbox', { name: 'Your question' })).toHaveFocus())
    expect(within(dialog).getByText(/only the data from your linked accounts/)).toBeInTheDocument()
    expect(within(dialog).getByText(/can’t move money, pay bills, or make trades/)).toBeInTheDocument()
    expect(within(dialog).getByText(/aren’t licensed financial advice/)).toBeInTheDocument()
    for (const question of SUGGESTED_QUESTIONS) {
      expect(await within(dialog).findByRole('button', { name: question })).toBeInTheDocument()
    }
    // Nothing to clear yet.
    expect(within(dialog).queryByRole('button', { name: 'Clear conversation' })).not.toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'How much did I spend on dining this month?' }))

    const list = await within(dialog).findByRole('list', { name: 'Messages' })
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2))
    const [question, reply] = within(list).getAllByRole('listitem')
    if (!question || !reply) throw new Error('expected a question and a reply')
    expect(question).toHaveTextContent('How much did I spend on dining this month?')
    expect(reply).toHaveTextContent('$')
    expect(within(reply).getByText('AI-generated')).toBeInTheDocument()
    expect(within(question).queryByText('AI-generated')).not.toBeInTheDocument()
    // The full disclaimer appears once, above the composer (FR14).
    expect(within(dialog).getAllByText(/not licensed financial advice/)).toHaveLength(1)
    expect(within(dialog).queryByRole('button', { name: 'How are my budgets doing?' })).not.toBeInTheDocument()
  })

  it('sends with Enter, inserts a newline with Shift+Enter, and announces the reply', async () => {
    await signInAsDemo()
    const { user, dialog, textbox, messages } = renderPanel()
    await within(dialog()).findByRole('button', { name: SUGGESTED_QUESTIONS[0] })

    await user.type(textbox(), 'How much did I spend{Shift>}{Enter}{/Shift}on groceries?')
    expect(textbox()).toHaveValue('How much did I spend\non groceries?')
    expect(within(dialog()).queryByRole('list', { name: 'Messages' })).not.toBeInTheDocument()

    await user.type(textbox(), '{Enter}')
    await waitFor(() => expect(messages()).toHaveLength(2))
    expect(messages()[0]).toHaveTextContent('How much did I spend on groceries?')
    expect(messages()[1]).toHaveTextContent(/You spent \$[\d,]+ on groceries/)
    expect(textbox()).toHaveValue('')
    expect(textbox()).toHaveFocus()

    // The polite live region carries the latest answer for screen readers.
    expect(within(dialog()).getByText(/The assistant replied: You spent \$[\d,]+ on groceries/)).toHaveAttribute('aria-live', 'polite')

    // Saved on the server, too.
    expect((await assistantApi.history()).items).toHaveLength(2)
  })

  it('shows the question and a Thinking indicator while the answer is on its way', async () => {
    await signInAsDemo()
    const release = holdSends()
    const { user, dialog, textbox, messages } = renderPanel()
    await within(dialog()).findByRole('button', { name: SUGGESTED_QUESTIONS[0] })

    await user.type(textbox(), 'How are my budgets doing?{Enter}')

    expect(await within(dialog()).findByText('Thinking…')).toBeInTheDocument()
    expect(messages()).toHaveLength(1)
    expect(messages()[0]).toHaveTextContent('How are my budgets doing?')
    expect(messages()[0]).toHaveTextContent('Sending…')
    expect(textbox()).toHaveValue('')
    expect(within(dialog()).getByRole('button', { name: 'Send question' })).toBeDisabled()

    release()

    await waitFor(() => expect(within(dialog()).queryByText('Thinking…')).not.toBeInTheDocument())
    expect(messages()).toHaveLength(2)
    expect(messages()[1]).toHaveTextContent("Here's where your budgets stand this month")
  })

  it('keeps the question in view if the conversation refreshes before the answer arrives', async () => {
    await signInAsDemo()
    const release = holdSends()
    const { user, dialog, textbox, messages, queryClient } = renderPanel()
    await within(dialog()).findByRole('button', { name: SUGGESTED_QUESTIONS[0] })

    await user.type(textbox(), 'What did I spend on groceries?{Enter}')
    await within(dialog()).findByText('Thinking…')
    // e.g. a reconnect refetch. The server saves nothing until the answer is ready, so it comes back empty.
    await queryClient.refetchQueries({ queryKey: qk.chat })
    // Keep typing a follow-up, which also lets the refreshed history render.
    await user.type(textbox(), 'And')

    expect(messages()).toHaveLength(1)
    expect(messages()[0]).toHaveTextContent('What did I spend on groceries?')
    expect(within(dialog()).getByText('Thinking…')).toBeInTheDocument()
    expect(within(dialog()).queryByRole('button', { name: SUGGESTED_QUESTIONS[0] })).not.toBeInTheDocument()

    release()
    await waitFor(() => expect(within(dialog()).queryByText('Thinking…')).not.toBeInTheDocument())
    expect(messages()).toHaveLength(2)
    expect(messages()[0]).toHaveTextContent('What did I spend on groceries?')
    expect(messages()[0]).not.toHaveTextContent('Sending…')
    expect(textbox()).toHaveValue('And')
  })

  it('can’t clear the conversation while a question is on its way', async () => {
    await signInAsDemo()
    await assistantApi.send({ content: 'How are my budgets doing?' })
    const release = holdSends()
    const { user, dialog, textbox, messages } = renderPanel()
    await waitFor(() => expect(messages()).toHaveLength(2))
    expect(within(dialog()).getByRole('button', { name: 'Clear conversation' })).toBeEnabled()

    await user.type(textbox(), 'Where does most of my money go?{Enter}')
    await within(dialog()).findByText('Thinking…')
    expect(within(dialog()).getByRole('button', { name: 'Clear conversation' })).toBeDisabled()

    release()
    await waitFor(() => expect(messages()).toHaveLength(4))
    expect(within(dialog()).getByRole('button', { name: 'Clear conversation' })).toBeEnabled()
  })

  it('waits for the conversation to load before sending, and recovers with Try again', async () => {
    await signInAsDemo()
    await assistantApi.send({ content: 'How are my budgets doing?' })
    server.use(http.get('*/api/v1/assistant/messages', serverError('History is down right now.'), { once: true }))
    const { user, dialog, textbox, messages } = renderPanel()

    const error = await within(dialog()).findByRole('alert')
    expect(error).toHaveTextContent('We couldn’t load your conversation')
    expect(error).toHaveTextContent('History is down right now.')
    // Starting fresh on top of an unknown history would hide everything said before.
    expect(within(dialog()).queryByRole('button', { name: SUGGESTED_QUESTIONS[0] })).not.toBeInTheDocument()
    await user.type(textbox(), 'Where does most of my money go?{Enter}')
    expect(textbox()).toHaveValue('Where does most of my money go?')
    expect(textbox()).toHaveAccessibleDescription(/You can send a question once your conversation loads\./)
    expect(within(dialog()).getByRole('button', { name: 'Send question' })).toBeDisabled()
    expect(within(dialog()).queryByRole('list', { name: 'Messages' })).not.toBeInTheDocument()
    expect((await assistantApi.history()).items).toHaveLength(2)

    await user.click(within(error).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(messages()).toHaveLength(2))
    expect(within(dialog()).queryByText('We couldn’t load your conversation')).not.toBeInTheDocument()
    expect(textbox()).toHaveAccessibleDescription(/Press Enter to send/)

    await user.click(within(dialog()).getByRole('button', { name: 'Send question' }))
    await waitFor(() => expect(messages()).toHaveLength(4))
    expect(messages()[0]).toHaveTextContent('How are my budgets doing?')
    expect(messages()[2]).toHaveTextContent('Where does most of my money go?')
    expect(textbox()).toHaveValue('')
    expect((await assistantApi.history()).items).toHaveLength(4)
  })

  it('does not send an empty question', async () => {
    await signInAsDemo()
    const { user, dialog, textbox } = renderPanel()
    await within(dialog()).findByRole('button', { name: SUGGESTED_QUESTIONS[0] })

    expect(within(dialog()).getByRole('button', { name: 'Send question' })).toBeDisabled()
    await user.type(textbox(), '   {Enter}')
    expect(within(dialog()).getByRole('button', { name: 'Send question' })).toBeDisabled()
    expect(within(dialog()).queryByRole('list', { name: 'Messages' })).not.toBeInTheDocument()
    expect((await assistantApi.history()).items).toHaveLength(0)
  })

  it('counts characters and rejects questions over 1,000 characters', async () => {
    await signInAsDemo()
    const { user, dialog, textbox } = renderPanel()
    await within(dialog()).findByRole('button', { name: SUGGESTED_QUESTIONS[0] })

    await user.click(textbox())
    await user.paste('a'.repeat(1001))
    expect(within(dialog()).getByText('1,001 of 1,000 characters used, over the limit')).toBeInTheDocument()
    expect(textbox()).toHaveAttribute('aria-invalid', 'true')

    await user.click(within(dialog()).getByRole('button', { name: 'Send question' }))
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Keep questions under 1,000 characters')
    expect(textbox()).toHaveValue('a'.repeat(1001))
    expect((await assistantApi.history()).items).toHaveLength(0)
  })

  it('does not count spaces at either end toward the limit, just like the check on send', async () => {
    await signInAsDemo()
    const { user, dialog, textbox, messages } = renderPanel()
    await within(dialog()).findByRole('button', { name: SUGGESTED_QUESTIONS[0] })

    await user.click(textbox())
    await user.paste(`How are my budgets doing?${' '.repeat(990)}`)
    expect(within(dialog()).getByText('25 of 1,000 characters used')).toBeInTheDocument()
    expect(textbox()).toHaveAttribute('aria-invalid', 'false')

    await user.click(within(dialog()).getByRole('button', { name: 'Send question' }))
    await waitFor(() => expect(messages()).toHaveLength(2))
    expect(messages()[0]).toHaveTextContent('How are my budgets doing?')
    expect(textbox()).toHaveValue('')
  })

  it('keeps the question and the history when the AI is unavailable, then retries (alt flow 3a)', async () => {
    await signInAsDemo()
    await assistantApi.send({ content: 'How are my budgets doing?' })
    const { user, dialog, textbox, messages } = renderPanel()
    await waitFor(() => expect(messages()).toHaveLength(2))

    setFaults({ llmUnavailable: true })
    await user.type(textbox(), 'Where does most of my money go?{Enter}')

    expect(await within(dialog()).findByText('AI assistant is temporarily unavailable.')).toBeInTheDocument()
    expect(textbox()).toHaveValue('Where does most of my money go?')
    expect(messages()).toHaveLength(2)
    expect(messages()[0]).toHaveTextContent('How are my budgets doing?')
    expect((await assistantApi.history()).items).toHaveLength(2)

    setFaults({ llmUnavailable: false })
    await user.click(within(dialog()).getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(messages()).toHaveLength(4))
    expect(messages()[2]).toHaveTextContent('Where does most of my money go?')
    expect(messages()[3]).toHaveTextContent('$')
    expect(within(dialog()).queryByText('AI assistant is temporarily unavailable.')).not.toBeInTheDocument()
    expect(textbox()).toHaveValue('')
    expect((await assistantApi.history()).items).toHaveLength(4)
  })

  it('puts a failed suggested question into the box so it is not lost', async () => {
    await signInAsDemo()
    setFaults({ llmUnavailable: true })
    const { user, dialog, textbox } = renderPanel()

    await user.click(await within(dialog()).findByRole('button', { name: 'Did anything unusual happen recently?' }))

    expect(await within(dialog()).findByText('AI assistant is temporarily unavailable.')).toBeInTheDocument()
    expect(textbox()).toHaveValue('Did anything unusual happen recently?')
    // Still an empty conversation, so the intro and suggestions come back.
    expect(within(dialog()).getByRole('button', { name: 'How are my budgets doing?' })).toBeInTheDocument()
  })

  it('clears the conversation after confirmation', async () => {
    await signInAsDemo()
    await assistantApi.send({ content: 'How are my budgets doing?' })
    const { user, dialog, textbox, messages } = renderPanel()
    await waitFor(() => expect(messages()).toHaveLength(2))

    // Cancel leaves everything as it was.
    await user.click(within(dialog()).getByRole('button', { name: 'Clear conversation' }))
    const cancelConfirm = await screen.findByRole('alertdialog', { name: 'Clear this conversation?' })
    await user.click(within(cancelConfirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(messages()).toHaveLength(2)

    await user.click(within(dialog()).getByRole('button', { name: 'Clear conversation' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Clear this conversation?' })
    await user.click(within(confirm).getByRole('button', { name: 'Clear conversation' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(await within(dialog()).findByRole('button', { name: 'Where does most of my money go?' })).toBeInTheDocument()
    expect(within(dialog()).queryByRole('list', { name: 'Messages' })).not.toBeInTheDocument()
    expect(within(dialog()).queryByRole('button', { name: 'Clear conversation' })).not.toBeInTheDocument()
    await waitFor(() => expect(textbox()).toHaveFocus())
    expect((await assistantApi.history()).items).toHaveLength(0)
  })

  it('keeps the conversation and explains why when clearing fails', async () => {
    await signInAsDemo()
    await assistantApi.send({ content: 'How are my budgets doing?' })
    server.use(http.delete('*/api/v1/assistant/messages', serverError('Clearing is down right now.')))
    const { user, dialog, messages } = renderPanel()
    await waitFor(() => expect(messages()).toHaveLength(2))

    await user.click(within(dialog()).getByRole('button', { name: 'Clear conversation' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Clear this conversation?' })
    await user.click(within(confirm).getByRole('button', { name: 'Clear conversation' }))

    expect(await within(confirm).findByRole('alert')).toHaveTextContent('Clearing is down right now.')
    expect(within(confirm).getByRole('button', { name: 'Clear conversation' })).toBeEnabled()
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(messages()).toHaveLength(2)
    expect((await assistantApi.history()).items).toHaveLength(2)
  })

  it('pre-fills the question without sending it, with the cursor at the end', async () => {
    await signInAsDemo()
    const { dialog, textbox } = renderPanel({ prefill: 'About my plan: ' })
    await within(dialog()).findByRole('button', { name: SUGGESTED_QUESTIONS[0] })

    const box = textbox()
    expect(box).toHaveValue('About my plan: ')
    await waitFor(() => expect(box).toHaveFocus())
    expect((box as HTMLTextAreaElement).selectionStart).toBe('About my plan: '.length)
    expect((box as HTMLTextAreaElement).selectionEnd).toBe('About my plan: '.length)
    expect(within(dialog()).queryByRole('list', { name: 'Messages' })).not.toBeInTheDocument()
    expect((await assistantApi.history()).items).toHaveLength(0)
  })

  it('keeps an unsent question across close and reopen, and a prefill replaces it', async () => {
    await signInAsDemo()
    const { user } = renderWithProviders(<Harness />)

    await user.click(screen.getByRole('button', { name: 'Open' }))
    const box = await screen.findByRole('textbox', { name: 'Your question' })
    await waitFor(() => expect(box).toHaveFocus())
    await user.type(box, 'Half-written question')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Open' }))
    const reopened = await screen.findByRole('textbox', { name: 'Your question' })
    expect(reopened).toHaveValue('Half-written question')
    await waitFor(() => expect(reopened).toHaveFocus())

    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await user.click(screen.getByRole('button', { name: 'Open with a prefill' }))
    const prefilled = await screen.findByRole('textbox', { name: 'Your question' })
    expect(prefilled).toHaveValue('About my plan: ')
    await waitFor(() => expect(prefilled).toHaveFocus())
    expect((await assistantApi.history()).items).toHaveLength(0)
  })

  it('closes from the close button', async () => {
    await signInAsDemo()
    const onOpenChange = vi.fn()
    const { user, dialog } = renderPanel({ onOpenChange })
    await user.click(within(dialog()).getByRole('button', { name: 'Close assistant' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })
})
