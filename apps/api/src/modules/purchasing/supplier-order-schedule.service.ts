import { EntityManager, LockMode } from '@mikro-orm/core'
import { EnsureRequestContext } from '@mikro-orm/decorators/legacy'
import { Injectable, Logger } from '@nestjs/common'
import { describeError } from '../../common/error.util'
import { Supplier } from '../catalog/entities/supplier.entity'
import {
  alreadySentSince,
  findDueDistributions,
  readOrderScheduleRule,
  type OrderScheduleRule,
  type ScheduledDistribution,
} from '../catalog/order-schedule.util'
import { SupplierOrder } from './entities/supplier-order.entity'
import { PurchasingService } from './purchasing.service'
import {
  ORDER_MAIL_POPULATE,
  OrderMailError,
  type SendFailureReason,
  SupplierOrderMailService,
} from './supplier-order-mail.service'
import { SupplierOrderNoticeService } from './supplier-order-notice.service'
import { SlotOrderMailService } from '../participation/slot-order-mail.service'

export interface ScheduleRunOutcome {
  supplierId: string
  result:
    | 'not_due'
    | 'locked_elsewhere'
    | 'already_sent'
    | 'nothing_to_order'
    | 'sent'
    | 'partly_failed'
    | 'missed'
  distributionDay?: string
}

/** The admin mails of one supplier's pass. They leave after the transaction has committed. */
interface AfterCommit {
  summary?: { distributionDay: string; lineCount: number; orderCount: number }
  failures: { orderId: string; reason: SendFailureReason }[]
  missedDay?: string
  /** Orders marked sent in this pass: the members who collect them are mailed after the commit. */
  sentOrderIds: string[]
}

/**
 * The automatic run. Called with "now" on each tick of the job, and by the tests with fixed
 * instants. For each supplier whose schedule is on it handles each distribution at most once:
 * the distribution day is written on the supplier first, in the same transaction and under a
 * row lock, so a tick that comes again, or a second API process, finds it handled.
 */
@Injectable()
export class SupplierOrderScheduleService {
  private readonly logger = new Logger(SupplierOrderScheduleService.name)

  constructor(
    private readonly em: EntityManager,
    private readonly purchasing: PurchasingService,
    private readonly orderMail: SupplierOrderMailService,
    private readonly notices: SupplierOrderNoticeService,
    private readonly slotMails: SlotOrderMailService,
  ) {}

  /**
   * One pass over every supplier whose schedule is on. Never rejects: a supplier that throws
   * is logged and the pass goes on.
   */
  @EnsureRequestContext()
  async runDue(now: Date): Promise<ScheduleRunOutcome[]> {
    const outcomes: ScheduleRunOutcome[] = []
    let supplierIds: string[]
    try {
      const suppliers = await this.em.find(
        Supplier,
        { scheduleEnabled: true, archivedAt: null },
        { fields: ['id'], orderBy: { name: 'asc' } },
      )
      supplierIds = suppliers.map((supplier) => supplier.id)
    } catch (error) {
      this.logger.error(`Automatic run: could not list the suppliers: ${describeError(error)}`)
      return outcomes
    }

    for (const supplierId of supplierIds) {
      try {
        outcomes.push(await this.runSupplier(supplierId, now))
      } catch (error) {
        this.logger.error(
          `Automatic run failed for supplier ${supplierId}: ${describeError(error)}`,
        )
      }
    }
    return outcomes
  }

  private async runSupplier(supplierId: string, now: Date): Promise<ScheduleRunOutcome> {
    const after: AfterCommit = { failures: [], sentOrderIds: [] }
    let supplierName = ''

    const outcome = await this.em.transactional(async (em): Promise<ScheduleRunOutcome> => {
      const supplier = await em.findOne(
        Supplier,
        { id: supplierId },
        { lockMode: LockMode.PESSIMISTIC_PARTIAL_WRITE },
      )
      // `SKIP LOCKED`: no row means another process holds the supplier right now.
      if (!supplier) return { supplierId, result: 'locked_elsewhere' }
      supplierName = supplier.name

      const rule = readOrderScheduleRule(supplier)
      if (
        !supplier.scheduleEnabled ||
        supplier.archivedAt ||
        !rule ||
        !supplier.scheduleActiveSince
      ) {
        return { supplierId, result: 'not_due' }
      }

      const { missed, due } = findDueDistributions({
        rule,
        now,
        handledDay: supplier.scheduleHandledDay ?? null,
        activeSince: supplier.scheduleActiveSince,
      })
      if (!missed && !due) return { supplierId, result: 'not_due' }

      // A handled distribution is never tried again, whatever happens next.
      const handled = due ?? missed
      if (!handled) return { supplierId, result: 'not_due' }
      supplier.scheduleHandledDay = handled.distributionDay
      await em.flush()

      let outcome: ScheduleRunOutcome | null = null
      if (missed && !(await this.alreadySent({ em, supplier, rule, distribution: missed }))) {
        after.missedDay = missed.distributionDay
        outcome = { supplierId, result: 'missed', distributionDay: missed.distributionDay }
      }
      if (!due) return outcome ?? { supplierId, result: 'already_sent' }

      if (await this.alreadySent({ em, supplier, rule, distribution: due })) {
        return (
          outcome ?? { supplierId, result: 'already_sent', distributionDay: due.distributionDay }
        )
      }
      return this.sendDue({ em, supplier, due, after, now })
    })

    await this.notifyAfterCommit(supplierName, after)
    return outcome
  }

