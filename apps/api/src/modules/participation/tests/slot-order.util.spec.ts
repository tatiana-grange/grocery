import { describe, expect, it } from 'vitest'
import { parisInstantAt } from '../../../common/paris-time.util'
import {
  findOrdersOfSlot,
  findSlotsOfOrder,
  type SupplierRhythm,
  type SupplierSlotFacts,
} from '../slot-order.util'

/** Dates of December 2026: the 4th, 11th, 18th and 25th are Fridays, the 16th is a Wednesday. */
const at = (day: string, hour: number): Date => parisInstantAt(`2026-12-${day}`, hour)

const noRhythm: SupplierRhythm = { scheduleEnabled: false }
const everyFriday: SupplierRhythm = {
  scheduleEnabled: true,
  scheduleFrequency: 'weekly',
  scheduleWeekParity: 'every',
  scheduleDistributionWeekday: 5,
  scheduleSendingWeekday: 3,
  scheduleSendingHour: 8,
}
const incompleteRhythm: SupplierRhythm = {
  scheduleEnabled: true,
  scheduleFrequency: 'weekly',
  scheduleDistributionWeekday: 5,
}

function slot(id: string, startsAt: Date, cancelledAt?: Date): SupplierSlotFacts {
  return { id, startsAt, cancelledAt }
}

const idsOf = (slots: readonly SupplierSlotFacts[]) => slots.map((found) => found.id)

