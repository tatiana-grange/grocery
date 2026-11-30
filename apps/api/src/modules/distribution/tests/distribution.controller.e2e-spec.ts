import type { EntityManager } from '@mikro-orm/core'
import { beforeEach, describe, expect, it } from 'vitest'
/**
 * E2E tests for the distribution table (every route `@StaffOnly()`). US1 covers the reads:
 * finding a member and building their screen.
 */
import { initializeTestApp } from '../../../test/helpers/test-app.helper'
import {
  createRequest,
  createSessionFromUser,
  type TestRequest,
} from '../../../test/helpers/test-auth.helper'
import { parisYear } from '../../../common/paris-time.util'
import { createProductData } from '../../catalog/catalog.factory'
import { CatalogModule } from '../../catalog/catalog.module'
import { Product } from '../../catalog/entities/product.entity'
import { StockMovement } from '../../inventory/entities/stock-movement.entity'
import { InventoryModule } from '../../inventory/inventory.module'
import { Member } from '../../members/entities/member.entity'
import { MembershipFee } from '../../members/entities/membership-fee.entity'
import { createMemberData } from '../../members/members.factory'
import { OrderLine } from '../../orders/entities/order-line.entity'
import { Order } from '../../orders/entities/order.entity'
import { WalletEntry } from '../../wallet/entities/wallet-entry.entity'
import { WalletModule } from '../../wallet/wallet.module'
import { DistributionModule } from '../distribution.module'
import { Handover } from '../entities/handover.entity'

