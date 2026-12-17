import type { EntityManager, MikroORM } from '@mikro-orm/core'
import { afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest'
import { cleanupTestOrm, createTestOrm } from '../../../test/helpers/test-db.helper'
import { parisInstantAt } from '../../../common/paris-time.util'
import { createProductData, createSupplierData } from '../../catalog/catalog.factory'
import type { Product } from '../../catalog/entities/product.entity'
import type { Supplier } from '../../catalog/entities/supplier.entity'
import type { EmailService } from '../../email/email.service'
import type { InventoryService } from '../../inventory/inventory.service'
import type { Member } from '../../members/entities/member.entity'
import { PHONE_EMAIL_DOMAIN } from '../../members/members.util'
import { createMemberData } from '../../members/members.factory'
import { OrderLine } from '../../orders/entities/order-line.entity'
import { Order } from '../../orders/entities/order.entity'
import { SlotSignup } from '../../participation/entities/slot-signup.entity'
import { Slot } from '../../participation/entities/slot.entity'
import { SlotOrderMailService } from '../../participation/slot-order-mail.service'
import { SupplierOrderLine } from '../entities/supplier-order-line.entity'
import { SupplierOrder } from '../entities/supplier-order.entity'
import { PurchasingMapper } from '../purchasing.mapper'
import { PurchasingService } from '../purchasing.service'
import { SupplierOrderMailService } from '../supplier-order-mail.service'
import { SupplierOrderNoticeService } from '../supplier-order-notice.service'
import { SupplierOrderScheduleService } from '../supplier-order-schedule.service'

/**
 * What the automatic run mails to the members who collect the order, on fixed instants, against
 * a real database and a fake mail service. The supplier is the flour example of the schedule
 * spec: distribution the first Friday of the month (4 December 2026), sent the Wednesday before at
 * 8:00 Paris (07:00 UTC in winter).
 */
describe('SupplierOrderScheduleService.runDue, mails to the members who collect the order', () => {
  const SUPPLIER_ADDRESS = 'commandes@moulin.example'
  const AT = new Date('2026-12-02T07:00:00Z')

  let orm: MikroORM
  let em: EntityManager
  let sendEmail: ReturnType<typeof vi.fn>
  let service: SupplierOrderScheduleService
  let supplier: Supplier
  let product: Product

  function buildService(forkEm: EntityManager) {
    const email = { sendEmail } as unknown as EmailService
    const slotMails = new SlotOrderMailService(forkEm, email)
    const purchasing = new PurchasingService(
      forkEm,
      {} as InventoryService,
      new SupplierOrderMailService(email, new PurchasingMapper()),
      new SupplierOrderNoticeService(forkEm, email),
      slotMails,
    )
    return new SupplierOrderScheduleService(
      forkEm,
      purchasing,
      new SupplierOrderMailService(email, new PurchasingMapper()),
      new SupplierOrderNoticeService(forkEm, email),
      slotMails,
    )
  }

  beforeEach(async () => {
    orm = (await createTestOrm(inject('pgConfig'))).orm
    em = orm.em.fork()
    sendEmail = vi.fn().mockResolvedValue(undefined)
    service = buildService(orm.em.fork())

    supplier = await createSupplierData(em, { name: 'Moulin Dupont' })
    supplier.contactEmail = SUPPLIER_ADDRESS
    supplier.scheduleEnabled = true
    supplier.scheduleFrequency = 'monthly'
    supplier.scheduleMonthWeek = 'first'
    supplier.scheduleDistributionWeekday = 5
    supplier.scheduleSendingWeekday = 3
    supplier.scheduleSendingHour = 8
    supplier.scheduleActiveSince = new Date('2026-11-10T00:00:00Z')
    await em.flush()
    ;({ product } = await createProductData(em, {
      name: 'Farine T65',
      supplier,
      orderingMode: 'pre_order',
    }))
    await createMemberData(em, {
      user: { name: 'Ada Admin', email: 'ada@example.com' },
      roles: ['member', 'admin'],
      status: 'active',
    })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await cleanupTestOrm(orm)
  })

  const mails = () => sendEmail.mock.calls.map(([options]) => options)
  const memberMails = () =>
    mails().filter((options) => String(options.subject).startsWith('Commande à récupérer'))
  const orders = () =>
    orm.em.fork().find(SupplierOrder, { supplier: supplier.id }, { orderBy: { createdAt: 'asc' } })

  async function makeNamedMember(name: string) {
    const address = `${name.toLowerCase()}@membres.example`
    const { member } = await createMemberData(em, {
      user: { name, email: address },
      status: 'active',
    })
    return { member, address }
  }

  /** A live slot of the supplier on a Paris day, with the given members signed up. */
  async function placeSlot(day: string, members: Member[]) {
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

  async function preOrder(target: Product, quantity: number) {
    const { member } = await createMemberData(em, {
      user: { email: `m-${Math.random().toString(36).slice(2)}@example.com` },
      status: 'active',
    })
    const order = new Order()
    order.member = member
    order.orderingMode = 'pre_order'
    order.status = 'pending'
    order.totalAmountCents = 0
    order.placedAt = new Date()
    const line = new OrderLine()
    line.order = order
    line.product = target
    line.productNameSnapshot = target.name
    line.quantity = String(quantity)
    line.unitPriceAmountCents = 100
    line.lineTotalAmountCents = 100 * quantity
    order.lines.add(line)
    await em.persist([order, line]).flush()
  }

  async function seedDraft(name: string, quantity: number) {
    const other = await createProductData(em, { name, supplier, orderingMode: 'pre_order' })
    const draft = new SupplierOrder()
    draft.supplier = supplier
    draft.status = 'draft'
    draft.createdAt = new Date('2026-11-20T10:00:00Z')
    const line = new SupplierOrderLine()
    line.supplierOrder = draft
    line.product = other.product
    line.quantity = String(quantity)
    await em.persist([draft, line]).flush()
  }

  it("manual-and-automatic: an order sent by the run on 2 December reaches the members of the 4 December slot, and sentAt is the run's instant", async () => {
    const mia = await makeNamedMember('Mia')
    const noah = await makeNamedMember('Noah')
    await placeSlot('2026-12-04', [mia.member, noah.member])
    await preOrder(product, 2)

    const outcomes = await service.runDue(AT)

    expect(outcomes).toEqual([
      { supplierId: supplier.id, result: 'sent', distributionDay: '2026-12-04' },
    ])
    const [order] = await orders()
    expect(order.sentAt?.toISOString()).toBe(AT.toISOString())
    const actualMails = memberMails()
    expect(actualMails.map((mail) => mail.to).sort()).toEqual([mia.address, noah.address])
    for (const mail of actualMails) {
      expect(mail.subject).toBe('Commande à récupérer : Moulin Dupont')
      expect(mail.content).toContain('Farine T65 : 2 pièces')
      expect(mail.content).toContain('vendredi 4 décembre 2026, de 10:00 à 12:00')
      expect(mail).not.toHaveProperty('cc')
    }
  })

  it('bounded-by-distribution: a slot after the distribution day gets nothing', async () => {
    const mia = await makeNamedMember('Mia')
    await placeSlot('2026-12-11', [mia.member])
    await preOrder(product, 2)

    const outcomes = await service.runDue(AT)

    expect(outcomes[0].result).toBe('sent')
    expect(memberMails()).toEqual([])
  })

  it('two orders give two mails, one for each, to the same member', async () => {
    const mia = await makeNamedMember('Mia')
    await placeSlot('2026-12-04', [mia.member])
    await seedDraft('Lentilles', 4)
    await preOrder(product, 2)

    const outcomes = await service.runDue(AT)

    expect(outcomes[0].result).toBe('sent')
    const actualMails = memberMails()
    expect(actualMails).toHaveLength(2)
    expect(actualMails.every((mail) => mail.to === mia.address)).toBe(true)
    const contents = actualMails.map((mail) => mail.content as string)
    expect(contents.filter((content) => content.includes('Lentilles : 4'))).toHaveLength(1)
    expect(contents.filter((content) => content.includes('Farine T65 : 2'))).toHaveLength(1)
  })

  it('a supplier refusal mails no member', async () => {
    const mia = await makeNamedMember('Mia')
    await placeSlot('2026-12-04', [mia.member])
    await preOrder(product, 2)
    sendEmail.mockImplementation(async (options: { to: string }) => {
      if (options.to === SUPPLIER_ADDRESS) throw new Error('Failed to send email: refused')
    })

    const outcomes = await service.runDue(AT)

    expect(outcomes[0].result).toBe('partly_failed')
    expect(memberMails()).toEqual([])
  })

  it('one member refused does not stop the others, and the order stays sent', async () => {
    const mia = await makeNamedMember('Mia')
    const noah = await makeNamedMember('Noah')
    await placeSlot('2026-12-04', [mia.member, noah.member])
    await preOrder(product, 2)
    sendEmail.mockImplementation(async (options: { to: string }) => {
      if (options.to === mia.address) throw new Error('Failed to send email: refused')
    })

    const outcomes = await service.runDue(AT)

    expect(outcomes[0].result).toBe('sent')
    expect((await orders())[0].status).toBe('sent')
    expect(
      memberMails()
        .map((mail) => mail.to)
        .sort(),
    ).toEqual([mia.address, noah.address])
  })

  describe('the alert to the admins', () => {
    const alerts = () =>
      mails().filter((options) => String(options.subject).startsWith('Commande non transmise'))

    async function makeNoAddressMember(name: string) {
      const { member } = await createMemberData(em, {
        user: { name, email: `${name.toLowerCase()}@${PHONE_EMAIL_DOMAIN}` },
        status: 'active',
      })
      return member
    }

    async function placeSlotLabelled(day: string, roleLabel: string, members: Member[]) {
      const slot = await placeSlot(day, members)
      slot.roleLabel = roleLabel
      await em.flush()
      return slot
    }

    it('admins-alerted: one alert for the order, naming the slot, the member whose e-mail failed and the member with no address, with the link to the order', async () => {
      const mia = await makeNamedMember('Mia')
      const noah = await makeNoAddressMember('Noah')
      const olga = await makeNamedMember('Olga')
      await placeSlot('2026-12-04', [mia.member, noah, olga.member])
      await preOrder(product, 2)
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === mia.address) throw new Error('Failed to send email: refused')
      })

      await service.runDue(AT)

      const [alert, ...others] = alerts()
      expect(others).toEqual([])
      expect(alert.to).toBe('ada@example.com')
      expect(alert.subject).toBe('Commande non transmise : Moulin Dupont')
      expect(alert.content).toContain('Retrait de la commande')
      expect(alert.content).toContain('vendredi 4 décembre 2026, de 10:00 à 12:00')
      expect(alert.content).toContain("Mia : le serveur d'e-mail a refusé le message")
      expect(alert.content).toContain("Noah : pas d'adresse e-mail")
      expect(alert.content).not.toContain('Olga')
      const [order] = await orders()
      expect(alert.content).toContain(`/admin/purchasing/supplier-orders/${order.id}`)
    })

    it('sends one alert, not one per slot or per member, when several slots have members not reached', async () => {
      const mia = await makeNamedMember('Mia')
      const noah = await makeNamedMember('Noah')
      await placeSlotLabelled('2026-12-04', 'Premier retrait', [mia.member])
      await placeSlotLabelled('2026-12-04', 'Second retrait', [noah.member])
      await preOrder(product, 2)
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === mia.address || options.to === noah.address) {
          throw new Error('Failed to send email: refused')
        }
      })

      await service.runDue(AT)

      const [alert, ...others] = alerts()
      expect(others).toEqual([])
      expect(alert.content).toContain('Premier retrait')
      expect(alert.content).toContain('Second retrait')
      expect(alert.content).toContain('Mia')
      expect(alert.content).toContain('Noah')
    })

    it('sends one alert for each order that has members not reached', async () => {
      const mia = await makeNamedMember('Mia')
      await placeSlot('2026-12-04', [mia.member])
      await seedDraft('Lentilles', 4)
      await preOrder(product, 2)
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === mia.address) throw new Error('Failed to send email: refused')
      })

      await service.runDue(AT)

      expect(alerts()).toHaveLength(2)
      const sentOrders = await orders()
      for (const order of sentOrders) {
        expect(alerts().filter((alert) => String(alert.content).includes(order.id))).toHaveLength(1)
      }
    })

    it('sends no alert when every member was reached', async () => {
      const mia = await makeNamedMember('Mia')
      await placeSlot('2026-12-04', [mia.member])
      await preOrder(product, 2)

      await service.runDue(AT)

      expect(memberMails()).toHaveLength(1)
      expect(alerts()).toEqual([])
    })

    it('an alert that fails rejects nothing, and the order stays sent', async () => {
      const mia = await makeNamedMember('Mia')
      await placeSlot('2026-12-04', [mia.member])
      await preOrder(product, 2)
      sendEmail.mockImplementation(async (options: { to: string }) => {
        if (options.to === mia.address || options.to === 'ada@example.com') {
          throw new Error('Failed to send email: refused')
        }
      })

      const outcomes = await service.runDue(AT)

      expect(outcomes[0].result).toBe('sent')
      expect((await orders())[0].status).toBe('sent')
      expect(alerts()).toHaveLength(1)
    })
  })
})
