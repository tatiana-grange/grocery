import type { EntityManager } from '@mikro-orm/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
/**
 * E2E tests for the back-office purchasing endpoints (all `@AdminOnly()`): aggregation, the
 * supplier-order list/detail reads, and — added by later phases — send, receptions, and
 * close.
 */
import { initializeTestApp } from '../../../test/helpers/test-app.helper'
import {
  createRequest,
  createSessionFromUser,
  type TestRequest,
} from '../../../test/helpers/test-auth.helper'
import {
  createProductData,
  createReferentData,
  createSupplierData,
} from '../../catalog/catalog.factory'
import { EmailService } from '../../email/email.service'
import { CatalogModule } from '../../catalog/catalog.module'
import { InventoryModule } from '../../inventory/inventory.module'
import { parisInstantAt, toParisDay } from '../../../common/paris-time.util'
import { SlotSignup } from '../../participation/entities/slot-signup.entity'
import { Slot } from '../../participation/entities/slot.entity'
import { createMemberData } from '../../members/members.factory'
import { Member } from '../../members/entities/member.entity'
import { OrderLine } from '../../orders/entities/order-line.entity'
import { Order } from '../../orders/entities/order.entity'
import { Product } from '../../catalog/entities/product.entity'
import { Supplier } from '../../catalog/entities/supplier.entity'
import { PurchasingModule } from '../purchasing.module'