  /** An order of this supplier sent since 00:00 Paris on the previous distribution day. */
  private async alreadySent({
    em,
    supplier,
    rule,
    distribution,
  }: {
    em: EntityManager
    supplier: Supplier
    rule: OrderScheduleRule
    distribution: ScheduledDistribution
  }): Promise<boolean> {
    const count = await em.count(SupplierOrder, {
      supplier: supplier.id,
      sentAt: { $gte: alreadySentSince(rule, distribution) },
    })
    return count > 0
  }

  /** Gathers the pending lines, then mails every draft of the supplier, one e-mail each. */
  private async sendDue({
    em,
    supplier,
    due,
    after,
    now,
  }: {
    em: EntityManager
    supplier: Supplier
    due: ScheduledDistribution
    after: AfterCommit
    now: Date
  }): Promise<ScheduleRunOutcome> {
    const { orderable } = await this.purchasing.collectPendingLines(em, supplier)
    if (orderable.length > 0) {
      this.purchasing.createDraft(em, supplier, orderable)
      await em.flush()
    }

    const drafts = await em.find(
      SupplierOrder,
      { supplier: supplier.id, status: 'draft' },
      { orderBy: { createdAt: 'asc' }, lockMode: LockMode.PESSIMISTIC_WRITE },
    )
    if (drafts.length === 0) {
      return {
        supplierId: supplier.id,
        result: 'nothing_to_order',
        distributionDay: due.distributionDay,
      }
    }
    await em.populate(drafts, [...ORDER_MAIL_POPULATE])

    let sentOrders = 0
    let sentLines = 0
    for (const draft of drafts) {
      try {
        const result = await this.orderMail.sendOrder(draft)
        if (result.sentTo === null) {
          after.failures.push({ orderId: draft.id, reason: 'no_address' })
          continue
        }
        this.purchasing.markSent(draft, {
          mode: 'automatic',
          sentTo: result.sentTo,
          sentAt: now,
        })
        await em.flush()
        after.sentOrderIds.push(draft.id)
        sentOrders += 1
        sentLines += draft.lines.length
      } catch (error) {
        if (!(error instanceof OrderMailError)) throw error
        this.logger.error(
          `Automatic send of order ${draft.id} for ${supplier.name} failed: ${error.message}`,
        )
        after.failures.push({ orderId: draft.id, reason: 'mail_error' })
      }
    }

    if (sentOrders > 0) {
      after.summary = {
        distributionDay: due.distributionDay,
        lineCount: sentLines,
        orderCount: sentOrders,
      }
    }
    return {
      supplierId: supplier.id,
      result: after.failures.length > 0 ? 'partly_failed' : 'sent',
      distributionDay: due.distributionDay,
    }
  }

  /**
   * The members' mails, then the summary, then each alert. Each of them catches its own errors
   * and never rejects.
   */
  private async notifyAfterCommit(supplierName: string, after: AfterCommit): Promise<void> {
    for (const orderId of after.sentOrderIds) {
      await this.slotMails.notifyOrderSent(orderId)
    }
    if (after.summary) {
      await this.notices.notifyAutoSent({ supplierName, ...after.summary })
    }
    for (const failure of after.failures) {
      await this.notices.notifySendFailed({
        supplierName,
        orderId: failure.orderId,
        mode: 'automatic',
        reason: failure.reason,
      })
    }
    if (after.missedDay) {
      await this.notices.notifyMissedDistribution({
        supplierName,
        distributionDay: after.missedDay,
      })
    }
  }
}
