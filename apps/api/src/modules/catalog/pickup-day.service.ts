import { EntityManager, raw } from '@mikro-orm/core'
import type { SqlEntityManager } from '@mikro-orm/postgresql'
import { Injectable } from '@nestjs/common'
import { SupplierOrder } from '../purchasing/entities/supplier-order.entity'
import { Supplier } from './entities/supplier.entity'
import { readOrderScheduleRule, supplierPickupDay } from './order-schedule.util'

/**
 * The day a pre-order placed now is picked up, for the shop. One date per supplier.
 *
 * It reads the purchasing entity `SupplierOrder` on purpose. Whether the supplier's order of the
 * next distribution has already left is a purchasing fact (`sentAt`), and the date moves on once
 * it has. The catalog does not import `PurchasingModule` or any purchasing service: only this
 * entity class, the way inventory reads `ReceptionLine`. So the Nest modules still point one way
 * and no import cycle appears at run time. The "already sent" boundary is the run's own,
 * `alreadySentSince`, shared through `order-schedule.util.ts` and not copied.
 */
@Injectable()
export class PickupDayService {
  constructor(private readonly em: EntityManager) {}

  /**
   * The pickup day of each supplier whose schedule is on, keyed by supplier id. Suppliers with
   * no day are absent. At most two queries, whatever the number of ids.
   */
  async findPickupDays(supplierIds: readonly string[], now: Date): Promise<Map<string, string>> {
    const days = new Map<string, string>()
    const ids = [...new Set(supplierIds)]
    if (ids.length === 0) return days

    const suppliers = (
      await this.em.find(
        Supplier,
        { id: { $in: ids }, scheduleEnabled: true, archivedAt: null },
        {
          fields: [
            'id',
            'scheduleEnabled',
            'scheduleFrequency',
            'scheduleWeekParity',
            'scheduleMonthWeek',
            'scheduleDistributionWeekday',
            'scheduleSendingWeekday',
            'scheduleSendingHour',
          ],
        },
      )
    ).filter((supplier) => readOrderScheduleRule(supplier) !== null)
    if (suppliers.length === 0) return days

    const lastSentBySupplier = await this.findLastSentAt(suppliers.map((supplier) => supplier.id))
    for (const supplier of suppliers) {
      const day = supplierPickupDay({
        supplier,
        now,
        lastSentAt: lastSentBySupplier.get(supplier.id) ?? null,
      })
      if (day) days.set(supplier.id, day)
    }
    return days
  }

  /** One grouped query: the latest `sentAt` of each supplier that has a sent order. */
  private async findLastSentAt(supplierIds: string[]): Promise<Map<string, Date>> {
    const rows = await (this.em as SqlEntityManager)
      .createQueryBuilder(SupplierOrder, 'so')
      .select(['so.supplier', raw('max(so."sentAt") as "lastSentAt"')])
      .where({ supplier: { $in: supplierIds }, sentAt: { $ne: null } })
      .groupBy('so.supplier')
      .execute<{ supplier: string; lastSentAt: Date | string }[]>()
    return new Map(rows.map((row) => [row.supplier, new Date(row.lastSentAt)]))
  }
}
