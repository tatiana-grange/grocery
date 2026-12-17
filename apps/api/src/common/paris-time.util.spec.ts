import { describe, expect, it } from 'vitest'
import { formatParisRangeInFrench, parisInstantAt, parisYear } from './paris-time.util'

describe('parisInstantAt', () => {
  it('reads a winter hour as one hour before UTC', () => {
    expect(parisInstantAt('2026-12-02', 8).toISOString()).toBe('2026-12-02T07:00:00.000Z')
  })

  it('reads a summer hour as two hours before UTC', () => {
    expect(parisInstantAt('2026-07-14', 8).toISOString()).toBe('2026-07-14T06:00:00.000Z')
  })

  it('spring change, last Sunday of March 2026: 02:00 does not exist, the result is 03:00', () => {
    expect(parisInstantAt('2026-03-29', 2).toISOString()).toBe('2026-03-29T01:00:00.000Z')
  })

  it('autumn change, last Sunday of October 2026: 02:00 happens twice, the result is the first', () => {
    expect(parisInstantAt('2026-10-25', 2).toISOString()).toBe('2026-10-25T00:00:00.000Z')
  })

  it('the hours around the changes are unaffected', () => {
    expect(parisInstantAt('2026-03-29', 4).toISOString()).toBe('2026-03-29T02:00:00.000Z')
    expect(parisInstantAt('2026-10-25', 3).toISOString()).toBe('2026-10-25T02:00:00.000Z')
  })
})

describe('parisYear', () => {
  it('reads the Paris calendar year, not the UTC one, around New Year', () => {
    expect(parisYear(new Date('2026-12-31T22:59:59Z'))).toBe(2026)
    expect(parisYear(new Date('2026-12-31T23:00:00Z'))).toBe(2027)
    expect(parisYear(new Date('2027-01-01T00:30:00Z'))).toBe(2027)
  })
})

describe('formatParisRangeInFrench', () => {
  it('writes the day and the times of a winter slot in Paris time', () => {
    const actualText = formatParisRangeInFrench(
      new Date('2026-12-18T08:00:00Z'),
      new Date('2026-12-18T11:00:00Z'),
    )

    expect(actualText).toBe('vendredi 18 décembre 2026, de 09:00 à 12:00')
  })

  it('writes a summer slot two hours ahead of UTC', () => {
    const actualText = formatParisRangeInFrench(
      new Date('2026-07-17T07:00:00Z'),
      new Date('2026-07-17T10:30:00Z'),
    )

    expect(actualText).toBe('vendredi 17 juillet 2026, de 09:00 à 12:30')
  })

  it('gives both days when the slot crosses midnight', () => {
    const actualText = formatParisRangeInFrench(
      new Date('2026-12-18T21:00:00Z'),
      new Date('2026-12-19T01:00:00Z'),
    )

    expect(actualText).toBe(
      'du vendredi 18 décembre 2026 à 22:00 au samedi 19 décembre 2026 à 02:00',
    )
  })

  it('reads the day in Paris, not in UTC, when the slot starts after 23:00 UTC', () => {
    const actualText = formatParisRangeInFrench(
      new Date('2026-12-17T23:30:00Z'),
      new Date('2026-12-18T02:00:00Z'),
    )

    expect(actualText).toBe('vendredi 18 décembre 2026, de 00:30 à 03:00')
  })
})
