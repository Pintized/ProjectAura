/** "Jordan Rivera" → "Jordan". Null when there is no usable name. */
export function firstName(displayName: string | null | undefined): string | null {
  const first = displayName?.trim().split(/\s+/)[0]
  return first ? first : null
}

export function timeOfDay(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning'
  if (hour >= 12 && hour < 17) return 'Good afternoon'
  return 'Good evening'
}

/** Dashboard h1: "Good morning, Jordan" (or just "Good morning"). */
export function greeting(displayName: string | null | undefined, now: Date = new Date()): string {
  const name = firstName(displayName)
  const hello = timeOfDay(now.getHours())
  return name ? `${hello}, ${name}` : hello
}