describe('distributionController (e2e)', () => {
  let em: EntityManager
  let request: TestRequest
  let distributor: ReturnType<typeof createSessionFromUser>
  let plainMember: ReturnType<typeof createSessionFromUser>

  const uniqueEmail = (prefix: string) =>
    `${prefix}-${Math.random().toString(36).slice(2)}@example.com`

  beforeEach(async (context) => {
    const { orm, app } = await initializeTestApp(
      { orm: context.orm },
      { imports: [DistributionModule, WalletModule, InventoryModule, CatalogModule] },
    )
    context.app = app
    em = orm.em.fork()
    request = createRequest(app)

    const { user: staffUser } = await createMemberData(em, {
      user: { name: 'Dina Distributor', email: uniqueEmail('distributor') },
      roles: ['member', 'distributor'],
      status: 'active',
    })
    distributor = createSessionFromUser(staffUser)

    const { user: memberUser } = await createMemberData(em, {
      user: { name: 'Plain Member', email: uniqueEmail('plain') },
      roles: ['member'],
      status: 'active',
    })
    plainMember = createSessionFromUser(memberUser)
  })

  async function makeMember(name: string) {
    const { member } = await createMemberData(em, {
      user: { name, email: uniqueEmail('shopper') },
      roles: ['member'],
      status: 'active',
    })
    return member
  }

  async function makeProduct(name: string, orderingMode: 'pre_order' | 'in_store' = 'in_store') {
    const { product } = await createProductData(em, { name, orderingMode, priceEur: 3 })
    return product
  }

  async function addStockAt(product: Product, quantity: number, unitCostCents: number) {
    const movement = new StockMovement()
    movement.product = product
    movement.quantity = String(quantity)
    movement.unitCostAmountCents = unitCostCents
    movement.currency = 'EUR'
    movement.reason = 'reception'
    await em.persist(movement).flush()
  }

  async function addStock(product: Product, quantity: number) {
    const movement = new StockMovement()
    movement.product = product
    movement.quantity = String(quantity)
    movement.unitCostAmountCents = 200
    movement.currency = 'EUR'
    movement.reason = 'reception'
    await em.persist(movement).flush()
  }

  async function addOrder(
    member: Member,
    product: Product,
    orderingMode: 'pre_order' | 'in_store',
    options: { quantity?: number; fulfilled?: boolean } = {},
  ) {
    const quantity = options.quantity ?? 2
    const order = new Order()
    order.member = member
    order.orderingMode = orderingMode
    order.status = 'pending'
    order.placedAt = new Date()
    const line = new OrderLine()
    line.order = order
    line.product = product
    line.productNameSnapshot = product.name
    line.quantity = String(quantity)
    line.unitPriceAmountCents = 300
    line.lineTotalAmountCents = Math.round(quantity * 300)
    if (options.fulfilled) line.fulfilledAt = new Date()
    order.totalAmountCents = line.lineTotalAmountCents
    order.lines.add(line)
    await em.persist([order, line]).flush()
    return order
  }

  /** A two-line order, so the partial-handover cases have something to leave outstanding. */
  async function addTwoLineOrder(
    member: Member,
    orderingMode: 'pre_order' | 'in_store',
    entries: { product: Product; quantity: number; fulfilled?: boolean }[],
  ) {
    const order = new Order()
    order.member = member
    order.orderingMode = orderingMode
    order.status = 'pending'
    order.placedAt = new Date()
    let totalAmountCents = 0
    const lines = entries.map((entry) => {
      const line = new OrderLine()
      line.order = order
      line.product = entry.product
      line.productNameSnapshot = entry.product.name
      line.quantity = String(entry.quantity)
      line.unitPriceAmountCents = 300
      line.lineTotalAmountCents = Math.round(entry.quantity * 300)
      if (entry.fulfilled) line.fulfilledAt = new Date()
      totalAmountCents += line.lineTotalAmountCents
      order.lines.add(line)
      return line
    })
    order.totalAmountCents = totalAmountCents
    await em.persist([order, ...lines]).flush()
    return { order, lines }
  }

  async function credit(member: Member, amountCents: number) {
    const entry = new WalletEntry()
    entry.member = member
    entry.amountCents = amountCents
    entry.currency = 'EUR'
    entry.reason = 'payment_received'
    entry.paymentMethod = 'cash'
    await em.persist(entry).flush()
  }

  /** Puts a member below zero, as a payment correction would. */
  async function owe(member: Member, amountCents: number) {
    const entry = new WalletEntry()
    entry.member = member
    entry.amountCents = -amountCents
    entry.currency = 'EUR'
    entry.reason = 'payment_correction'
    entry.paymentMethod = 'cash'
    await em.persist(entry).flush()
  }

  describe('GET /distribution/members', () => {
    it('finds a member by name', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)

      const res = await request
        .withSession(distributor)
        .get('/distribution/members?filter=search:like:Fanny')
      expect(res.status).toBe(200)
      expect(res.body.data).toHaveLength(1)
      expect(res.body.data[0].name).toBe('Fanny Funded')
      expect(res.body.data[0].balanceEur).toBe(60)
    })

    it('finds the same member by membership number', async () => {
      const member = await makeMember('Fanny Funded')
      const res = await request
        .withSession(distributor)
        .get(`/distribution/members?filter=search:like:${member.membershipNumber}`)
      expect(res.status).toBe(200)
      expect(res.body.data.map((row: { id: string }) => row.id)).toContain(member.id)
    })

    it('counts what each member still has waiting', async () => {
      const member = await makeMember('Fanny Funded')
      const product = await makeProduct('Apples')
      await addOrder(member, product, 'in_store')

      const res = await request
        .withSession(distributor)
        .get('/distribution/members?filter=search:like:Fanny')
      expect(res.body.data[0].outstandingOrderCount).toBe(1)
    })

    it('refuses a plain member (FR-035)', async () => {
      const res = await request.withSession(plainMember).get('/distribution/members')
      expect(res.status).toBe(403)
    })

    it('refuses an anonymous caller', async () => {
      const res = await request.get('/distribution/members')
      expect(res.status).toBe(401)
    })
  })

  describe('GET /distribution/members/:memberId', () => {
    it('returns the balance, the orders, and the shelf quantity beside each line', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      await addOrder(member, product, 'in_store', { quantity: 4 })

      const res = await request.withSession(distributor).get(`/distribution/members/${member.id}`)
      expect(res.status).toBe(200)
      expect(res.body.balanceEur).toBe(60)
      expect(res.body.orders).toHaveLength(1)

      const [line] = res.body.orders[0].lines
      expect(line.orderedQuantity).toBe(4)
      expect(line.availableQuantity).toBe(40)
      expect(line.unitPriceEur).toBe(3)
      expect(line.isReady).toBe(true)
    })

    it('marks a pre-order line not ready until its goods arrive (FR-003)', async () => {
      const member = await makeMember('Anna Awaiting')
      const product = await makeProduct('Leeks', 'pre_order')
      await addOrder(member, product, 'pre_order')

      const res = await request.withSession(distributor).get(`/distribution/members/${member.id}`)
      expect(res.body.orders[0].isReady).toBe(false)
      expect(res.body.orders[0].lines[0].notReadyReason).toBe('awaiting_reception')
    })

    it('marks a pre-order line ready once lot 3 fulfilled it', async () => {
      const member = await makeMember('Fanny Funded')
      const product = await makeProduct('Cheese', 'pre_order')
      await addStock(product, 10)
      await addOrder(member, product, 'pre_order', { fulfilled: true })

      const res = await request.withSession(distributor).get(`/distribution/members/${member.id}`)
      expect(res.body.orders[0].isReady).toBe(true)
      expect(res.body.orders[0].lines[0].notReadyReason).toBeNull()
    })

    it('returns an empty order list, not a 404, for a member with nothing waiting', async () => {
      const member = await makeMember('Nobody Waiting')

      const res = await request.withSession(distributor).get(`/distribution/members/${member.id}`)
      expect(res.status).toBe(200)
      expect(res.body.orders).toEqual([])
      expect(res.body.balanceEur).toBe(0)
    })

    it('reports a shelf quantity of 0 for a product never received', async () => {
      const member = await makeMember('Fanny Funded')
      const product = await makeProduct('Never received')
      await addOrder(member, product, 'in_store')

      const res = await request.withSession(distributor).get(`/distribution/members/${member.id}`)
      expect(res.body.orders[0].lines[0].availableQuantity).toBe(0)
    })

    it('flags a settled line, and keeps the order handable for what is left', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const early = await makeProduct('Early apples')
      const late = await makeProduct('Late pears')
      await addStock(early, 10)
      await addStock(late, 10)
      const { order, lines } = await addTwoLineOrder(member, 'in_store', [
        { product: early, quantity: 2 },
        { product: late, quantity: 2 },
      ])
      await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({ version: order.version, lines: [{ orderLineId: lines[0].id, handedQuantity: 2 }] })

      const res = await request.withSession(distributor).get(`/distribution/members/${member.id}`)
      expect(res.status).toBe(200)
      const screenOrder = res.body.orders[0]
      const byId = Object.fromEntries(
        screenOrder.lines.map((line: { orderLineId: string }) => [line.orderLineId, line]),
      )
      expect(byId[lines[0].id].isHandedOver).toBe(true)
      expect(byId[lines[1].id].isHandedOver).toBe(false)
      expect(screenOrder.hasHandableLine).toBe(true)
    })

    it('404s an unknown member', async () => {
      const res = await request
        .withSession(distributor)
        .get('/distribution/members/00000000-0000-4000-8000-000000000000')
      expect(res.status).toBe(404)
    })
  })

  describe('POST /distribution/orders/:orderId/handovers', () => {
    it('records the handover, drops stock and charges the member together (FR-009)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const order = await addOrder(member, product, 'in_store', { quantity: 4 })

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 3 }],
        })

      expect(res.status).toBe(201)
      // 3 × 3.00 €, at the price recorded when the order was placed.
      expect(res.body.totalEur).toBe(9)
      expect(res.body.balanceAfterEur).toBe(51)
      expect(res.body.lines[0].handedQuantity).toBe(3)
      expect(res.body.lines[0].differenceQuantity).toBe(-1)

      const screen = await request
        .withSession(distributor)
        .get(`/distribution/members/${member.id}`)
      expect(screen.body.balanceEur).toBe(51)
      // The order left the pending list, and stock fell by what was handed over, not ordered.
      expect(screen.body.orders).toEqual([])

      em.clear()
      const movements = await em.find(StockMovement, { product: product.id })
      const onHand = movements.reduce((sum, m) => sum + Number(m.quantity), 0)
      expect(onHand).toBe(37)
    })

    it('prices a by-weight line at the weight actually handed over (FR-012)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const { product } = await createProductData(em, {
        name: 'Comté',
        saleMode: 'weight',
        orderingMode: 'in_store',
        priceEur: 20,
      })
      await addStock(product, 10)
      const order = new Order()
      order.member = member
      order.orderingMode = 'in_store'
      order.status = 'pending'
      order.placedAt = new Date()
      const line = new OrderLine()
      line.order = order
      line.product = product
      line.productNameSnapshot = product.name
      line.quantity = '0.5'
      line.unitPriceAmountCents = 2000
      line.lineTotalAmountCents = 1000
      order.totalAmountCents = 1000
      order.lines.add(line)
      await em.persist([order, line]).flush()

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({ version: order.version, lines: [{ orderLineId: line.id, handedQuantity: 0.6 }] })

      expect(res.status).toBe(201)
      expect(res.body.totalEur).toBe(12)
      expect(res.body.lines[0].differenceQuantity).toBeCloseTo(0.1, 3)
    })

    it('moves no stock for a line the member declined, and still settles the order', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const declined = await makeProduct('Declined apples')
      const taken = await makeProduct('Taken pears')
      await addStock(declined, 10)
      await addStock(taken, 10)

      const order = new Order()
      order.member = member
      order.orderingMode = 'in_store'
      order.status = 'pending'
      order.placedAt = new Date()
      const lines = [declined, taken].map((product) => {
        const line = new OrderLine()
        line.order = order
        line.product = product
        line.productNameSnapshot = product.name
        line.quantity = '2'
        line.unitPriceAmountCents = 300
        line.lineTotalAmountCents = 600
        order.lines.add(line)
        return line
      })
      order.totalAmountCents = 1200
      await em.persist([order, ...lines]).flush()

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [
            { orderLineId: lines[0].id, handedQuantity: 0 },
            { orderLineId: lines[1].id, handedQuantity: 2 },
          ],
        })

      expect(res.status).toBe(201)
      expect(res.body.totalEur).toBe(6)

      em.clear()
      const declinedMovements = await em.find(StockMovement, { product: declined.id })
      expect(declinedMovements).toHaveLength(1) // only the opening stock
      const reloaded = await em.findOneOrFail(Order, { id: order.id })
      expect(reloaded.status).toBe('handed_over')
    })

    it('refuses when the total exceeds the balance, and moves nothing (FR-027)', async () => {
      const member = await makeMember('Bruno Broke')
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 2 }],
        })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('insufficient_balance')
      expect(res.body.shortfallEur).toBe(6)

      em.clear()
      const reloaded = await em.findOneOrFail(Order, { id: order.id })
      expect(reloaded.status).toBe('pending')
      const movements = await em.find(StockMovement, { product: product.id })
      expect(movements).toHaveLength(1) // only the opening stock
      expect(await em.count(WalletEntry, { member: member.id })).toBe(0)
    })

    it('refuses a member below zero with insufficient_balance, and writes nothing', async () => {
      const member = await makeMember('Dora Debt')
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 1 })
      await owe(member, 500)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 1 }],
        })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('insufficient_balance')
      expect(res.body.balanceEur).toBe(-5)
      expect(res.body.shortfallEur).toBe(8)

      em.clear()
      const reloaded = await em.findOneOrFail(Order, { id: order.id })
      expect(reloaded.status).toBe('pending')
      expect(await em.count(Handover, { member: member.id })).toBe(0)
      expect(await em.find(StockMovement, { product: product.id })).toHaveLength(1)
      expect(await em.count(WalletEntry, { member: member.id })).toBe(1) // only the debt
    })

    it('allows a handover that spends the balance down to exactly zero', async () => {
      const member = await makeMember('Exact Change')
      await credit(member, 600)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 2 }],
        })

      expect(res.status).toBe(201)
      expect(res.body.balanceAfterEur).toBe(0)
    })

    it('refuses a second validation of the same order (SC-003)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })
      const body = {
        version: order.version,
        lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 2 }],
      }

      const first = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send(body)
      expect(first.status).toBe(201)

      const second = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send(body)
      expect(second.status).toBe(409)
      expect(second.body.code).toBe('order_not_pending')

      em.clear()
      expect(await em.count(WalletEntry, { member: member.id, reason: 'handover_charge' })).toBe(1)
    })

    it('refuses a stale version — someone else validated it first (FR-011)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version + 5,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 2 }],
        })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('stale_version')
    })

    it('refuses a line whose goods have not arrived (FR-003)', async () => {
      const member = await makeMember('Anna Awaiting')
      await credit(member, 6000)
      const product = await makeProduct('Leeks', 'pre_order')
      const order = await addOrder(member, product, 'pre_order', { quantity: 2 })

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 2 }],
        })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('line_not_ready')
    })

    it('refuses a terminated member (FR-005)', async () => {
      const { member } = await createMemberData(em, {
        user: { name: 'Elio Ended', email: uniqueEmail('ended') },
        roles: ['member'],
        status: 'terminated',
      })
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 1 })

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 1 }],
        })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('member_terminated')
    })

    it('refuses a handover where every line is zero', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 0 }],
        })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('nothing_handed_over')
    })

    it('leaves an untouched line outstanding for a later distribution', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const first = await makeProduct('First apples')
      const second = await makeProduct('Second pears')
      await addStock(first, 10)
      await addStock(second, 10)

      const order = new Order()
      order.member = member
      order.orderingMode = 'in_store'
      order.status = 'pending'
      order.placedAt = new Date()
      const lines = [first, second].map((product) => {
        const line = new OrderLine()
        line.order = order
        line.product = product
        line.productNameSnapshot = product.name
        line.quantity = '2'
        line.unitPriceAmountCents = 300
        line.lineTotalAmountCents = 600
        order.lines.add(line)
        return line
      })
      order.totalAmountCents = 1200
      await em.persist([order, ...lines]).flush()

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: lines[0].id, handedQuantity: 2 }],
        })
      expect(res.status).toBe(201)

      em.clear()
      const reloaded = await em.findOneOrFail(Order, { id: order.id })
      expect(reloaded.status).toBe('pending')
    })

    it('hands the rest over in a second pass, charging each line once (FR-008)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const early = await makeProduct('Early apples', 'pre_order')
      const late = await makeProduct('Late pears', 'pre_order')
      await addStock(early, 10)
      await addStock(late, 10)
      // Only the first line's goods have arrived.
      const { order, lines } = await addTwoLineOrder(member, 'pre_order', [
        { product: early, quantity: 2, fulfilled: true },
        { product: late, quantity: 2 },
      ])

      const first = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({ version: order.version, lines: [{ orderLineId: lines[0].id, handedQuantity: 2 }] })
      expect(first.status).toBe(201)
      expect(first.body.totalEur).toBe(6)

      // The delivery arrives, and the member comes back for the rest.
      em.clear()
      const reloaded = await em.findOneOrFail(Order, { id: order.id }, { populate: ['lines'] })
      expect(reloaded.status).toBe('pending')
      const remaining = reloaded.lines.getItems().find((line) => line.id === lines[1].id)!
      remaining.fulfilledAt = new Date()
      await em.flush()

      const second = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: reloaded.version,
          lines: [{ orderLineId: lines[1].id, handedQuantity: 2 }],
        })
      expect(second.status).toBe(201)
      expect(second.body.totalEur).toBe(6)

      em.clear()
      expect((await em.findOneOrFail(Order, { id: order.id })).status).toBe('handed_over')
      const charges = await em.find(WalletEntry, { member: member.id, reason: 'handover_charge' })
      expect(charges.map((entry) => entry.amountCents)).toEqual([-600, -600])
    })

    it('refuses a line an earlier handover already settled, and charges nothing', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const early = await makeProduct('Early apples')
      const late = await makeProduct('Late pears')
      await addStock(early, 10)
      await addStock(late, 10)
      const { order, lines } = await addTwoLineOrder(member, 'in_store', [
        { product: early, quantity: 2 },
        { product: late, quantity: 2 },
      ])
      const body = {
        version: order.version,
        lines: [{ orderLineId: lines[0].id, handedQuantity: 2 }],
      }

      expect(
        (
          await request
            .withSession(distributor)
            .post(`/distribution/orders/${order.id}/handovers`)
            .send(body)
        ).status,
      ).toBe(201)

      // The order is still pending — its second line is outstanding — so the same request
      // reaches the line guard rather than the status guard.
      const replay = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send(body)
      expect(replay.status).toBe(409)
      expect(replay.body.code).toBe('line_already_handed_over')

      em.clear()
      expect(await em.count(WalletEntry, { member: member.id, reason: 'handover_charge' })).toBe(1)
      const movements = await em.find(StockMovement, { product: early.id })
      expect(movements.reduce((sum, m) => sum + Number(m.quantity), 0)).toBe(8)
    })

    it('lets a reversed line be handed over again', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const early = await makeProduct('Early apples')
      const late = await makeProduct('Late pears')
      await addStock(early, 10)
      await addStock(late, 10)
      const { order, lines } = await addTwoLineOrder(member, 'in_store', [
        { product: early, quantity: 2 },
        { product: late, quantity: 2 },
      ])
      const body = {
        version: order.version,
        lines: [{ orderLineId: lines[0].id, handedQuantity: 2 }],
      }

      const first = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send(body)
      await request
        .withSession(distributor)
        .post(`/distribution/handovers/${first.body.id}/reversal`)
        .send({ note: 'Wrong bag' })

      em.clear()
      const reloaded = await em.findOneOrFail(Order, { id: order.id })
      const again = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: reloaded.version,
          lines: [{ orderLineId: lines[0].id, handedQuantity: 2 }],
        })
      expect(again.status).toBe(201)
    })

    it('refuses the same line sent twice in one body', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })
      const orderLineId = order.lines.getItems()[0].id

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [
            { orderLineId, handedQuantity: 2 },
            { orderLineId, handedQuantity: 2 },
          ],
        })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('duplicate_line')

      em.clear()
      expect(await em.count(Handover, { order: order.id })).toBe(0)
    })

    it('keeps a note longer than the old column width (FR-029)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })
      const note = 'x'.repeat(500)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 2 }],
          note,
        })
      expect(res.status).toBe(201)
      expect(res.body.note).toHaveLength(500)
    })

    it('refuses a plain member (FR-035)', async () => {
      const member = await makeMember('Fanny Funded')
      const product = await makeProduct('Apples')
      const order = await addOrder(member, product, 'in_store')
      const res = await request
        .withSession(plainMember)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({ version: order.version, lines: [] })
      expect(res.status).toBe(403)
    })
  })

  describe('express orders', () => {
    it('lists sellable products, searchable by name and by barcode (FR-014)', async () => {
      const { product } = await createProductData(em, {
        name: 'Miel du coin',
        orderingMode: 'in_store',
        priceEur: 7,
      })
      product.barcode = '3761111111118'
      await em.persist(product).flush()
      await addStock(product, 25)

      const byName = await request
        .withSession(distributor)
        .get('/distribution/products?filter=search:like:Miel')
      expect(byName.status).toBe(200)
      expect(byName.body.data[0].unitPriceEur).toBe(7)
      expect(byName.body.data[0].quantityOnHand).toBe(25)

      const byBarcode = await request
        .withSession(distributor)
        .get('/distribution/products?filter=search:like:3761111111118')
      expect(byBarcode.body.data.map((row: { id: string }) => row.id)).toContain(product.id)
    })

    it('leaves an archived or pre-order-only product out of the sellable list', async () => {
      const { product: archived } = await createProductData(em, {
        name: 'Archived jam',
        orderingMode: 'in_store',
        archivedAt: new Date(),
      })
      const { product: preOrderOnly } = await createProductData(em, {
        name: 'Pre-order leeks',
        orderingMode: 'pre_order',
      })
      await em.flush()

      const res = await request.withSession(distributor).get('/distribution/products')
      const ids = res.body.data.map((row: { id: string }) => row.id)
      expect(ids).not.toContain(archived.id)
      expect(ids).not.toContain(preOrderOnly.id)
    })

    it('creates the order, drops stock and charges the member in one step (FR-017)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Honey')
      await addStock(product, 25)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [{ productId: product.id, quantity: 2 }] })

      expect(res.status).toBe(201)
      expect(res.body.totalEur).toBe(6)
      expect(res.body.balanceAfterEur).toBe(54)

      em.clear()
      const order = await em.findOneOrFail(Order, { member: member.id })
      expect(order.orderingMode).toBe('in_store')
      expect(order.status).toBe('handed_over')
      const movements = await em.find(StockMovement, { product: product.id })
      expect(movements.reduce((sum, m) => sum + Number(m.quantity), 0)).toBe(23)
    })

    it('prices a by-weight line at the current price per kilogram (FR-015)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const { product } = await createProductData(em, {
        name: 'Comté au comptoir',
        saleMode: 'weight',
        orderingMode: 'in_store',
        priceEur: 20,
      })
      await em.flush()
      await addStock(product, 10)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [{ productId: product.id, quantity: 0.35 }] })

      expect(res.status).toBe(201)
      expect(res.body.totalEur).toBe(7)
    })

    it('sells past the recorded stock rather than blocking, and lets it go negative', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Scarce honey')
      await addStock(product, 1)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [{ productId: product.id, quantity: 3 }] })
      expect(res.status).toBe(201)

      em.clear()
      const movements = await em.find(StockMovement, { product: product.id })
      expect(movements.reduce((sum, m) => sum + Number(m.quantity), 0)).toBe(-2)
    })

    it('refuses an archived product', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const { product } = await createProductData(em, {
        name: 'Archived jam',
        orderingMode: 'in_store',
        archivedAt: new Date(),
      })
      await em.flush()

      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [{ productId: product.id, quantity: 1 }] })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('product_not_sellable')
    })

    it('refuses when the balance does not cover it, and creates no order', async () => {
      const member = await makeMember('Bruno Broke')
      const product = await makeProduct('Honey')
      await addStock(product, 10)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [{ productId: product.id, quantity: 2 }] })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('insufficient_balance')

      em.clear()
      expect(await em.count(Order, { member: member.id })).toBe(0)
      const movements = await em.find(StockMovement, { product: product.id })
      expect(movements).toHaveLength(1) // only the opening stock
    })

    it('refuses an express order for a member below zero, and writes nothing', async () => {
      const member = await makeMember('Dora Debt')
      const product = await makeProduct('Honey')
      await addStock(product, 10)
      await owe(member, 500)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [{ productId: product.id, quantity: 1 }] })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('insufficient_balance')

      em.clear()
      expect(await em.count(Order, { member: member.id })).toBe(0)
      expect(await em.count(Handover, { member: member.id })).toBe(0)
      expect(await em.find(StockMovement, { product: product.id })).toHaveLength(1)
      expect(await em.count(WalletEntry, { member: member.id })).toBe(1) // only the debt
    })

    it('keeps two lines for the same product distinct', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Honey')
      await addStock(product, 10)

      // Two separate jars rung up one after the other, priced at 3 € each.
      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({
          lines: [
            { productId: product.id, quantity: 1 },
            { productId: product.id, quantity: 2 },
          ],
        })
      expect(res.status).toBe(201)
      expect(res.body.totalEur).toBe(9)

      em.clear()
      // Each handover line points at its own order line, so neither looks un-handed.
      const order = await em.findOneOrFail(Order, { member: member.id }, { populate: ['lines'] })
      const orderLineIds = order.lines.getItems().map((line) => line.id)
      expect(orderLineIds).toHaveLength(2)
      expect(
        new Set(res.body.lines.map((line: { orderLineId: string }) => line.orderLineId)).size,
      ).toBe(2)
      expect(res.body.lines.map((line: { handedQuantity: number }) => line.handedQuantity)).toEqual(
        [1, 2],
      )
    })

    it('cancels the order when the sale is reversed, rather than re-queueing it', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Honey')
      await addStock(product, 10)

      const sale = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [{ productId: product.id, quantity: 2 }] })
      expect(sale.status).toBe(201)

      const reversal = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${sale.body.id}/reversal`)
        .send({ note: 'Rung up on the wrong member' })
      expect(reversal.status).toBe(201)

      em.clear()
      const order = await em.findOneOrFail(Order, { member: member.id })
      expect(order.status).toBe('cancelled')
      expect(order.cancelledAt).toBeInstanceOf(Date)
      // And it is gone from the waiting list, not parked there for ever.
      const waiting = await request.withSession(distributor).get('/distribution/waiting')
      expect(waiting.body.data).toHaveLength(0)
    })

    it('rejects an empty line list before it reaches the service (FR-019)', async () => {
      const member = await makeMember('Fanny Funded')
      const res = await request
        .withSession(distributor)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [] })
      expect(res.status).toBe(400)
    })

    it('refuses a plain member', async () => {
      const member = await makeMember('Fanny Funded')
      const res = await request
        .withSession(plainMember)
        .post(`/distribution/members/${member.id}/express-orders`)
        .send({ lines: [] })
      expect(res.status).toBe(403)
    })
  })

  describe('GET /distribution/waiting', () => {
    it('lists pending orders and separates them by ordering mode (FR-031)', async () => {
      const member = await makeMember('Fanny Funded')
      const stocked = await makeProduct('Apples')
      const preOrdered = await makeProduct('Leeks', 'pre_order')
      await addOrder(member, stocked, 'in_store')
      await addOrder(member, preOrdered, 'pre_order')

      const inStore = await request
        .withSession(distributor)
        .get('/distribution/waiting?filter=orderingMode:eq:in_store')
      expect(inStore.status).toBe(200)
      expect(inStore.body.data).toHaveLength(1)
      expect(inStore.body.data[0].orderingMode).toBe('in_store')
      expect(inStore.body.data[0].member.name).toBe('Fanny Funded')
      expect(inStore.body.data[0].lineCount).toBe(1)

      const preOrder = await request
        .withSession(distributor)
        .get('/distribution/waiting?filter=orderingMode:eq:pre_order')
      expect(preOrder.body.data).toHaveLength(1)
      expect(preOrder.body.data[0].isReady).toBe(false)
    })

    it('marks a pre-order ready once its goods arrived', async () => {
      const member = await makeMember('Fanny Funded')
      const product = await makeProduct('Cheese', 'pre_order')
      await addOrder(member, product, 'pre_order', { fulfilled: true })

      const res = await request
        .withSession(distributor)
        .get('/distribution/waiting?filter=orderingMode:eq:pre_order')
      expect(res.body.data[0].isReady).toBe(true)
    })

    it('drops a handed-over order out of the list (FR-032)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 10)
      const order = await addOrder(member, product, 'in_store', { quantity: 2 })

      const before = await request.withSession(distributor).get('/distribution/waiting')
      expect(before.body.data).toHaveLength(1)

      await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: 2 }],
        })

      const after = await request.withSession(distributor).get('/distribution/waiting')
      expect(after.body.data).toHaveLength(0)
    })

    it('pages the ready-only list from the database, not after the fact', async () => {
      const member = await makeMember('Fanny Funded')
      const product = await makeProduct('Leeks', 'pre_order')
      // Two orders still awaiting their delivery, then one that arrived.
      await addOrder(member, product, 'pre_order')
      await addOrder(member, product, 'pre_order')
      await addOrder(member, product, 'pre_order', { fulfilled: true })

      const res = await request
        .withSession(distributor)
        .get('/distribution/waiting?filter=readyOnly:eq:true&pageSize=2&offset=0')
      expect(res.status).toBe(200)
      // The one ready order comes back on the first page, and the count is of ready orders.
      expect(res.body.data).toHaveLength(1)
      expect(res.body.data[0].isReady).toBe(true)
      expect(res.body.meta.itemCount).toBe(1)
      expect(res.body.meta.hasMore).toBe(false)
    })

    it('filters by the date the order was placed (FR-033)', async () => {
      const member = await makeMember('Fanny Funded')
      const product = await makeProduct('Apples')
      await addOrder(member, product, 'in_store')

      const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
      const tooEarly = await request
        .withSession(distributor)
        .get(`/distribution/waiting?filter=placedTo:eq:${yesterday}`)
      expect(tooEarly.body.data).toHaveLength(0)

      const today = new Date().toISOString().slice(0, 10)
      const included = await request
        .withSession(distributor)
        .get(`/distribution/waiting?filter=placedFrom:eq:${today}`)
      expect(included.body.data).toHaveLength(1)
    })

    it('refuses a plain member', async () => {
      const res = await request.withSession(plainMember).get('/distribution/waiting')
      expect(res.status).toBe(403)
    })
  })

  describe('reversal', () => {
    async function handOver(member: Member, product: Product, quantity: number) {
      const order = await addOrder(member, product, 'in_store', { quantity })
      const res = await request
        .withSession(distributor)
        .post(`/distribution/orders/${order.id}/handovers`)
        .send({
          version: order.version,
          lines: [{ orderLineId: order.lines.getItems()[0].id, handedQuantity: quantity }],
        })
      expect(res.status).toBe(201)
      return { order, handoverId: res.body.id as string }
    }

    it('credits the member back and returns stock, leaving the original untouched', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const { handoverId } = await handOver(member, product, 3)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Wrong member' })

      expect(res.status).toBe(201)
      expect(res.body.kind).toBe('reversal')
      expect(res.body.reversesHandoverId).toBe(handoverId)
      expect(res.body.totalEur).toBe(-9)
      expect(res.body.balanceAfterEur).toBe(60)

      em.clear()
      // Stock is whole again.
      const movements = await em.find(StockMovement, { product: product.id })
      expect(movements.reduce((sum, m) => sum + Number(m.quantity), 0)).toBe(40)
      // Both ledger entries are there, and the original charge is unchanged.
      const entries = await em.find(
        WalletEntry,
        { member: member.id },
        { orderBy: { createdAt: 'asc' } },
      )
      expect(entries.map((e) => e.amountCents)).toEqual([6000, -900, 900])
      // The original handover row was never written to.
      const original = await em.findOneOrFail(Handover, { id: handoverId })
      expect(original.kind).toBe('handover')
      expect(original.totalAmountCents).toBe(900)
    })

    it('returns the weighted average cost price to exactly where it was', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      // 10 @ 1.00 € and 30 @ 1.40 € → average 1.30 €.
      await addStockAt(product, 10, 100)
      await addStockAt(product, 30, 140)

      const before = await request
        .withSession(distributor)
        .get(`/distribution/members/${member.id}`)
      expect(before.status).toBe(200)

      const { handoverId } = await handOver(member, product, 12)
      await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Undo' })

      em.clear()
      const movements = await em.find(StockMovement, { product: product.id })
      const quantity = movements.reduce((sum, m) => sum + Number(m.quantity), 0)
      const numerator = movements.reduce(
        (sum, m) => sum + Number(m.quantity) * m.unitCostAmountCents,
        0,
      )
      expect(quantity).toBe(40)
      expect(numerator / quantity).toBeCloseTo(130, 6)
    })

    it('puts the order back to pending so it can be handed over again (FR-030)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const { order, handoverId } = await handOver(member, product, 2)

      em.clear()
      expect((await em.findOneOrFail(Order, { id: order.id })).status).toBe('handed_over')

      await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Undo' })

      em.clear()
      expect((await em.findOneOrFail(Order, { id: order.id })).status).toBe('pending')
    })

    it('refuses a second reversal of the same handover', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const { handoverId } = await handOver(member, product, 2)

      const first = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Undo' })
      expect(first.status).toBe(201)

      const second = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Undo again' })
      expect(second.status).toBe(409)
      expect(second.body.code).toBe('already_reversed')
    })

    it('refuses reversing a reversal', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const { handoverId } = await handOver(member, product, 2)

      const reversal = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Undo' })
      expect(reversal.status).toBe(201)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${reversal.body.id}/reversal`)
        .send({ note: 'Undo the undo' })
      expect(res.status).toBe(409)
      expect(res.body.code).toBe('cannot_reverse_reversal')
    })

    it('reports a handover as reversed once one exists', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const { handoverId } = await handOver(member, product, 2)

      const before = await request
        .withSession(distributor)
        .get(`/distribution/handovers/${handoverId}`)
      expect(before.body.isReversed).toBe(false)
      expect(before.body.recordedBy).toBe('Dina Distributor')

      await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Undo' })

      const after = await request
        .withSession(distributor)
        .get(`/distribution/handovers/${handoverId}`)
      expect(after.body.isReversed).toBe(true)
    })

    it('keeps the reason with the reversal (FR-029)', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const { handoverId } = await handOver(member, product, 2)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: 'Charged the wrong member' })
      expect(res.body.note).toBe('Charged the wrong member')
      expect(res.body.recordedBy).toBe('Dina Distributor')
    })

    it('rejects a reversal with no reason given', async () => {
      const member = await makeMember('Fanny Funded')
      await credit(member, 6000)
      const product = await makeProduct('Apples')
      await addStock(product, 40)
      const { handoverId } = await handOver(member, product, 2)

      const res = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${handoverId}/reversal`)
        .send({ note: '' })
      expect(res.status).toBe(400)
    })
  })

  describe('role boundary (US7)', () => {
    const STAFF_READ_ROUTES = [
      '/distribution/members',
      '/distribution/products',
      '/distribution/waiting',
    ] as const

    it('lets a distributor reach every staff read route', async () => {
      for (const route of STAFF_READ_ROUTES) {
        const res = await request.withSession(distributor).get(route)
        expect(res.status, route).toBe(200)
      }
    })

    it('lets an admin reach them too — admin is a superset (FR-035)', async () => {
      const { user } = await createMemberData(em, {
        user: { name: 'Ada Admin', email: uniqueEmail('admin') },
        roles: ['member', 'admin'],
        status: 'active',
      })
      const admin = createSessionFromUser(user)
      for (const route of STAFF_READ_ROUTES) {
        const res = await request.withSession(admin).get(route)
        expect(res.status, route).toBe(200)
      }
    })

    it('refuses a plain member on every one of them (FR-035)', async () => {
      for (const route of STAFF_READ_ROUTES) {
        const res = await request.withSession(plainMember).get(route)
        expect(res.status, route).toBe(403)
      }
    })

    it('refuses an anonymous caller on every one of them', async () => {
      for (const route of STAFF_READ_ROUTES) {
        const res = await request.get(route)
        expect(res.status, route).toBe(401)
      }
    })

    it('does not grant a distributor the Better Auth admin role set', async () => {
      // `ADMIN_USER_ROLES` stays ['admin'], so a distributor gains none of the admin plugin's
      // powers (banning, impersonation). This asserts the role string itself stays distinct.
      const { user } = await createMemberData(em, {
        user: { name: 'Dee Distributor', email: uniqueEmail('dist2') },
        roles: ['member', 'distributor'],
        status: 'active',
      })
      expect(user.role).toBe('member,distributor')
      expect(user.role).not.toContain('admin')
    })
  })

  describe('express orders: the yearly membership', () => {
    const year = parisYear(new Date())

    /** An active member with no membership for the year and `balanceCents` on the wallet. */
    async function makeNewcomer(balanceCents: number) {
      const { member } = await createMemberData(em, {
        user: { name: 'Nina Newcomer', email: uniqueEmail('newcomer') },
        roles: ['member'],
        status: 'active',
        withCurrentMembership: false,
      })
      if (balanceCents > 0) await credit(member, balanceCents)
      return member
    }

    async function sellTwoHoneys(memberId: string, productId: string, membershipCategory?: string) {
      return request
        .withSession(distributor)
        .post(`/distribution/members/${memberId}/express-orders`)
        .send({ lines: [{ productId, quantity: 2 }], membershipCategory })
    }

    async function stockedHoney() {
      const product = await makeProduct('Honey')
      await addStock(product, 25)
      return product
    }

    it('an express sale for a member with no membership this year is refused membership_category_required', async () => {
      const member = await makeNewcomer(6000)
      const product = await stockedHoney()

      const res = await sellTwoHoneys(member.id, product.id)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('membership_category_required')
      em.clear()
      expect(await em.count(Order, { member: member.id })).toBe(0)
      expect(await em.count(MembershipFee, { member: member.id })).toBe(0)
    })

    it('the member screen says the membership is due, with both amounts', async () => {
      const member = await makeNewcomer(0)
      const covered = await makeMember('Cora Covered')

      const due = await request.withSession(distributor).get(`/distribution/members/${member.id}`)
      const notDue = await request
        .withSession(distributor)
        .get(`/distribution/members/${covered.id}`)

      expect(due.body.membership).toEqual({ year, isDue: true, householdEur: 10, singleEur: 5 })
      expect(notDue.body.membership).toMatchObject({ year, isDue: false })
    })

    it('refuses with the shortfall when the balance covers the products but not the products and the fee, and writes nothing', async () => {
      const member = await makeNewcomer(700)
      const product = await stockedHoney()

      const res = await sellTwoHoneys(member.id, product.id, 'single')

      expect(res.status).toBe(409)
      expect(res.body).toMatchObject({
        code: 'insufficient_balance',
        shortfallEur: 4,
        balanceEur: 7,
        totalEur: 11,
      })
      em.clear()
      expect(await em.count(Order, { member: member.id })).toBe(0)
      expect(await em.count(Handover, { member: member.id })).toBe(0)
      expect(await em.count(MembershipFee, { member: member.id })).toBe(0)
      expect(await em.count(WalletEntry, { member: member.id })).toBe(1) // only the credit
    })

    it('debits the products and the fee, and answers with the fee and the balance after both', async () => {
      const member = await makeNewcomer(2000)
      const product = await stockedHoney()

      const res = await sellTwoHoneys(member.id, product.id, 'household')

      expect(res.status).toBe(201)
      expect(res.body.totalEur).toBe(6)
      expect(res.body.membershipFee).toEqual({ year, category: 'household', amountEur: 10 })
      expect(res.body.balanceAfterEur).toBe(4)
      em.clear()
      const entries = await em.find(WalletEntry, { member: member.id }, { orderBy: { id: 'asc' } })
      const byReason = new Map(entries.map((entry) => [entry.reason, entry.amountCents]))
      expect(byReason.get('handover_charge')).toBe(-600)
      expect(byReason.get('membership_fee')).toBe(-1000)
      const fee = await em.findOneOrFail(MembershipFee, { member: member.id })
      expect(fee).toMatchObject({ year, category: 'household', expectedAmountCents: 1000 })
    })

    it('carries nothing on the next sale of the year', async () => {
      const member = await makeNewcomer(3000)
      const product = await stockedHoney()
      await sellTwoHoneys(member.id, product.id, 'single')

      const second = await sellTwoHoneys(member.id, product.id)

      expect(second.status).toBe(201)
      expect(second.body.membershipFee ?? null).toBeNull()
      expect(second.body.balanceAfterEur).toBe(30 - 5 - 6 - 6)
      em.clear()
      expect(await em.count(WalletEntry, { member: member.id, reason: 'membership_fee' })).toBe(1)
    })

    it('reversing the sale credits only the products, and the year stays covered', async () => {
      const member = await makeNewcomer(2000)
      const product = await stockedHoney()
      const sale = await sellTwoHoneys(member.id, product.id, 'household')

      const reversal = await request
        .withSession(distributor)
        .post(`/distribution/handovers/${sale.body.id}/reversal`)
        .send({ note: 'Wrong member' })

      expect(reversal.status).toBe(201)
      expect(reversal.body.balanceAfterEur).toBe(10)
      em.clear()
      expect(await em.count(MembershipFee, { member: member.id, year })).toBe(1)
      expect(await em.count(WalletEntry, { member: member.id, reason: 'membership_fee' })).toBe(1)
      const next = await sellTwoHoneys(member.id, product.id)
      expect(next.status).toBe(201)
      expect(next.body.membershipFee ?? null).toBeNull()
    })
  })
})
