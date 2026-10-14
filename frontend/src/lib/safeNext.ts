/** Control characters (C0 and DEL) and backslashes, which the URL parser drops or reads as '/'. */
function isUnsafeChar(char: string): boolean {
  const code = char.charCodeAt(0)
  return code < 0x20 || code === 0x7f || char === '\\'
}

/**
 * Only allow same-app relative paths as post-login redirects (prevents open redirects).
 *
 * Prefix checks alone aren't enough: the URL parser drops tabs and newlines, so '/\t/evil.example'
 * becomes '//evil.example', which is another site. Reject those characters outright, then resolve
 * the path the way the browser will and require the same origin.
 *
 * The normalized path is checked too. Resolving collapses dot segments, so '/.//evil.example' (or
 * '/..//', '/%2e//') is a same-origin URL whose path is '//evil.example', and that string on its
 * own is protocol-relative: another site once it reaches navigate() or the address bar.
 */
export function safeNext(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next || !next.startsWith('/') || Array.from(next).some(isUnsafeChar)) return fallback
  try {
    const origin = window.location.origin
    const url = new URL(next, origin)
    const path = url.pathname + url.search + url.hash
    return url.origin === origin && !path.startsWith('//') ? path : fallback
  } catch {
    return fallback
  }
}
