import { EntityManager } from '@mikro-orm/core'
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { currentPrice } from '../catalog/catalog.util'
import { Member } from '../members/entities/member.entity'
import { MembershipYearService, type DueMembership } from '../members/membership-year.service'
import { PurchaseGuard } from '../wallet/purchase-guard'
import type { CartLineInvalidReasonCode } from './cart-line-validity.util'
import { checkLineValidity } from './cart-line-validity.util'
import type { CheckoutInput, OrderingModeChoice } from './contracts/order.contract'
import { CartLine } from './entities/cart-line.entity'
import { Cart } from './entities/cart.entity'
import { OrderLine } from './entities/order-line.entity'
import { Order } from './entities/order.entity'

export interface DroppedLine {
  productName: string
  reasonCode: CartLineInvalidReasonCode
}

export interface CheckoutResult {
  orders: Order[]
  droppedLines: DroppedLine[]
  /** The yearly membership this checkout took from the wallet; null when the year was covered. */
  membership: DueMembership | null
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly em: EntityManager,
    private readonly guard: PurchaseGuard,
    private readonly membershipYear: MembershipYearService,
  ) {}

  /**
   * Reads the cart's lines, drops any that became unorderable since they were added, groups
   * the rest by ordering type, and creates one Order + its OrderLines per group with a price
   * snapshot taken now (not the price the line showed in the cart) — then empties the cart.
   * All in one transaction (data-model.md "Cross-entity rules").
   *
   * When the member's membership for the Paris year is not recorded, the checkout also carries
   * it: the member row is locked, the category is required, the balance must cover the fee, and
   * the fee, the year and its payment are written with the orders. Any refusal writes nothing.
   */
  async checkout(userId: string, input: CheckoutInput = {}): Promise<CheckoutResult> {
    return this.em.transactional(async (em) => {
      const member = await em.findOne(Member, { user: userId })
      if (!member) throw new NotFoundException('Member not found')
      // The products are charged at the handover, so this step takes no lock: the counter checks
      // the balance again, under the member lock, when the goods are handed over.
      await this.guard.assertOnlinePurchase(em, member.id)

      const cart = await em.findOne(
        Cart,
        { member: member.id },
        { populate: ['lines', 'lines.product', 'lines.product.prices'] },
      )
      if (!cart) throw new ConflictException('Your cart is empty')

      const droppedLines: DroppedLine[] = []
      const validLines: CartLine[] = []

      for (const line of cart.lines.getItems()) {
        const { isValid, reasonCode } = checkLineValidity(line.product, line.orderingMode)
        if (!isValid) {
          droppedLines.push({ productName: line.product.name, reasonCode: reasonCode! })
          continue
        }
        validLines.push(line)
      }

      if (validLines.length === 0) {
        throw new ConflictException('Your cart has nothing left to check out')
      }

      // The fee is debited now, so this is where the member row is locked and the balance read.
      const due = await this.membershipYear.resolveDue(em, {
        memberId: member.id,
        category: input.membershipCategory,
      })
      if (due) await this.guard.assertFeeCovered(em, member.id, due.amountCents)

      const groups: Map<OrderingModeChoice, CartLine[]> = Map.groupBy(
        validLines,
        (line) => line.orderingMode,
      )

      const orders: Order[] = []
      for (const [orderingMode, groupLines] of groups) {
        const order = new Order()
        order.member = member
        order.orderingMode = orderingMode
        order.placedAt = new Date()

        let totalAmountCents = 0
        for (const line of groupLines) {
          const product = line.product
          const unitPriceAmountCents = currentPrice(product)?.amountCents ?? 0
          const quantity = Number(line.quantity)
          const lineTotalAmountCents = Math.round(quantity * unitPriceAmountCents)

          const orderLine = new OrderLine()
          orderLine.order = order
          orderLine.product = product
          orderLine.productNameSnapshot = product.name
          orderLine.quantity = line.quantity
          orderLine.unitPriceAmountCents = unitPriceAmountCents
          orderLine.lineTotalAmountCents = lineTotalAmountCents
          order.lines.add(orderLine)
          em.persist(orderLine)

          totalAmountCents += lineTotalAmountCents
        }

        order.totalAmountCents = totalAmountCents
        em.persist(order)
        orders.push(order)
      }

      for (const line of cart.lines.getItems()) cart.lines.remove(line)

      if (due) this.membershipYear.recordWalletPayment(em, due, userId)

      await em.flush()
      return { orders, droppedLines, membership: due }
    })
  }
}