describe('findSlotsOfOrder', () => {
  it('next-slot-day: slots on 18 and 25 December, an order sent on 16 December goes to the 18 December slot only', () => {
    const slots = [slot('on-25', at('25', 10)), slot('on-18', at('18', 10))]

    const actualSlots = findSlotsOfOrder({
      sentAt: at('16', 8),
      supplier: noRhythm,
      slots,
    })

    expect(idsOf(actualSlots)).toEqual(['on-18'])
  })

  it('gives the order to every slot of the day, whatever their hour', () => {
    const slots = [
      slot('morning', at('18', 9)),
      slot('afternoon', at('18', 15)),
      slot('next-week', at('25', 9)),
    ]

    const actualSlots = findSlotsOfOrder({ sentAt: at('16', 8), supplier: noRhythm, slots })

    expect(idsOf(actualSlots)).toEqual(['morning', 'afternoon'])
  })

  it('cancelled-or-started-skipped: a slot earlier on the day of the send is out, a later one is in', () => {
    const slots = [slot('earlier', at('18', 8)), slot('later', at('18', 14))]

    const actualSlots = findSlotsOfOrder({ sentAt: at('18', 10), supplier: noRhythm, slots })

    expect(idsOf(actualSlots)).toEqual(['later'])
  })

  it('cancelled-or-started-skipped: a slot that starts at the very moment of the send is out', () => {
    const slots = [slot('same-moment', at('18', 10)), slot('week-after', at('25', 10))]

    const actualSlots = findSlotsOfOrder({ sentAt: at('18', 10), supplier: noRhythm, slots })

    expect(idsOf(actualSlots)).toEqual(['week-after'])
  })

  it('cancelled-or-started-skipped: a cancelled slot never gets the order, the next day does', () => {
    const slots = [slot('cancelled', at('18', 10), at('10', 9)), slot('live', at('25', 10))]

    const actualSlots = findSlotsOfOrder({ sentAt: at('16', 8), supplier: noRhythm, slots })

    expect(idsOf(actualSlots)).toEqual(['live'])
  })

  it('returns nothing when no slot starts after the send', () => {
    const slots = [slot('past', at('10', 10))]

    expect(findSlotsOfOrder({ sentAt: at('16', 8), supplier: noRhythm, slots })).toEqual([])
    expect(findSlotsOfOrder({ sentAt: at('16', 8), supplier: noRhythm, slots: [] })).toEqual([])
  })

  describe('with the rhythm on (distribution every Friday)', () => {
    it('bounded-by-distribution: a slot on the distribution day gets the order sent on 16 December', () => {
      const slots = [slot('on-18', at('18', 10))]

      const actualSlots = findSlotsOfOrder({ sentAt: at('16', 8), supplier: everyFriday, slots })

      expect(idsOf(actualSlots)).toEqual(['on-18'])
    })

    it('bounded-by-distribution: a slot only on 25 December gets nothing', () => {
      const slots = [slot('on-25', at('25', 10))]

      const actualSlots = findSlotsOfOrder({ sentAt: at('16', 8), supplier: everyFriday, slots })

      expect(actualSlots).toEqual([])
    })

    it('takes a slot before the distribution day as well', () => {
      const slots = [slot('on-17', at('17', 10)), slot('on-18', at('18', 10))]

      const actualSlots = findSlotsOfOrder({ sentAt: at('16', 8), supplier: everyFriday, slots })

      expect(idsOf(actualSlots)).toEqual(['on-17'])
    })

    it('a send on a distribution day counts for the next distribution', () => {
      const sentAt = at('18', 9)

      const onNextDistribution = findSlotsOfOrder({
        sentAt,
        supplier: everyFriday,
        slots: [slot('on-25', at('25', 10))],
      })
      const afterNextDistribution = findSlotsOfOrder({
        sentAt,
        supplier: everyFriday,
        slots: [slot('on-26', at('26', 10))],
      })

      expect(idsOf(onNextDistribution)).toEqual(['on-25'])
      expect(afterNextDistribution).toEqual([])
    })
  })

  describe('with no usable rhythm', () => {
    it('no-rhythm-no-bound: rhythm off, the next slot day gets the order however far it is', () => {
      const slots = [slot('far', new Date('2027-03-12T10:00:00Z'))]

      const actualSlots = findSlotsOfOrder({ sentAt: at('16', 8), supplier: noRhythm, slots })

      expect(idsOf(actualSlots)).toEqual(['far'])
    })

    it('no-rhythm-no-bound: a rhythm that is on but incomplete sets no bound either', () => {
      const slots = [slot('far', new Date('2027-03-12T10:00:00Z'))]

      const actualSlots = findSlotsOfOrder({
        sentAt: at('16', 8),
        supplier: incompleteRhythm,
        slots,
      })

      expect(idsOf(actualSlots)).toEqual(['far'])
    })

    it('keeps the columns of an off rhythm out of the way', () => {
      const slots = [slot('on-25', at('25', 10))]

      const actualSlots = findSlotsOfOrder({
        sentAt: at('16', 8),
        supplier: { ...everyFriday, scheduleEnabled: false },
        slots,
      })

      expect(idsOf(actualSlots)).toEqual(['on-25'])
    })
  })

  describe('the Paris day boundary', () => {
    it('a slot at 00:30 Paris belongs to the new day, not the one before', () => {
      const justAfterMidnight = new Date('2026-12-17T23:30:00Z')
      const justBeforeMidnight = new Date('2026-12-17T22:30:00Z')

      const lateOnTheSeventeenth = findSlotsOfOrder({
        sentAt: at('16', 8),
        supplier: noRhythm,
        slots: [slot('before', justBeforeMidnight), slot('after', justAfterMidnight)],
      })
      const onTheEighteenth = findSlotsOfOrder({
        sentAt: at('16', 8),
        supplier: noRhythm,
        slots: [slot('after', justAfterMidnight), slot('afternoon', at('18', 15))],
      })

      expect(idsOf(lateOnTheSeventeenth)).toEqual(['before'])
      expect(idsOf(onTheEighteenth)).toEqual(['after', 'afternoon'])
    })

    it('a slot at 00:30 Paris on the distribution day is inside the bound', () => {
      const slots = [slot('after-midnight', new Date('2026-12-17T23:30:00Z'))]

      const actualSlots = findSlotsOfOrder({ sentAt: at('16', 8), supplier: everyFriday, slots })

      expect(idsOf(actualSlots)).toEqual(['after-midnight'])
    })
  })
})

