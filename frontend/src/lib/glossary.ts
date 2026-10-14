/**
 * Plain-language definitions for financial jargon (Scope NFR13: explaining jargon inline is
 * a core value prop). Used by <Term>. Keep each definition to one or two short sentences,
 * written for someone with no finance background.
 */
export const GLOSSARY = {
  'net worth': 'Everything you own (cash, investments) minus everything you owe (credit cards, loans).',
  'available balance':
    'Money you can spend right now. It can be lower than your current balance while purchases are still pending.',
  'current balance': 'Your account balance including pending transactions.',
  allocation:
    'How your investments are split between types such as stocks, bonds, and cash. It drives both risk and growth.',
  'asset class': 'A group of similar investments. Stocks, bonds, and cash are the three most common.',
  'risk tolerance':
    'How comfortable you are with your investments going up and down in value in exchange for possibly higher growth.',
  'emergency fund': 'Savings set aside for surprises such as a car repair or job loss, usually 3–6 months of expenses.',
  'savings rate': 'The share of your income that you keep instead of spending.',
  'cash flow': 'Money coming in (income) compared with money going out (spending) over a period.',
  'cost basis': 'What you originally paid for an investment. Gains and losses are measured against it.',
  'unrealized gain':
    'How much an investment has gone up or down since you bought it. It only becomes real when you sell.',
  diversification:
    'Spreading money across many investments so one bad performer does not sink everything.',
  'last-known-good':
    'The most recent data we successfully received from your bank. We show it, with its timestamp, when a fresh update fails.',
  'read-only access':
    'We can see balances and transactions but can never move money, pay bills, or place trades.',
} as const

export type GlossaryTerm = keyof typeof GLOSSARY
