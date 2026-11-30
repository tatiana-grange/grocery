import type { EntityManager } from '@mikro-orm/core'
import { beforeEach, describe, expect, it } from 'vitest'
/**
 * E2E tests for the `orders` module: `/cart/*` (this phase) and `/orders/*` (added by later
 * phases) — one e2e file per the module's fixed test-file shape (see catalog precedent).
 */
import { initializeTestApp } from '../../../test/helpers/test-app.helper'
import {
  createRequest,
  createSessionFromUser,
  type TestRequest,
} from '../../../test/helpers/test-auth.helper'
import { parisYear } from '../../../common/paris-time.util'
import { createProductData } from '../../catalog/catalog.factory'
import { Product } from '../../catalog/entities/product.entity'
import { CatalogModule } from '../../catalog/catalog.module'
import { StockMovement } from '../../inventory/entities/stock-movement.entity'
import { Member } from '../../members/entities/member.entity'
import { MembershipFee } from '../../members/entities/membership-fee.entity'
import { createMemberData } from '../../members/members.factory'
import { WalletEntry } from '../../wallet/entities/wallet-entry.entity'
import { Cart } from '../entities/cart.entity'
import { Order } from '../entities/order.entity'
import { OrdersModule } from '../orders.module'

describe('ordersController (e2e)', () => {
  let em: EntityManager
  let request: TestRequest
  let member: ReturnType<typeof createSessionFromUser>

  beforeEach(async (context) => {
    const { orm, app } = await initializeTestApp(
      { orm: context.orm },
      { imports: [OrdersModule, CatalogModule] },
    )
    context.app = app
    em = orm.em.fork()
    request = createRequest(app)
    const { user } = await createMemberData(em, { roles: ['member'], status: 'active' })
    member = createSessionFromUser(user)
  })

  async function makeProduct(overrides: Parameters<typeof createProductData>[1] = {}) {
    const { product } = await createProductData(em, {
      name: 'Carrots',
      saleMode: 'unit',
      orderingMode: 'in_store',
      priceEur: 1.5,
      ...overrides,
    })
    return product
  }

  /** Appends what a reception would, without going through the purchasing module. */
  async function receive(productId: string, quantity: string) {
    const movement = new StockMovement()
    movement.product = em.getReference(Product, productId)
    movement.quantity = quantity
    movement.unitCostAmountCents = 100
    await em.persist(movement).flush()
  }

  describe('GET /cart', () => {
    it('carries each line product’s stock on hand, so the cart can split what is pickable now', async () => {
      const stocked = await makeProduct({ name: 'Savonnette' })
      const never = await makeProduct({ name: 'Jamaisrecu' })
      await receive(stocked.id, '3')

      for (const product of [stocked, never]) {
        await request
          .withSession(member)
          .post('/cart/lines')
          .send({ productId: product.id, orderingMode: 'in_store', quantity: 5 })
      }

      const res = await request.withSession(member).get('/cart')
      const byName = new Map(
        res.body.lines.map((line: { product: { name: string; quantityOnHand: number } }) => [
          line.product.name,
          line.product.quantityOnHand,
        ]),
      )
      expect(byName.get('Savonnette')).toBe(3)
      expect(byName.get('Jamaisrecu')).toBe(0)
    })

    it('creates an empty cart on first read', async () => {
      const res = await request.withSession(member).get('/cart')
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ lines: [], totalEur: 0 })
    })

    it('401s unauthenticated and 403s a pending member', async () => {
      expect((await request.get('/cart')).status).toBe(401)

      const { user: pending } = await createMemberData(em, { status: 'pending' })
      const res = await request.withSession(createSessionFromUser(pending)).get('/cart')
      expect(res.status).toBe(403)
    })

    it('carries the product pricing unit and by-weight picker settings on each line', async () => {
      const product = await makeProduct({
        saleMode: 'weight',
        selectionUnit: 'g',
        quantityStepGrams: 250,
      })
      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 0.5 })

      const res = await request.withSession(member).get('/cart')
      expect(res.body.lines[0].product).toMatchObject({
        saleMode: 'weight',
        pricingUnit: 'kg',
        selectionUnit: 'g',
        quantityStepGrams: 250,
      })
    })
  })

  describe('POST /cart/lines', () => {
    it('adds a line and merges quantity on a repeat add of the same product + ordering mode', async () => {
      const product = await makeProduct()

      const first = await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 2 })
      expect(first.status).toBe(201)
      expect(first.body.lines).toHaveLength(1)
      expect(first.body.lines[0].quantity).toBe(2)

      const second = await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 3 })
      expect(second.status).toBe(201)
      expect(second.body.lines).toHaveLength(1)
      expect(second.body.lines[0].quantity).toBe(5)
    })

    it('creates a second line for the same product under the other ordering mode', async () => {
      const product = await makeProduct({ orderingMode: 'both' })

      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })
      const res = await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'pre_order', quantity: 1 })

      expect(res.status).toBe(201)
      expect(res.body.lines).toHaveLength(2)
    })

    it('409s when the requested ordering mode is not offered by the product', async () => {
      const product = await makeProduct({ orderingMode: 'pre_order' })
      const res = await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })
      expect(res.status).toBe(409)
    })

    it('422s a non-integer quantity for a unit product', async () => {
      const product = await makeProduct({ saleMode: 'unit' })
      const res = await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1.5 })
      expect(res.status).toBe(422)
    })

    it('422s more than 3 decimals for a weight product', async () => {
      const product = await makeProduct({ saleMode: 'weight' })
      const res = await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1.2345 })
      expect(res.status).toBe(422)
    })

    it('401s unauthenticated and 403s a pending member', async () => {
      const product = await makeProduct()
      expect(
        (
          await request
            .post('/cart/lines')
            .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })
        ).status,
      ).toBe(401)

      const { user: pending } = await createMemberData(em, { status: 'pending' })
      const res = await request
        .withSession(createSessionFromUser(pending))
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })
      expect(res.status).toBe(403)
    })
  })

  describe('PUT/DELETE /cart/lines/:lineId', () => {
    async function addLine(quantity = 1, orderingMode: 'pre_order' | 'in_store' = 'in_store') {
      const product = await makeProduct({ orderingMode: 'both' })
      const res = await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode, quantity })
      return { product, lineId: res.body.lines[0].id as string }
    }

    it('updates a line quantity', async () => {
      const { lineId } = await addLine(1)
      const res = await request
        .withSession(member)
        .put(`/cart/lines/${lineId}`)
        .send({ quantity: 4 })
      expect(res.status).toBe(200)
      expect(res.body.lines[0].quantity).toBe(4)
    })

    it('removes a line', async () => {
      const { lineId } = await addLine(1)
      const res = await request.withSession(member).del(`/cart/lines/${lineId}`)
      expect(res.status).toBe(200)
      expect(res.body.lines).toHaveLength(0)
    })

    it("404s for a line that is not the caller's", async () => {
      const { lineId } = await addLine(1)
      const { user: other } = await createMemberData(em, { roles: ['member'], status: 'active' })
      const res = await request
        .withSession(createSessionFromUser(other))
        .put(`/cart/lines/${lineId}`)
        .send({ quantity: 2 })
      expect(res.status).toBe(404)
    })
  })

  describe('POST /cart/checkout', () => {
    it('splits a mixed cart into two orders, each with its own lines and total', async () => {
      const inStore = await makeProduct({ name: 'Milk', orderingMode: 'in_store', priceEur: 2 })
      const preOrder = await makeProduct({
        name: 'Basket',
        orderingMode: 'pre_order',
        priceEur: 10,
      })
      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: inStore.id, orderingMode: 'in_store', quantity: 3 })
      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: preOrder.id, orderingMode: 'pre_order', quantity: 2 })

      const res = await request.withSession(member).post('/cart/checkout')
      expect(res.status).toBe(201)
      expect(res.body.orders).toHaveLength(2)

      const inStoreOrder = res.body.orders.find(
        (order: { orderingMode: string }) => order.orderingMode === 'in_store',
      )
      const preOrderOrder = res.body.orders.find(
        (order: { orderingMode: string }) => order.orderingMode === 'pre_order',
      )
      expect(inStoreOrder.totalEur).toBe(6)
      expect(inStoreOrder.lines).toHaveLength(1)
      expect(preOrderOrder.totalEur).toBe(20)
      expect(preOrderOrder.lines).toHaveLength(1)

      const cart = await request.withSession(member).get('/cart')
      expect(cart.body.lines).toHaveLength(0)
    })

    it('409s on an empty cart', async () => {
      const res = await request.withSession(member).post('/cart/checkout')
      expect(res.status).toBe(409)
    })

    it('charges the current price, not the one at add-to-cart time', async () => {
      const product = await makeProduct({ orderingMode: 'in_store', priceEur: 2 })
      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })

      const { user: adminUser } = await createMemberData(em, {
        roles: ['member', 'admin'],
        status: 'active',
      })
      await request
        .withSession(createSessionFromUser(adminUser))
        .post(`/admin/products/${product.id}/price`)
        .send({ amountEur: 5 })

      const res = await request.withSession(member).post('/cart/checkout')
      expect(res.status).toBe(201)
      expect(res.body.orders[0].totalEur).toBe(5)
    })

    it('drops an archived product from checkout and reports it — the rest still succeeds', async () => {
      const archivable = await makeProduct({ name: 'Doomed', orderingMode: 'in_store' })
      const keeper = await makeProduct({ name: 'Keeper', orderingMode: 'in_store' })
      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: archivable.id, orderingMode: 'in_store', quantity: 1 })
      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: keeper.id, orderingMode: 'in_store', quantity: 1 })

      const { user: adminUser } = await createMemberData(em, {
        roles: ['member', 'admin'],
        status: 'active',
      })
      await request
        .withSession(createSessionFromUser(adminUser))
        .post(`/admin/products/${archivable.id}/archive`)

      const res = await request.withSession(member).post('/cart/checkout')
      expect(res.status).toBe(201)
      expect(res.body.droppedLines).toHaveLength(1)
      expect(res.body.droppedLines[0].productName).toBe('Doomed')
      expect(res.body.orders).toHaveLength(1)
      expect(res.body.orders[0].lines).toHaveLength(1)
      expect(res.body.orders[0].lines[0].productName).toBe('Keeper')
    })

    it('403s and leaves the cart intact when the member is no longer active', async () => {
      const { user: activeUser, member: memberEntity } = await createMemberData(em, {
        roles: ['member'],
        status: 'active',
      })
      const activeSession = createSessionFromUser(activeUser)
      const product = await makeProduct()
      await request
        .withSession(activeSession)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })

      const toTerminate = await em.findOneOrFail(Member, { id: memberEntity.id })
      toTerminate.status = 'terminated'
      em.persist(toTerminate)
      await em.flush()
      em.clear()

      const checkoutRes = await request.withSession(activeSession).post('/cart/checkout')
      expect(checkoutRes.status).toBe(403)

      // Reactivate to confirm the 403 didn't touch the cart's lines.
      const reactivated = await em.findOneOrFail(Member, { id: memberEntity.id })
      reactivated.status = 'active'
      em.persist(reactivated)
      await em.flush()

      const cartRes = await request.withSession(activeSession).get('/cart')
      expect(cartRes.body.lines).toHaveLength(1)
    })
  })

  describe('invalid lines', () => {
    it('a line whose product ordering mode was narrowed after it was added comes back isValid: false', async () => {
      const product = await makeProduct({ orderingMode: 'both' })
      await request
        .withSession(member)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'pre_order', quantity: 1 })

      const toNarrow = await em.findOneOrFail(Product, { id: product.id })
      toNarrow.orderingMode = 'in_store'
      em.persist(toNarrow)
      await em.flush()
      em.clear()

      const res = await request.withSession(member).get('/cart')
      expect(res.status).toBe(200)
      expect(res.body.lines).toHaveLength(1)
      expect(res.body.lines[0].isValid).toBe(false)
      expect(res.body.lines[0].invalidReasonCode).toBe('ordering_mode_unavailable')
    })
  })

  describe('a member whose balance is below zero', () => {
    async function makeShopper() {
      const { user, member: shopper } = await createMemberData(em, {
        roles: ['member'],
        status: 'active',
      })
      return { shopper, session: createSessionFromUser(user) }
    }

    async function writeEntry(
      shopper: Member,
      amountCents: number,
      reason: WalletEntry['reason'] = 'payment_received',
    ) {
      const entry = new WalletEntry()
      entry.member = shopper
      entry.amountCents = amountCents
      entry.reason = reason
      entry.paymentMethod = 'cash'
      await em.persist(entry).flush()
    }

    /** One line in the cart, then the member is put below zero by a correction. */
    async function cartThenDebt() {
      const { shopper, session } = await makeShopper()
      const product = await makeProduct({ orderingMode: 'both' })
      const added = await request
        .withSession(session)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })
      await writeEntry(shopper, -500, 'payment_correction')
      return { shopper, session, product, lineId: added.body.lines[0].id as string }
    }

    it('refuses checkout with negative_balance when the member balance is below zero', async () => {
      const { shopper, session } = await cartThenDebt()

      const res = await request.withSession(session).post('/cart/checkout')

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('negative_balance')
      expect(res.body.balanceEur).toBe(-5)
      em.clear()
      expect(await em.count(Order, { member: shopper.id })).toBe(0)
      const cart = await em.findOneOrFail(Cart, { member: shopper.id }, { populate: ['lines'] })
      expect(cart.lines).toHaveLength(1)
    })

    it('refuses adding a line, and writes nothing', async () => {
      const { shopper, session, product } = await cartThenDebt()

      const res = await request
        .withSession(session)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'pre_order', quantity: 1 })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('negative_balance')
      em.clear()
      const cart = await em.findOneOrFail(Cart, { member: shopper.id }, { populate: ['lines'] })
      expect(cart.lines).toHaveLength(1)
    })

    it('refuses updating a line, and leaves the quantity', async () => {
      const { session, lineId } = await cartThenDebt()

      const res = await request
        .withSession(session)
        .put(`/cart/lines/${lineId}`)
        .send({ quantity: 4 })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('negative_balance')
      const cart = await request.withSession(session).get('/cart')
      expect(cart.body.lines[0].quantity).toBe(1)
    })

    it('still lets the member read the cart and remove a line', async () => {
      const { session, lineId } = await cartThenDebt()

      const read = await request.withSession(session).get('/cart')
      const removed = await request.withSession(session).del(`/cart/lines/${lineId}`)

      expect(read.status).toBe(200)
      expect(read.body.lines).toHaveLength(1)
      expect(removed.status).toBe(200)
      expect(removed.body.lines).toHaveLength(0)
    })

    it('does not block a balance of exactly zero', async () => {
      const { shopper, session } = await makeShopper()
      await writeEntry(shopper, 1000)
      await writeEntry(shopper, -1000, 'payment_correction')
      const product = await makeProduct()

      const added = await request
        .withSession(session)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })
      const checkout = await request.withSession(session).post('/cart/checkout')

      expect(added.status).toBe(201)
      expect(checkout.status).toBe(201)
    })

    it('lets the same member add and check out again once a top-up lifts the balance', async () => {
      const { shopper, session, product } = await cartThenDebt()
      await writeEntry(shopper, 2000, 'online_topup')

      const added = await request
        .withSession(session)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'pre_order', quantity: 1 })
      const checkout = await request.withSession(session).post('/cart/checkout')

      expect(added.status).toBe(201)
      expect(checkout.status).toBe(201)
    })
  })

  describe('the yearly membership at checkout', () => {
    const year = parisYear(new Date())

    /** A member with no membership for the year and `balanceCents` on the wallet. */
    async function makeNewcomer(balanceCents: number) {
      const { user, member: newcomer } = await createMemberData(em, {
        roles: ['member'],
        status: 'active',
        withCurrentMembership: false,
      })
      if (balanceCents !== 0) {
        const entry = new WalletEntry()
        entry.member = newcomer
        entry.amountCents = balanceCents
        entry.reason = 'payment_received'
        entry.paymentMethod = 'cash'
        await em.persist(entry).flush()
      }
      return { newcomer, session: createSessionFromUser(user) }
    }

    async function addToCart(session: ReturnType<typeof createSessionFromUser>) {
      const product = await makeProduct({ priceEur: 2 })
      const res = await request
        .withSession(session)
        .post('/cart/lines')
        .send({ productId: product.id, orderingMode: 'in_store', quantity: 1 })
      expect(res.status).toBe(201)
      return product
    }

    async function nothingWritten(memberId: string) {
      em.clear()
      expect(await em.count(Order, { member: memberId })).toBe(0)
      expect(await em.count(MembershipFee, { member: memberId })).toBe(0)
      expect(await em.count(WalletEntry, { member: memberId, reason: 'membership_fee' })).toBe(0)
      const cart = await em.findOneOrFail(Cart, { member: memberId }, { populate: ['lines'] })
      expect(cart.lines).toHaveLength(1)
    }

    it('checkout refuses membership_category_required when the year is not covered, and writes nothing', async () => {
      const { newcomer, session } = await makeNewcomer(3000)
      await addToCart(session)

      const res = await request.withSession(session).post('/cart/checkout')

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('membership_category_required')
      await nothingWritten(newcomer.id)
    })

    it('answers 400 for a category that is neither household nor single, and writes nothing', async () => {
      const { newcomer, session } = await makeNewcomer(3000)
      await addToCart(session)

      const res = await request
        .withSession(session)
        .post('/cart/checkout')
        .send({ membershipCategory: 'family' })

      expect(res.status).toBe(400)
      await nothingWritten(newcomer.id)
    })

    it('the cart says the membership is due, with both amounts, and not due for a covered member', async () => {
      const { session } = await makeNewcomer(0)

      const due = await request.withSession(session).get('/cart')
      const covered = await request.withSession(member).get('/cart')

      expect(due.body.membership).toEqual({ year, isDue: true, householdEur: 10, singleEur: 5 })
      expect(covered.body.membership).toMatchObject({ year, isDue: false })
    })

    it('refuses insufficient_balance with the shortfall when the balance does not cover the fee, and writes nothing', async () => {
      const { newcomer, session } = await makeNewcomer(300)
      await addToCart(session)

      const res = await request
        .withSession(session)
        .post('/cart/checkout')
        .send({ membershipCategory: 'single' })

      expect(res.status).toBe(409)
      expect(res.body).toMatchObject({
        code: 'insufficient_balance',
        shortfallEur: 2,
        balanceEur: 3,
        totalEur: 5,
      })
      await nothingWritten(newcomer.id)
    })

    it('debits the fee at once, records the year and links the payment to the wallet movement', async () => {
      const { newcomer, session } = await makeNewcomer(3000)
      await addToCart(session)

      const res = await request
        .withSession(session)
        .post('/cart/checkout')
        .send({ membershipCategory: 'household' })

      expect(res.status).toBe(201)
      expect(res.body.membership).toEqual({ year, category: 'household', amountEur: 10 })
      expect(res.body.orders).toHaveLength(1)
      em.clear()
      const entries = await em.find(WalletEntry, { member: newcomer.id, reason: 'membership_fee' })
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ amountCents: -1000 })
      const fee = await em.findOneOrFail(
        MembershipFee,
        { member: newcomer.id },
        { populate: ['payments'] },
      )
      expect(fee).toMatchObject({ year, category: 'household', expectedAmountCents: 1000 })
      const [payment] = fee.payments.getItems()
      expect(payment).toMatchObject({ method: 'wallet', amountCents: 1000, kind: 'payment' })
      expect(payment?.walletEntry?.id).toBe(entries[0]?.id)
      const cart = await em.findOneOrFail(Cart, { member: newcomer.id }, { populate: ['lines'] })
      expect(cart.lines).toHaveLength(0)
    })

    it('carries nothing on the second checkout of the year', async () => {
      const { newcomer, session } = await makeNewcomer(3000)
      await addToCart(session)
      await request
        .withSession(session)
        .post('/cart/checkout')
        .send({ membershipCategory: 'single' })
      await addToCart(session)

      const second = await request.withSession(session).post('/cart/checkout')

      expect(second.status).toBe(201)
      expect(second.body.membership ?? null).toBeNull()
      em.clear()
      expect(await em.count(WalletEntry, { member: newcomer.id, reason: 'membership_fee' })).toBe(1)
      expect(await em.count(MembershipFee, { member: newcomer.id })).toBe(1)
    })

    it('carries nothing when an admin recorded the year, and ignores a category sent', async () => {
      const { newcomer, session } = await makeNewcomer(0)
      const recorded = new MembershipFee()
      recorded.member = newcomer
      recorded.year = year
      recorded.category = 'single'
      recorded.expectedAmountCents = 500
      await em.persist(recorded).flush()
      await addToCart(session)

      const res = await request
        .withSession(session)
        .post('/cart/checkout')
        .send({ membershipCategory: 'household' })

      expect(res.status).toBe(201)
      expect(res.body.membership ?? null).toBeNull()
      em.clear()
      expect(await em.count(WalletEntry, { member: newcomer.id })).toBe(0)
      expect(await em.count(MembershipFee, { member: newcomer.id })).toBe(1)
    })
  })
})
