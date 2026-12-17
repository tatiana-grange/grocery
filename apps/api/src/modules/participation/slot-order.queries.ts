import type { EntityManager } from '@mikro-orm/core'
import { SupplierOrder } from '../purchasing/entities/supplier-order.entity'
import { Slot } from './entities/slot.entity'
import { findOrdersOfSlot, findSlotsOfOrder } from './slot-order.util'

/**
 * The slots a sent order belongs to, with their sign-ups, members and users. A fresh read: it
 * never uses the identity map, so a sign-up that committed a moment ago is seen. The order must
 * have `supplier` loaded.
 */
export async function loadSlotsOfOrder(em: EntityManager, order: SupplierOrder): Promise<Slot[]> {
  const { sentAt, supplier } = order
  if (!sentAt) return []

  const candidates = await em.find(
    Slot,
    { supplier: supplier.id, cancelledAt: null, startsAt: { $gt: sentAt } },
    { disableIdentityMap: true },
  )
  const slotIds = findSlotsOfOrder({ sentAt, supplier, slots: candidates }).map((slot) => slot.id)
  if (slotIds.length === 0) return []

  return em.find(
    Slot,
    { id: { $in: slotIds } },
    {
      populate: ['signups', 'signups.member', 'signups.member.user'],
      orderBy: { startsAt: 'asc' },
      disableIdentityMap: true,
    },
  )
}

/**
 * The orders that left and belong to the slot, oldest first, whatever their status: the lock
 * reads them all, the mail only those still `sent`. A fresh read that keeps the open
 * transaction, so `updateSlot` can call it inside its own. No supplier, or a cancelled slot,
 * gives an empty list. After the slot's own facts, it takes two queries at most: the supplier's
 * orders sent before the slot starts, then the supplier's live slots between the oldest of them
 * and this one. Later slots cannot change the answer.
 */
export async function loadOrdersOfSlot(
  em: EntityManager,
  slotId: string,
): Promise<SupplierOrder[]> {
  const slot = await em.findOne(
    Slot,
    { id: slotId },
    { populate: ['supplier'], strategy: 'joined', disableIdentityMap: true },
  )
  if (!slot?.supplier || slot.cancelledAt) return []
  const { supplier } = slot

  const orders = await em.find(
    SupplierOrder,
    { supplier: supplier.id, sentAt: { $ne: null, $lt: slot.startsAt } },
    { orderBy: { sentAt: 'asc', id: 'asc' }, disableIdentityMap: true },
  )
  if (orders.length === 0) return []

  const slots = await em.find(
    Slot,
    {
      supplier: supplier.id,
      cancelledAt: null,
      startsAt: { $gt: orders[0].sentAt, $lte: slot.startsAt },
    },
    { disableIdentityMap: true },
  )
  return findOrdersOfSlot({ slotId, supplier, slots, orders })
}
