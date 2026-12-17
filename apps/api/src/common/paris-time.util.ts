/** The time zone every period and every "day" of the cooperative is read in. */
export const COOPERATIVE_TIME_ZONE = 'Europe/Paris'

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

const parisParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: COOPERATIVE_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

function formatDay({ year, month, day }: Record<string, string>): string {
  return `${year}-${month}-${day}`
}

function readParisParts(instant: Date): Record<string, string> {
  const parts: Record<string, string> = {}
  for (const part of parisParts.formatToParts(instant)) parts[part.type] = part.value
  return parts
}

/** True for a real calendar day written `YYYY-MM-DD`. `2026-02-30` is not one. */
export function isCalendarDay(value: string): boolean {
  const match = DAY_PATTERN.exec(value)
  if (!match) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

export function toParisDay(instant: Date): string {
  return formatDay(readParisParts(instant))
}

/**
 * The instant of Paris midnight at the start of a calendar day. Paris changes its clock at 02:00
 * or 03:00, never at midnight, so every Paris midnight exists once and only once: the candidate
 * is the UTC midnight of the day shifted by one or two hours, and the right one reads 00:00 back.
 */
export function startOfParisDay(day: string): Date {
  if (!isCalendarDay(day)) throw new RangeError(`Not a calendar day: ${day}`)
  const utcMidnight = Date.parse(`${day}T00:00:00Z`)
  for (const offsetHours of [1, 2]) {
    const candidate = new Date(utcMidnight - offsetHours * 3_600_000)
    const parts = readParisParts(candidate)
    if (formatDay(parts) === day && parts.hour === '00') {
      return candidate
    }
  }
  throw new RangeError(`No Paris midnight found for ${day}`)
}

/**
 * The instant the Paris clock reads `hour`:00 on `day`. In the spring gap (02:00 does not exist)
 * it returns 03:00; in the autumn overlap (02:00 happens twice) the first one.
 */
export function parisInstantAt(day: string, hour: number): Date {
  if (!isCalendarDay(day)) throw new RangeError(`Not a calendar day: ${day}`)
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new RangeError(`Not an hour of the day: ${hour}`)
  }
  const utcHour = Date.parse(`${day}T00:00:00Z`) + hour * 3_600_000
  for (const offsetHours of [2, 1]) {
    const candidate = new Date(utcHour - offsetHours * 3_600_000)
    const parts = readParisParts(candidate)
    if (formatDay(parts) === day && Number(parts.hour) === hour && parts.minute === '00') {
      return candidate
    }
  }
  // The spring gap: the hour was skipped, so the clock reads the next hour.
  if (hour === 23) throw new RangeError(`No Paris instant found for ${day} ${hour}:00`)
  return parisInstantAt(day, hour + 1)
}

const FRENCH_PARIS_DAY = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: COOPERATIVE_TIME_ZONE,
})

/** "4 décembre 2026": the Paris calendar day of an instant, written in French. */
export function formatParisDayInFrench(instant: Date): string {
  return FRENCH_PARIS_DAY.format(instant)
}

const FRENCH_PARIS_WEEKDAY_DAY = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: COOPERATIVE_TIME_ZONE,
})

const FRENCH_PARIS_TIME = new Intl.DateTimeFormat('fr-FR', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: COOPERATIVE_TIME_ZONE,
})

/**
 * "vendredi 18 décembre 2026, de 09:00 à 12:00": the day and the times of a slot in Paris time.
 * A slot that crosses midnight gives both days.
 */
export function formatParisRangeInFrench(startsAt: Date, endsAt: Date): string {
  const startDay = FRENCH_PARIS_WEEKDAY_DAY.format(startsAt)
  const endDay = FRENCH_PARIS_WEEKDAY_DAY.format(endsAt)
  const startTime = FRENCH_PARIS_TIME.format(startsAt)
  const endTime = FRENCH_PARIS_TIME.format(endsAt)
  if (startDay === endDay) return `${startDay}, de ${startTime} à ${endTime}`
  return `du ${startDay} à ${startTime} au ${endDay} à ${endTime}`
}

/** The Paris calendar year of an instant: 2026-12-31T23:30:00Z is 2027. */
export function parisYear(instant: Date): number {
  return Number(readParisParts(instant).year)
}
