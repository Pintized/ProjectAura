/** Product-wide constants shared by features. Business thresholds come from the SRS. */

/** UC-BUD-01 step 3: alert when category spending reaches 95% of its monthly budget. */
export const BUDGET_ALERT_THRESHOLD = 0.95

/** Charter 1.4 / BR-002: the app is read-only. Shown in the UI wherever money could seem to move. */
export const READ_ONLY_NOTICE = 'Aura Economics is read-only. It never moves money or places trades.'

/** Scope doc §7 / FR14: shown on every AI-generated output. */
export const AI_DISCLAIMER =
  'This is an AI-generated educational summary, not licensed financial advice.'

export const APP_NAME = 'Aura Economics'