describe('purchasingController (e2e)', () => {
  let em: EntityManager
  let request: TestRequest
  let admin: ReturnType<typeof createSessionFromUser>
  let sendEmail: ReturnType<typeof vi.fn>
  let adminEmail: string

  beforeEach(async (context) => {
    sendEmail = vi.fn().mockResolvedValue(undefined)
    const { orm, app } = await initializeTestApp(
      { orm: context.orm },
      {
        imports: [PurchasingModule, InventoryModule, CatalogModule],
        providers: [{ provide: EmailService, useValue: { sendEmail } }],
      },
    )
    context.app = app
    em = orm.em.fork()
    request = createRequest(app)
    adminEmail = `admin-${Math.random().toString(36).slice(2)}@example.com`
    const { user } = await createMemberData(em, {
      user: { name: 'Admin', email: adminEmail },
      roles: ['member', 'admin'],
      status: 'active',
    })
    admin = createSessionFromUser(user)
  })

  async function makeMember() {
    const { member } = await createMemberData(em, {
      user: { email: `m-${Math.random().toString(36).slice(2)}@example.com` },
      status: 'active',
    })
    return member
  }

  async function preOrder(member: Member, product: Product, quantity: number) {
    const order = new Order()
    order.member = member
    order.orderingMode = 'pre_order'
    order.status = 'pending'
    order.totalAmountCents = 0
    order.placedAt = new Date()
    const line = new OrderLine()
    line.order = order
    line.product = product
    line.productNameSnapshot = product.name
    line.quantity = String(quantity)
    line.unitPriceAmountCents = 100
    line.lineTotalAmountCents = 100 * quantity
    order.lines.add(line)
    await em.persist([order, line]).flush()
    return { order, line }
  }

  async function makeSupplierWithProducts() {
    const supplier = await createSupplierData(em, {
      name: `S-${Math.random().toString(36).slice(2, 6)}`,
    })
    const { product: carrots } = await createProductData(em, {
      name: 'Carrots',
      supplier,
      orderingMode: 'pre_order',
    })
    const { product: apples } = await createProductData(em, {
      name: 'Apples',
      supplier,
      orderingMode: 'pre_order',
    })
    return { supplier, carrots, apples }
  }

  describe('POST /admin/suppliers/:supplierId/purchasing/aggregate', () => {
    it('sums quantities per product across members and links every contributing pre-order line', async () => {
      const { supplier, carrots, apples } = await makeSupplierWithProducts()
      const alice = await makeMember()
      const bob = await makeMember()
      await preOrder(alice, carrots, 3)
      await preOrder(bob, carrots, 2)
      await preOrder(bob, apples, 5)

      const res = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
      expect(res.status).toBe(201)

      const { supplierOrder, skippedLines } = res.body
      expect(supplierOrder.status).toBe('draft')
      expect(skippedLines).toHaveLength(0)
      expect(supplierOrder.lines).toHaveLength(2)

      const carrotLine = supplierOrder.lines.find(
        (l: { product: { name: string } }) => l.product.name === 'Carrots',
      )
      expect(carrotLine.quantity).toBe(5)
      expect(carrotLine.contributingMemberCount).toBe(2)

      // Every contributing OrderLine now points at a supplier-order line.
      const linked = await em.fork().find(OrderLine, {}, { populate: ['supplierOrderLine'] })
      expect(linked.every((l) => l.supplierOrderLine !== null)).toBe(true)
    })

    it('409s when there is nothing pending to aggregate (FR-004)', async () => {
      const { supplier } = await makeSupplierWithProducts()
      const res = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
      expect(res.status).toBe(409)
    })

    it('skips an archived product and reports it, aggregating the rest (FR-003)', async () => {
      const { supplier, carrots, apples } = await makeSupplierWithProducts()
      const alice = await makeMember()
      await preOrder(alice, carrots, 1)
      await preOrder(alice, apples, 1)
      apples.archivedAt = new Date()
      await em.flush()

      const res = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
      expect(res.status).toBe(201)
      expect(res.body.supplierOrder.lines).toHaveLength(1)
      expect(res.body.skippedLines).toEqual([{ productName: 'Apples', reason: 'product_archived' }])
    })

    it('picks a later pre-order up only on the next aggregation run (FR-005)', async () => {
      const { supplier, carrots } = await makeSupplierWithProducts()
      const alice = await makeMember()
      await preOrder(alice, carrots, 1)

      await request.withSession(admin).post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)

      // Nothing new yet.
      const second = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
      expect(second.status).toBe(409)

      // A new pre-order arrives; the next run picks up only that line.
      const bob = await makeMember()
      await preOrder(bob, carrots, 4)
      const third = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
      expect(third.status).toBe(201)
      expect(third.body.supplierOrder.lines).toHaveLength(1)
      expect(third.body.supplierOrder.lines[0].quantity).toBe(4)
    })

    it('404s an unknown supplier', async () => {
      const res = await request
        .withSession(admin)
        .post('/admin/suppliers/00000000-0000-0000-0000-000000000000/purchasing/aggregate')
      expect(res.status).toBe(404)
    })
  })

  describe('supplier-order reads', () => {
    it('lists and fetches the detail of a created supplier order', async () => {
      const { supplier, carrots } = await makeSupplierWithProducts()
      const alice = await makeMember()
      await preOrder(alice, carrots, 2)
      const aggRes = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
      const id = aggRes.body.supplierOrder.id

      const list = await request.withSession(admin).get('/admin/purchasing/supplier-orders')
      expect(list.status).toBe(200)
      expect(list.body.data.some((o: { id: string }) => o.id === id)).toBe(true)

      const detail = await request.withSession(admin).get(`/admin/purchasing/supplier-orders/${id}`)
      expect(detail.status).toBe(200)
      expect(detail.body.lines).toHaveLength(1)
      expect(detail.body.receptions).toEqual([])
    })

    it('filters the list by status and supplierId', async () => {
      const { supplier, carrots } = await makeSupplierWithProducts()
      await preOrder(await makeMember(), carrots, 1)
      await request.withSession(admin).post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)

      const draft = await request
        .withSession(admin)
        .get('/admin/purchasing/supplier-orders?filter=status:eq:draft')
      expect(draft.body.data.length).toBeGreaterThan(0)

      const sent = await request
        .withSession(admin)
        .get('/admin/purchasing/supplier-orders?filter=status:eq:sent')
      expect(sent.body.data).toHaveLength(0)
    })

    it('404s an unknown supplier order', async () => {
      const res = await request
        .withSession(admin)
        .get('/admin/purchasing/supplier-orders/00000000-0000-0000-0000-000000000000')
      expect(res.status).toBe(404)
    })
  })

  async function aggregateDraft() {
    const { supplier, carrots, apples } = await makeSupplierWithProducts()
    await preOrder(await makeMember(), carrots, 2)
    await preOrder(await makeMember(), apples, 4)
    const res = await request
      .withSession(admin)
      .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
    return {
      supplier,
      carrots,
      apples,
      order: res.body.supplierOrder as { id: string; version: number },
    }
  }

  describe('POST /admin/purchasing/supplier-orders/:id/send', () => {
    it('moves a draft to sent, and refuses a repeat (FR-008)', async () => {
      const { order } = await aggregateDraft()

      const sent = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/send`)
        .send({ version: order.version })
      expect(sent.status).toBe(200)
      expect(sent.body.status).toBe('sent')
      expect(sent.body.sentAt).toBeTruthy()

      const repeat = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/send`)
        .send({ version: order.version })
      expect(repeat.status).toBe(409)
    })

    it('409s a stale version (FR-007)', async () => {
      const { order } = await aggregateDraft()
      const res = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/send`)
        .send({ version: order.version + 99 })
      expect(res.status).toBe(409)
    })

    it('leaves a sent order untouched by a later aggregation run for the same supplier (FR-007)', async () => {
      const { supplier, carrots, order } = await aggregateDraft()
      await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/send`)
        .send({ version: order.version })

      await preOrder(await makeMember(), carrots, 7)
      const second = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)
      expect(second.status).toBe(201)
      // A brand-new draft — the sent order's single line is unchanged.
      expect(second.body.supplierOrder.id).not.toBe(order.id)

      const original = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${order.id}`)
      expect(original.body.status).toBe('sent')
      expect(original.body.lines).toHaveLength(2)
    })
  })

  describe('send e-mails the supplier', () => {
    const SUPPLIER_ADDRESS = 'commandes@fournisseur.example'
    const orderMails = () =>
      sendEmail.mock.calls
        .map(([options]) => options)
        .filter((options) => options.to === SUPPLIER_ADDRESS)
    const alerts = () =>
      sendEmail.mock.calls
        .map(([options]) => options)
        .filter((options) => String(options.subject).startsWith('Commande non envoyée'))

    async function giveAddresses(
      supplierId: string,
      addresses: { supplier?: string; referent?: string; referentAccount?: string },
    ) {
      const supplier = await em.findOneOrFail(Supplier, { id: supplierId })
      if (addresses.supplier) supplier.contactEmail = addresses.supplier
      if (addresses.referent !== undefined || addresses.referentAccount) {
        const referent = await createReferentData(em, { lastName: 'Grolleau' })
        if (addresses.referent) referent.contactEmail = addresses.referent
        if (addresses.referentAccount) {
          const { user } = await createMemberData(em, {
            user: { email: addresses.referentAccount },
            status: 'active',
          })
          referent.user = user
        }
        supplier.referent = referent
      }
      await em.flush()
    }

    const send = (order: { id: string; version: number }) =>
      request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/send`)
        .send({ version: order.version })

    it('manual-send-mails: mails the supplier, the referent in copy, with the export attached', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveAddresses(supplier.id, {
        supplier: SUPPLIER_ADDRESS,
        referent: 'referent@fournisseur.example',
      })

      const res = await send(order)

      expect(res.status).toBe(200)
      expect(res.body.status).toBe('sent')
      expect(res.body.sentMode).toBe('manual')
      expect(res.body.sentTo).toBe(SUPPLIER_ADDRESS)
      expect(orderMails()).toHaveLength(1)
      const mail = orderMails()[0]
      expect(mail.cc).toEqual(['referent@fournisseur.example'])
      expect(mail.content).toContain('Carrots')
      expect(mail.content).toContain('Apples')
      const exported = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${order.id}/export`)
      expect(mail.attachments).toEqual([
        {
          filename: exported.body.filename,
          content: exported.body.content,
          contentType: 'text/csv',
        },
      ])
    })

    it('copies the address of the referent account when the referent has no address of its own', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveAddresses(supplier.id, {
        supplier: SUPPLIER_ADDRESS,
        referent: '',
        referentAccount: 'compte-referent@example.com',
      })

      await send(order)

      expect(orderMails()[0].cc).toEqual(['compte-referent@example.com'])
    })

    it('sends no copy when the referent has no address at all', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveAddresses(supplier.id, { supplier: SUPPLIER_ADDRESS, referent: '' })

      await send(order)

      expect(orderMails()).toHaveLength(1)
      expect(orderMails()[0].cc ?? []).toEqual([])
    })

    it('manual-send-without-address: marks the order sent, sentTo is null, no mail leaves', async () => {
      const { order } = await aggregateDraft()

      const res = await send(order)

      expect(res.status).toBe(200)
      expect(res.body.status).toBe('sent')
      expect(res.body.sentMode).toBe('manual')
      expect(res.body.sentTo ?? null).toBeNull()
      expect(sendEmail).not.toHaveBeenCalled()
    })

    it('manual-failure-alert: a mail error answers 502, keeps the draft and alerts each admin once', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveAddresses(supplier.id, { supplier: SUPPLIER_ADDRESS })
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === SUPPLIER_ADDRESS) throw new Error('Failed to send email: refused')
      })

      const res = await send(order)

      expect(res.status).toBe(502)
      expect(res.body.code).toBe('order_mail_failed')
      const detail = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${order.id}`)
      expect(detail.body.status).toBe('draft')
      expect(detail.body.sentAt ?? null).toBeNull()
      expect(alerts()).toHaveLength(1)
      expect(alerts()[0].to).toBe(adminEmail)
    })
  })

  describe('send e-mails the members who collect the order', () => {
    const SUPPLIER_ADDRESS = 'commandes@fournisseur.example'
    const DAY = 24 * 60 * 60 * 1000
    const memberMails = () =>
      sendEmail.mock.calls
        .map(([options]) => options)
        .filter((options) => String(options.subject).startsWith('Commande à récupérer'))

    async function makeNamedMember(name: string) {
      const address = `${name.toLowerCase()}@membres.example`
      const { member } = await createMemberData(em, {
        user: { name, email: address },
        status: 'active',
      })
      return { member, address }
    }

    /** A slot of the supplier three Paris days ahead, with the given members signed up. */
    async function placePickupSlot(supplier: Supplier, members: Member[]) {
      const day = toParisDay(new Date(Date.now() + 3 * DAY))
      const slot = new Slot()
      slot.roleLabel = 'Retrait de la commande'
      slot.startsAt = parisInstantAt(day, 10)
      slot.endsAt = parisInstantAt(day, 12)
      slot.places = 10
      slot.supplier = supplier
      em.persist(slot)
      for (const member of members) {
        const signup = new SlotSignup()
        signup.slot = slot
        signup.member = member
        em.persist(signup)
      }
      await em.flush()
      return slot
    }

    async function giveSupplierAddress(supplierId: string) {
      const supplier = await em.findOneOrFail(Supplier, { id: supplierId })
      supplier.contactEmail = SUPPLIER_ADDRESS
      await em.flush()
    }

    const send = (order: { id: string; version: number }) =>
      request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/send`)
        .send({ version: order.version })

    it('manual-and-automatic: each member gets their own mail, with their address alone in to and no copy', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveSupplierAddress(supplier.id)
      const alice = await makeNamedMember('Alice')
      const bruno = await makeNamedMember('Bruno')
      await placePickupSlot(supplier, [alice.member, bruno.member])

      const res = await send(order)

      expect(res.status).toBe(200)
      const actualMails = memberMails()
      expect(actualMails.map((mail) => mail.to).sort()).toEqual([alice.address, bruno.address])
      for (const mail of actualMails) {
        expect(mail).not.toHaveProperty('cc')
        expect(mail.content).toContain('Carrots')
        expect(mail.content).toContain('Apples')
        expect(mail.content).not.toContain('@membres.example')
        expect(mail.attachments ?? []).toEqual([])
      }
      expect(actualMails.find((mail) => mail.to === alice.address)?.content).toContain('Alice')
    })

    it('sent-without-supplier-address: an order marked sent by hand still goes to the members', async () => {
      const { supplier, order } = await aggregateDraft()
      const alice = await makeNamedMember('Alice')
      await placePickupSlot(supplier, [alice.member])

      const res = await send(order)

      expect(res.status).toBe(200)
      expect(res.body.sentTo ?? null).toBeNull()
      expect(memberMails().map((mail) => mail.to)).toEqual([alice.address])
    })

    it('sends nothing to the members when no slot of the supplier is coming', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveSupplierAddress(supplier.id)

      const res = await send(order)

      expect(res.status).toBe(200)
      expect(memberMails()).toEqual([])
    })

    it('failure-isolated: one member refused among three, the order stays sent and the others have their mail', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveSupplierAddress(supplier.id)
      const alice = await makeNamedMember('Alice')
      const bruno = await makeNamedMember('Bruno')
      const carla = await makeNamedMember('Carla')
      await placePickupSlot(supplier, [alice.member, bruno.member, carla.member])
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === bruno.address) throw new Error('Failed to send email: refused')
      })

      const res = await send(order)

      expect(res.status).toBe(200)
      expect(res.body.status).toBe('sent')
      expect(
        memberMails()
          .map((mail) => mail.to)
          .sort(),
      ).toEqual([alice.address, bruno.address, carla.address])
      const detail = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${order.id}`)
      expect(detail.body.status).toBe('sent')
    })

    it('admins-alerted: a manual send gives the admins one alert naming the member not reached', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveSupplierAddress(supplier.id)
      const alice = await makeNamedMember('Alice')
      const bruno = await makeNamedMember('Bruno')
      await placePickupSlot(supplier, [alice.member, bruno.member])
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === bruno.address) throw new Error('Failed to send email: refused')
      })

      const res = await send(order)

      expect(res.status).toBe(200)
      const alerts = sendEmail.mock.calls
        .map(([options]) => options)
        .filter((options) => String(options.subject).startsWith('Commande non transmise'))
      expect(new Set(alerts.map((alert) => alert.to)).size).toBe(alerts.length)
      expect(alerts.length).toBeGreaterThan(0)
      for (const alert of alerts) {
        expect(alert.content).toContain("Bruno : le serveur d'e-mail a refusé le message")
        expect(alert.content).not.toContain('Alice')
        expect(alert.content).toContain(`/admin/purchasing/supplier-orders/${order.id}`)
      }
    })

    it('a send that fails at the supplier e-mails no member', async () => {
      const { supplier, order } = await aggregateDraft()
      await giveSupplierAddress(supplier.id)
      const alice = await makeNamedMember('Alice')
      await placePickupSlot(supplier, [alice.member])
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === SUPPLIER_ADDRESS) throw new Error('Failed to send email: refused')
      })

      const res = await send(order)

      expect(res.status).toBe(502)
      expect(memberMails()).toEqual([])
    })
  })

  describe('GET /admin/purchasing/supplier-orders/:id/export', () => {
    it('returns a readable CSV summary of the order lines', async () => {
      const { order } = await aggregateDraft()
      const res = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${order.id}/export`)
      expect(res.status).toBe(200)
      expect(res.body.filename).toMatch(/\.csv$/)
      expect(res.body.content).toContain('Carrots')
      expect(res.body.content.split('\n')).toHaveLength(3) // header + 2 lines
    })

    it('neutralises a formula-triggering product name (CSV injection)', async () => {
      const supplier = await createSupplierData(em, {
        name: `S-${Math.random().toString(36).slice(2, 6)}`,
      })
      const { product } = await createProductData(em, {
        name: '=HYPERLINK("http://evil","x")',
        supplier,
        orderingMode: 'pre_order',
      })
      await preOrder(await makeMember(), product, 1)
      const agg = await request
        .withSession(admin)
        .post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)

      const res = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${agg.body.supplierOrder.id}/export`)
      expect(res.status).toBe(200)
      // The dangerous name is present but defused with a leading single quote.
      expect(res.body.content).toContain(`"'=HYPERLINK`)
      expect(res.body.content).not.toContain(`"=HYPERLINK`)
    })
  })

  async function aggregateSent() {
    const { order, carrots, apples } = await aggregateDraft()
    await request
      .withSession(admin)
      .post(`/admin/purchasing/supplier-orders/${order.id}/send`)
      .send({ version: order.version })
    const detail = await request
      .withSession(admin)
      .get(`/admin/purchasing/supplier-orders/${order.id}`)
    const lineFor = (name: string) =>
      detail.body.lines.find((l: { product: { name: string } }) => l.product.name === name)
    return { orderId: order.id as string, carrots, apples, lineFor, detail }
  }

  describe('POST /admin/purchasing/supplier-orders/:id/receptions', () => {
    it('records a reception, flags a short line, updates received-so-far, and can be repeated', async () => {
      const { orderId, lineFor } = await aggregateSent()
      const carrotLine = lineFor('Carrots') // ordered 2
      const appleLine = lineFor('Apples') // ordered 4

      const res = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [
            { supplierOrderLineId: carrotLine.id, receivedQuantity: 2, unitCostEur: 1.5 },
            { supplierOrderLineId: appleLine.id, receivedQuantity: 3, unitCostEur: 2 },
          ],
        })
      expect(res.status).toBe(201)
      expect(res.body.lines).toHaveLength(2)

      const after = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${orderId}`)
      const carrotsAfter = after.body.lines.find(
        (l: { product: { name: string } }) => l.product.name === 'Carrots',
      )
      const applesAfter = after.body.lines.find(
        (l: { product: { name: string } }) => l.product.name === 'Apples',
      )
      expect(carrotsAfter.receivedQuantity).toBe(2)
      expect(carrotsAfter.discrepancy).toBe('none')
      expect(applesAfter.receivedQuantity).toBe(3)
      expect(applesAfter.discrepancy).toBe('short')
      // Not every line fully received → still sent.
      expect(after.body.status).toBe('sent')
      expect(after.body.receptions).toHaveLength(1)

      // A second reception for the remainder accumulates and flips the order to received.
      const second = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [{ supplierOrderLineId: appleLine.id, receivedQuantity: 1, unitCostEur: 2 }],
        })
      expect(second.status).toBe(201)

      const final = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${orderId}`)
      expect(final.body.status).toBe('received')
      expect(final.body.receptions).toHaveLength(2)
      const applesFinal = final.body.lines.find(
        (l: { product: { name: string } }) => l.product.name === 'Apples',
      )
      expect(applesFinal.receivedQuantity).toBe(4)
      expect(applesFinal.discrepancy).toBe('none')
    })

    it('marks the contributing pre-order lines fulfilled on the first reception, and never re-touches them', async () => {
      const { orderId, lineFor } = await aggregateSent()
      const carrotLine = lineFor('Carrots')

      await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [{ supplierOrderLineId: carrotLine.id, receivedQuantity: 1, unitCostEur: 1 }],
        })

      const lines = await em.fork().find(OrderLine, { product: { name: 'Carrots' } })
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.every((l) => l.fulfilledAt !== null)).toBe(true)
      const firstStamps = lines.map((l) => l.fulfilledAt?.getTime())

      // A second reception for the same line does not move the fulfilledAt stamps.
      await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [{ supplierOrderLineId: carrotLine.id, receivedQuantity: 1, unitCostEur: 1 }],
        })
      const again = await em.fork().find(OrderLine, { product: { name: 'Carrots' } })
      expect(again.map((l) => l.fulfilledAt?.getTime())).toEqual(firstStamps)
    })

    it('records a did-not-arrive line (receivedQuantity 0) without moving stock or fulfilling its pre-orders', async () => {
      const { orderId, lineFor, carrots } = await aggregateSent()
      const carrotLine = lineFor('Carrots') // ordered 2

      const res = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [{ supplierOrderLineId: carrotLine.id, receivedQuantity: 0, unitCostEur: 0 }],
        })
      expect(res.status).toBe(201)

      // The line is kept and flagged fully short.
      const after = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${orderId}`)
      const carrotsAfter = after.body.lines.find(
        (l: { product: { name: string } }) => l.product.name === 'Carrots',
      )
      expect(carrotsAfter.receivedQuantity).toBe(0)
      expect(carrotsAfter.discrepancy).toBe('short')

      // No stock movement was recorded for the product.
      const stock = await request
        .withSession(admin)
        .get(`/admin/inventory/products/${carrots.id}/stock`)
      expect(stock.body.movements).toHaveLength(0)
      expect(stock.body.costPriceEur).toBeNull()

      // Its contributing pre-order lines are still unfulfilled.
      const preOrderLines = await em.fork().find(OrderLine, { product: { name: 'Carrots' } })
      expect(preOrderLines.length).toBeGreaterThan(0)
      expect(preOrderLines.every((l) => l.fulfilledAt === null)).toBe(true)
    })

    it('refuses a reception against a draft order (FR-015) and an unknown line id', async () => {
      const { order } = await aggregateDraft()
      const draftDetail = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${order.id}`)
      const anyLine = draftDetail.body.lines[0]

      const onDraft = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/receptions`)
        .send({ lines: [{ supplierOrderLineId: anyLine.id, receivedQuantity: 1, unitCostEur: 1 }] })
      expect(onDraft.status).toBe(409)

      const { orderId } = await aggregateSent()
      const unknownLine = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [
            {
              supplierOrderLineId: '00000000-0000-0000-0000-000000000000',
              receivedQuantity: 1,
              unitCostEur: 1,
            },
          ],
        })
      expect(unknownLine.status).toBe(404)
    })

    it('rejects a negative quantity or cost at validation', async () => {
      const { orderId, lineFor } = await aggregateSent()
      const line = lineFor('Carrots')
      const res = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({ lines: [{ supplierOrderLineId: line.id, receivedQuantity: -1, unitCostEur: 1 }] })
      expect(res.status).toBe(400)
    })
  })

  describe('POST /admin/purchasing/supplier-orders/:id/close', () => {
    it('closes a sent order, keeps its receptions, and refuses a further reception (FR-021/FR-022)', async () => {
      const { orderId, lineFor } = await aggregateSent()
      const carrotLine = lineFor('Carrots')
      await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [{ supplierOrderLineId: carrotLine.id, receivedQuantity: 1, unitCostEur: 1 }],
        })

      const beforeClose = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${orderId}`)
      const closed = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/close`)
        .send({ version: beforeClose.body.version })
      expect(closed.status).toBe(200)
      expect(closed.body.status).toBe('closed')
      expect(closed.body.receptions).toHaveLength(1)

      const furtherReception = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [{ supplierOrderLineId: carrotLine.id, receivedQuantity: 1, unitCostEur: 1 }],
        })
      expect(furtherReception.status).toBe(409)
    })

    it('refuses to close a draft order (FR-021)', async () => {
      const { order } = await aggregateDraft()
      const res = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${order.id}/close`)
        .send({ version: order.version })
      expect(res.status).toBe(409)
    })

    it('distinguishes a fully-received order (received) from a closed one (FR-023)', async () => {
      const { orderId, lineFor } = await aggregateSent()
      await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/receptions`)
        .send({
          lines: [
            { supplierOrderLineId: lineFor('Carrots').id, receivedQuantity: 2, unitCostEur: 1 },
            { supplierOrderLineId: lineFor('Apples').id, receivedQuantity: 4, unitCostEur: 1 },
          ],
        })
      const detail = await request
        .withSession(admin)
        .get(`/admin/purchasing/supplier-orders/${orderId}`)
      expect(detail.body.status).toBe('received')

      const cannotClose = await request
        .withSession(admin)
        .post(`/admin/purchasing/supplier-orders/${orderId}/close`)
        .send({ version: detail.body.version })
      expect(cannotClose.status).toBe(409)
    })
  })

  describe('authorization', () => {
    it('401s anonymous and 403s a non-admin member', async () => {
      const supplier = await createSupplierData(em)
      expect(
        (await request.post(`/admin/suppliers/${supplier.id}/purchasing/aggregate`)).status,
      ).toBe(401)

      const { user } = await createMemberData(em, {
        user: { email: `plain-${Math.random().toString(36).slice(2)}@example.com` },
        status: 'active',
      })
      const res = await request
        .withSession(createSessionFromUser(user))
        .get('/admin/purchasing/supplier-orders')
      expect(res.status).toBe(403)
    })
  })
})