describe('findOrdersOfSlot', () => {
  const slots = [
    slot('on-04', at('04', 10)),
    slot('on-11', at('11', 10)),
    slot('on-18', at('18', 10)),
    slot('on-25', at('25', 10)),
  ]
  const order = (name: string, sentAt: Date | null) => ({ name, sentAt })
  const namesOf = (orders: { name: string }[]) => orders.map((found) => found.name)

  it('reads the rule the other way: the orders of the 18 December slot, among several weeks of orders', () => {
    const orders = [
      order('sent-02', at('02', 8)),
      order('sent-09', at('09', 8)),
      order('sent-11-noon', at('11', 12)),
      order('sent-16', at('16', 8)),
      order('sent-23', at('23', 8)),
    ]

    const actualOrders = findOrdersOfSlot({
      slotId: 'on-18',
      supplier: everyFriday,
      slots,
      orders,
    })

    expect(namesOf(actualOrders)).toEqual(['sent-11-noon', 'sent-16'])
  })

  it('gives the other slots their own orders', () => {
    const orders = [order('sent-02', at('02', 8)), order('sent-23', at('23', 8))]

    expect(
      namesOf(findOrdersOfSlot({ slotId: 'on-04', supplier: everyFriday, slots, orders })),
    ).toEqual(['sent-02'])
    expect(
      namesOf(findOrdersOfSlot({ slotId: 'on-25', supplier: everyFriday, slots, orders })),
    ).toEqual(['sent-23'])
  })

  it('no-rhythm-no-bound: with no rhythm, every earlier order that no earlier slot took belongs to the slot', () => {
    const orders = [order('sent-02', at('02', 8)), order('sent-09', at('09', 8))]
    const twoSlots = [slot('on-18', at('18', 10)), slot('on-25', at('25', 10))]

    expect(
      namesOf(findOrdersOfSlot({ slotId: 'on-18', supplier: noRhythm, slots: twoSlots, orders })),
    ).toEqual(['sent-02', 'sent-09'])
    expect(
      findOrdersOfSlot({ slotId: 'on-25', supplier: noRhythm, slots: twoSlots, orders }),
    ).toEqual([])
  })

  it('bounded-by-distribution: an order that left too early for the slot is not its order', () => {
    const orders = [order('sent-02', at('02', 8))]

    const actualOrders = findOrdersOfSlot({
      slotId: 'on-18',
      supplier: everyFriday,
      slots,
      orders,
    })

    expect(actualOrders).toEqual([])
  })

  it('cancelled-or-started-skipped: an order sent after the slot started is not its order', () => {
    const orders = [order('sent-after-start', at('18', 12))]

    const actualOrders = findOrdersOfSlot({
      slotId: 'on-18',
      supplier: noRhythm,
      slots,
      orders,
    })

    expect(actualOrders).toEqual([])
  })

  it('a cancelled slot has no order', () => {
    const withCancelled = [slot('on-18', at('18', 10), at('10', 9)), slot('on-25', at('25', 10))]
    const orders = [order('sent-16', at('16', 8))]

    expect(
      findOrdersOfSlot({ slotId: 'on-18', supplier: noRhythm, slots: withCancelled, orders }),
    ).toEqual([])
    expect(
      namesOf(
        findOrdersOfSlot({ slotId: 'on-25', supplier: noRhythm, slots: withCancelled, orders }),
      ),
    ).toEqual(['sent-16'])
  })

  it('two slots on the same day both own the order', () => {
    const sameDay = [slot('morning', at('18', 9)), slot('afternoon', at('18', 15))]
    const orders = [order('sent-16', at('16', 8))]

    for (const slotId of ['morning', 'afternoon']) {
      expect(
        namesOf(findOrdersOfSlot({ slotId, supplier: noRhythm, slots: sameDay, orders })),
      ).toEqual(['sent-16'])
    }
  })

  it('ignores an order that has not been sent, and an unknown slot', () => {
    const orders = [order('draft', null), order('sent-16', at('16', 8))]

    expect(
      namesOf(findOrdersOfSlot({ slotId: 'on-18', supplier: noRhythm, slots, orders })),
    ).toEqual(['sent-16'])
    expect(findOrdersOfSlot({ slotId: 'unknown', supplier: noRhythm, slots, orders })).toEqual([])
  })
})
