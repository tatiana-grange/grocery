import { toParisDay } from '../../common/paris-time.util'
import {
  nextDistribution,
  readOrderScheduleRule,
  type SupplierScheduleColumns,
} from '../catalog/order-schedule.util'

/** What the rule reads of a slot. */
export interface SupplierSlotFacts {
  id: string
  startsAt: Date
  cancelledAt?: Date | null
}

/** The supplier's rhythm: the columns the rule is read from, and whether it is switched on. */
export type SupplierRhythm = SupplierScheduleColumns & { scheduleEnabled: boolean }

/**
 * The live slots of the first Paris day that has one starting after the send, within the bound.
 * The bound is the distribution day of the first distribution that starts after the send, and it
 * only exists when the rhythm is on and complete. Never reads the current time.
 */
export function findSlotsOfOrder<S extends SupplierSlotFacts>(input: {
  sentAt: Date
  supplier: SupplierRhythm
  slots: readonly S[]
}): S[] {
  const { sentAt, supplier, slots } = input
  const rule = supplier.scheduleEnabled ? readOrderScheduleRule(supplier) : null
  const lastDay = rule ? nextDistribution(rule, sentAt).distributionDay : null

  const candidates = slots
    .filter((slot) => !slot.cancelledAt && slot.startsAt > sentAt)
    .map((slot) => ({ slot, day: toParisDay(slot.startsAt) }))
    .filter(({ day }) => lastDay === null || day <= lastDay)
    .sort((a, b) => a.slot.startsAt.getTime() - b.slot.startsAt.getTime())
  if (candidates.length === 0) return []

  const firstDay = candidates[0].day
  return candidates.filter(({ day }) => day === firstDay).map(({ slot }) => slot)
}

/** The sent orders that belong to the slot: the same rule, read the other way. */
export function findOrdersOfSlot<O extends { sentAt?: Date | null }>(input: {
  slotId: string
  supplier: SupplierRhythm
  slots: readonly SupplierSlotFacts[]
  orders: readonly O[]
}): O[] {
  const { slotId, supplier, slots, orders } = input
  return orders.filter(({ sentAt }) => {
    if (!sentAt) return false
    return findSlotsOfOrder({ sentAt, supplier, slots }).some((slot) => slot.id === slotId)
  })
}
