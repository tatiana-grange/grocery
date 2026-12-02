import type { EntityManager, MikroORM } from '@mikro-orm/core'
import { afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest'
import { cleanupTestOrm, createTestOrm } from '../../../test/helpers/test-db.helper'
import { SupplierOrder } from '../../purchasing/entities/supplier-order.entity'
import { createSupplierData } from '../catalog.factory'
import type { Supplier } from '../entities/supplier.entity'
import { PickupDayService } from '../pickup-day.service'

/**
 * The pickup day of suppliers, against a real database, called with fixed instants. The base
 * rule: every Friday, sent Wednesday at 8:00 Paris. On Monday 30 November 2026 the next
 * distribution is Friday 4 December.
 */
describe('PickupDayService.findPickupDays', () => {
  const NOW = new Date('2026-11-30T10:00:00Z')

  let orm: MikroORM
  let em: EntityManager
  let service: PickupDayService
  let supplier: Supplier

  async function scheduled(
    name: string,
    rule: Partial<Supplier> = {},
    enabled = true,
  ): Promise<Supplier> {
    const created = await createSupplierData(em, { name })
    created.scheduleEnabled = enabled
    created.scheduleFrequency = 'weekly'
    created.scheduleWeekParity = 'every'
    created.scheduleDistributionWeekday = 5
    created.scheduleSendingWeekday = 3
    created.scheduleSendingHour = 8
    Object.assign(created, rule)
    await em.flush()
    return created
  }

  async function seedOrder(target: Supplier, sentAt?: Date) {
    const order = new SupplierOrder()
    order.supplier = target
    order.status = sentAt ? 'sent' : 'draft'
    if (sentAt) order.sentAt = sentAt
    await em.persist(order).flush()
  }

  const find = (ids: string[]) => service.findPickupDays(ids, NOW)

  beforeEach(async () => {
    orm = (await createTestOrm(inject('pgConfig'))).orm
    em = orm.em.fork()
    service = new PickupDayService(orm.em.fork())
    supplier = await scheduled('Ferme des Prés')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await cleanupTestOrm(orm)
  })

  it('order-already-gone-moves-on: an order of the supplier sent on Friday 27 November moves the pickup from 4 to 11 December', async () => {
    expect((await find([supplier.id])).get(supplier.id)).toBe('2026-12-04')

    await seedOrder(supplier, new Date('2026-11-27T09:00:00Z'))

    expect((await find([supplier.id])).get(supplier.id)).toBe('2026-12-11')
  })

  it('no sent order gives the next distribution', async () => {
    expect((await find([supplier.id])).get(supplier.id)).toBe('2026-12-04')
  })

  it('an order sent on Thursday 26 November, before the window, gives 4 December', async () => {
    await seedOrder(supplier, new Date('2026-11-26T10:00:00Z'))

    expect((await find([supplier.id])).get(supplier.id)).toBe('2026-12-04')
  })

  it('a draft order, with no sentAt, does not count', async () => {
    await seedOrder(supplier)

    expect((await find([supplier.id])).get(supplier.id)).toBe('2026-12-04')
  })

  it('only the latest sent order counts, whatever the older ones', async () => {
    await seedOrder(supplier, new Date('2026-10-01T09:00:00Z'))
    await seedOrder(supplier, new Date('2026-11-28T09:00:00Z'))

    expect((await find([supplier.id])).get(supplier.id)).toBe('2026-12-11')
  })

  it('no-schedule-no-date: a supplier whose schedule is off, or has none, is absent', async () => {
    const off = await scheduled('Rythme coupé', {}, false)
    const none = await createSupplierData(em, { name: 'Sans rythme' })

    const days = await find([off.id, none.id])

    expect(days.has(off.id)).toBe(false)
    expect(days.has(none.id)).toBe(false)
  })

  it('two suppliers with different rules each get their day', async () => {
    const monthly = await scheduled('Moulin', {
      scheduleFrequency: 'monthly',
      scheduleWeekParity: undefined,
      scheduleMonthWeek: 'first',
    })
    await seedOrder(supplier, new Date('2026-11-27T09:00:00Z'))

    const days = await find([supplier.id, monthly.id])

    expect(days.get(supplier.id)).toBe('2026-12-11')
    expect(days.get(monthly.id)).toBe('2026-12-04')
  })

  it('an empty id list gives an empty map and runs no query', async () => {
    const execute = vi.spyOn(orm.em.getConnection(), 'execute')

    expect((await find([])).size).toBe(0)
    expect(execute).not.toHaveBeenCalled()
  })
})
