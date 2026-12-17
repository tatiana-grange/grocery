import { EntityManager } from '@mikro-orm/core'
import { Injectable, Logger } from '@nestjs/common'
import { describeError } from '../../common/error.util'
import { formatParisRangeInFrench } from '../../common/paris-time.util'
import { buildSupplierOrderUrl } from '../../common/web-app-url.util'
import { describeQuantityInFrench } from '../catalog/catalog.util'
import {
  renderPickupOrderMemberEmail,
  renderPickupOrderUnreachedAdminEmail,
} from '../email/email-templates'
import { EmailService } from '../email/email.service'
import { realAddress } from '../members/admin-addresses'
import { mailAdmins } from '../members/admin-mail'
import { SupplierOrder } from '../purchasing/entities/supplier-order.entity'
import { Slot } from './entities/slot.entity'
import { loadOrdersOfSlot, loadSlotsOfOrder } from './slot-order.queries'

/** Why a member did not get the order: no usable address, or the mail server refused it. */
type UnreachedReason = 'no_address' | 'mail_error'

type SignupMember = Slot['signups'][number]['member']

/** One mail to write: this member, on this slot. */
interface Recipient {
  slot: Slot
  member: SignupMember
}

interface UnreachedMember extends Recipient {
  reason: UnreachedReason
}

/**
 * The e-mails that give the members of a slot the order they will collect. It reads purchasing's
 * `SupplierOrder` entity directly, as `PickupDayService` does in the catalog: participation owns
 * the rule that links an order to its slots, and purchasing imports participation, never the
 * reverse. Every method catches everything and never rejects, so a mail problem can never undo
 * the send or the sign-up behind it. Call it after the transaction has committed.
 */
@Injectable()
export class SlotOrderMailService {
  private readonly logger = new Logger(SlotOrderMailService.name)

  constructor(
    private readonly em: EntityManager,
    private readonly email: EmailService,
  ) {}

  /**
   * After a send has committed: one e-mail to each member signed up on each slot the order
   * belongs to. The reads are fresh, so whichever of a sign-up and this send commits last reads
   * the other one.
   */
  async notifyOrderSent(orderId: string): Promise<void> {
    try {
      const order = await this.em.findOne(
        SupplierOrder,
        { id: orderId },
        { populate: ['supplier', 'lines', 'lines.product'], disableIdentityMap: true },
      )
      if (!order?.sentAt) return
      const slots = await loadSlotsOfOrder(this.em, order)
      await this.deliver({ order, recipients: slots.flatMap(toRecipients) })
    } catch (error) {
      this.logger.error(
        `Order ${orderId}: the mails to the members failed: ${describeError(error)}`,
      )
    }
  }

  /**
   * After a sign-up has committed: this member, one e-mail for each order of the slot that is
   * still `sent`. An order that was received or closed is no longer the members' business.
   */
  async notifySignUp(input: { slotId: string; memberId: string }): Promise<void> {
    await this.notifySlot(input.slotId, input.memberId)
  }

  /**
   * After a supplier was attached to a slot: every member signed up on it gets the same orders
   * as a late sign-up would.
   */
  async notifySupplierAttached(slotId: string): Promise<void> {
    await this.notifySlot(slotId)
  }

  /** The orders of the slot still `sent`, each to the members of the slot, or to one of them. */
  private async notifySlot(slotId: string, onlyMemberId?: string): Promise<void> {
    try {
      const sentIds = (await loadOrdersOfSlot(this.em, slotId))
        .filter((order) => order.status === 'sent')
        .map((order) => order.id)
      if (sentIds.length === 0) return
      const slot = await this.em.findOne(
        Slot,
        { id: slotId },
        {
          populate: ['signups', 'signups.member', 'signups.member.user'],
          disableIdentityMap: true,
        },
      )
      if (!slot) return
      const recipients = toRecipients(slot).filter(
        ({ member }) => !onlyMemberId || member.id === onlyMemberId,
      )
      if (recipients.length === 0) return
      const orders = await this.em.find(
        SupplierOrder,
        { id: { $in: sentIds } },
        {
          populate: ['supplier', 'lines', 'lines.product'],
          orderBy: { sentAt: 'asc', id: 'asc' },
          disableIdentityMap: true,
        },
      )
      for (const order of orders) await this.deliver({ order, recipients })
    } catch (error) {
      this.logger.error(`Slot ${slotId}: the mails to the members failed: ${describeError(error)}`)
    }
  }

  /** One e-mail per recipient, all at once. The admins hear of the members who were not reached. */
  private async deliver({
    order,
    recipients,
  }: {
    order: SupplierOrder
    recipients: Recipient[]
  }): Promise<void> {
    const unreached: UnreachedMember[] = []
    await Promise.allSettled(
      recipients.map(async ({ slot, member }) => {
        const reason = await this.mailMember({ order, slot, member })
        if (reason) unreached.push({ slot, member, reason })
      }),
    )
    if (unreached.length > 0) await this.alertAdmins(order, unreached)
  }

  /**
   * One alert for the order and the event, to every admin: each slot, each member not reached and
   * why. It never rejects. A failed alert leaves only its error log: nothing else can be done.
   */
  private async alertAdmins(order: SupplierOrder, unreached: UnreachedMember[]): Promise<void> {
    const slots = [...new Set(unreached.map(({ slot }) => slot))].sort(
      (a, b) =>
        a.startsAt.getTime() - b.startsAt.getTime() || a.roleLabel.localeCompare(b.roleLabel),
    )
    await mailAdmins({
      em: this.em,
      email: this.email,
      logger: this.logger,
      label: `Order ${order.id}: the alert about members not reached`,
      build: () =>
        renderPickupOrderUnreachedAdminEmail({
          supplierName: order.supplier.name,
          slots: slots.map((slot) => ({
            slotRole: slot.roleLabel,
            slotWhen: formatParisRangeInFrench(slot.startsAt, slot.endsAt),
            members: unreached
              .filter((entry) => entry.slot === slot)
              .map(({ member, reason }) => ({ name: member.user.name, reason }))
              .sort((a, b) => a.name.localeCompare(b.name)),
          })),
          orderUrl: buildSupplierOrderUrl(order.id),
        }),
    })
  }

  /** Sends the member their mail. Returns why it did not leave, or null when it did. */
  private async mailMember({
    order,
    slot,
    member,
  }: {
    order: SupplierOrder
    slot: Slot
    member: SignupMember
  }): Promise<UnreachedReason | null> {
    const to = realAddress(member.user)
    if (!to) return 'no_address'
    try {
      const { supplier } = order
      const mail = await renderPickupOrderMemberEmail({
        memberName: member.user.name,
        supplierName: supplier.name,
        slotRole: slot.roleLabel,
        slotWhen: formatParisRangeInFrench(slot.startsAt, slot.endsAt),
        lines: order.lines.getItems().map((line) => ({
          productName: line.product.name,
          ...describeQuantityInFrench(line.product.saleMode, line.quantity),
        })),
        contactName: supplier.contactName,
        contactPhone: supplier.contactPhone,
        address: supplier.address,
      })
      await this.email.sendEmail({ to, subject: mail.subject, content: mail.text, html: mail.html })
      return null
    } catch (error) {
      this.logger.error(
        `Order ${order.id}: the mail to member ${member.id} failed: ${describeError(error)}`,
      )
      return 'mail_error'
    }
  }
}

/** Every member signed up on the slot, which must have its sign-ups and members loaded. */
function toRecipients(slot: Slot): Recipient[] {
  return slot.signups.getItems().map((signup) => ({ slot, member: signup.member }))
}
