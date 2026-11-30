const PARIS = 'Europe/Paris'

/**
 * The Paris calendar day a composition was written, in the reader's language: "2 décembre".
 * The year is added when it is not the current Paris year ("2 décembre 2025"), so a very old
 * composition cannot pass for this week's.
 */
export function formatCompositionDay(
  writtenAt: Date | string,
  locale: string,
  now: Date = new Date(),
): string {
  const written = new Date(writtenAt)
  const yearOf = (date: Date) =>
    new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: PARIS }).format(date)
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    ...(yearOf(written) === yearOf(now) ? {} : { year: 'numeric' as const }),
    timeZone: PARIS,
  }).format(written)
}
