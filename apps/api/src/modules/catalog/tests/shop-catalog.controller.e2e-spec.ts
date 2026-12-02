import { MikroORM, type EntityManager } from '@mikro-orm/core'
import type { INestApplication } from '@nestjs/common'
import { beforeEach, describe, expect, it, vi } from 'vitest'
/**
 * E2E tests for the public shop catalogue endpoints (`@Public()`, no `Authorization` header
 * required on any route).
 */
import { initializeTestApp } from '../../../test/helpers/test-app.helper'
import {
  createRequest,
  createSessionFromUser,
  type TestRequest,
} from '../../../test/helpers/test-auth.helper'
import { StockMovement } from '../../inventory/entities/stock-movement.entity'
import { createMemberData } from '../../members/members.factory'
import { SupplierOrder } from '../../purchasing/entities/supplier-order.entity'
import { CatalogModule } from '../catalog.module'
import { Product } from '../entities/product.entity'
import { Supplier } from '../entities/supplier.entity'
import { supplierPickupDay } from '../order-schedule.util'

describe('shopCatalogController (e2e)', () => {
  let request: TestRequest
  let admin: ReturnType<typeof createSessionFromUser>
  let em: EntityManager
  let app: INestApplication

  beforeEach(async (context) => {
    const { orm, app: testApp } = await initializeTestApp(
      { orm: context.orm },
      { imports: [CatalogModule] },
    )
    context.app = testApp
    app = testApp
    em = orm.em.fork()
    request = createRequest(testApp)
    const { user } = await createMemberData(em, {
      user: { name: 'Admin', email: `admin-${Math.random().toString(36).slice(2)}@example.com` },
      roles: ['member', 'admin'],
      status: 'active',
    })
    admin = createSessionFromUser(user)
  })

  async function makeSupplier(name = 'Ferme') {
    const res = await request
      .withSession(admin)
      .post('/admin/suppliers')
      .send({ name, type: 'producer' })
    return res.body as { id: string }
  }

  async function makeCategory(name = 'Légumes', parentId?: string) {
    const res = await request.withSession(admin).post('/admin/categories').send({ name, parentId })
    return res.body as { id: string }
  }

  async function makeProductIn(categoryId: string, name: string) {
    const supplier = await makeSupplier(`S-${Math.random().toString(36).slice(2, 6)}`)
    const res = await request.withSession(admin).post('/admin/products').send({
      name,
      supplierId: supplier.id,
      categoryId,
      saleMode: 'unit',
      orderingMode: 'in_store',
      initialPriceEur: 1,
    })
    return res.body as { id: string }
  }

  async function makeProduct(overrides: Record<string, unknown> = {}) {
    const supplier = await makeSupplier(`S-${Math.random().toString(36).slice(2, 6)}`)
    const category = await makeCategory(`C-${Math.random().toString(36).slice(2, 6)}`)
    const res = await request
      .withSession(admin)
      .post('/admin/products')
      .send({
        name: 'Carrots',
        supplierId: supplier.id,
        categoryId: category.id,
        saleMode: 'unit',
        orderingMode: 'in_store',
        initialPriceEur: 1.5,
        ...overrides,
      })
    return { product: res.body, supplier, category }
  }

  it('excludes a category whose only product is archived', async () => {
    const { product, category } = await makeProduct({ name: 'Farine' })
    const before = await request.get('/shop/categories')
    expect(before.body.some((c: { id: string }) => c.id === category.id)).toBe(true)

    await request.withSession(admin).post(`/admin/products/${product.id}/archive`)

    const after = await request.get('/shop/categories')
    expect(after.status).toBe(200)
    expect(after.body.some((c: { id: string }) => c.id === category.id)).toBe(false)
  })

  it('surfaces a parent category via its children and carries parentId + productCount', async () => {
    const parent = await makeCategory(`Crèmerie-${Math.random().toString(36).slice(2, 6)}`)
    const child = await makeCategory(
      `Fromages-${Math.random().toString(36).slice(2, 6)}`,
      parent.id,
    )
    await makeProductIn(parent.id, 'Lait entier')
    await makeProductIn(child.id, 'Comté')
    await makeProductIn(child.id, 'Brie')

    const res = await request.get('/shop/categories')
    expect(res.status).toBe(200)
    const byId = new Map<string, { parentId: string | null; productCount: number }>(
      res.body.map((c: { id: string; parentId: string | null; productCount: number }) => [c.id, c]),
    )
    // The parent shows even though most of its products sit under the child.
    expect(byId.get(parent.id)).toEqual({
      id: parent.id,
      name: expect.any(String),
      parentId: null,
      productCount: 1,
    })
    expect(byId.get(child.id)).toMatchObject({ parentId: parent.id, productCount: 2 })
  })

  it('filtering by a parent category returns its own products and its children’s', async () => {
    const parent = await makeCategory(`Boucherie-${Math.random().toString(36).slice(2, 6)}`)
    const child = await makeCategory(
      `Volaille-${Math.random().toString(36).slice(2, 6)}`,
      parent.id,
    )
    const own = await makeProductIn(parent.id, 'Steak haché')
    const nested = await makeProductIn(child.id, 'Cuisse de poulet')
    const elsewhere = await makeProductIn((await makeCategory('Ailleurs')).id, 'Savon')

    const res = await request.get(`/shop/products?filter=categoryId:eq:${parent.id}`)
    expect(res.status).toBe(200)
    const ids = res.body.data.map((p: { id: string }) => p.id)
    expect(ids).toEqual(expect.arrayContaining([own.id, nested.id]))
    expect(ids).not.toContain(elsewhere.id)

    // A leaf category still filters to exactly itself.
    const leaf = await request.get(`/shop/products?filter=categoryId:eq:${child.id}`)
    expect(leaf.body.data.map((p: { id: string }) => p.id)).toEqual([nested.id])
  })

  it('combines a category filter with a search query', async () => {
    const parent = await makeCategory(`Épicerie-${Math.random().toString(36).slice(2, 6)}`)
    const child = await makeCategory(`Pâtes-${Math.random().toString(36).slice(2, 6)}`, parent.id)
    const match = await makeProductIn(child.id, 'Tagliatelles fraîches')
    await makeProductIn(child.id, 'Penne')

    const res = await request.get(
      `/shop/products?filter=categoryId:eq:${parent.id};q:like:Tagliatelles`,
    )
    expect(res.status).toBe(200)
    expect(res.body.data.map((p: { id: string }) => p.id)).toEqual([match.id])
  })

  it('lists only non-archived products and supports search by name and barcode', async () => {
    const { product } = await makeProduct({ name: 'Pommes Golden', barcode: '1234567890123' })
    const { product: other } = await makeProduct({ name: 'Poires' })
    await request.withSession(admin).post(`/admin/products/${other.id}/archive`)

    const list = await request.get('/shop/products')
    expect(list.status).toBe(200)
    expect(list.body.data.find((p: { id: string }) => p.id === other.id)).toBeUndefined()
    expect(list.body.data.find((p: { id: string }) => p.id === product.id)).toBeDefined()

    const byName = await request.get('/shop/products?filter=q:like:Pommes')
    expect(byName.body.data.map((p: { id: string }) => p.id)).toContain(product.id)

    const byBarcode = await request.get('/shop/products?filter=q:like:1234567890123')
    expect(byBarcode.body.data.map((p: { id: string }) => p.id)).toContain(product.id)
  })

  it('searches regardless of case and accents', async () => {
    // The shape the catalogue import actually produces: upper case, no accent.
    const { product } = await makeProduct({ name: 'POLAR BIERE BLANCHE 75 cl' })

    for (const term of ['bière', 'BIÈRE', 'biere', 'Biere']) {
      const res = await request.get(`/shop/products?filter=q:like:${encodeURIComponent(term)}`)
      expect(res.status).toBe(200)
      expect(res.body.data.map((p: { id: string }) => p.id)).toContain(product.id)
    }
  })

  it('searches the description and the category name, not only the product name', async () => {
    const category = await makeCategory(`Bières-${Math.random().toString(36).slice(2, 6)}`)
    const byCategory = await makeProductIn(category.id, 'Polder Aramis Blonde')
    const { product: byDescription } = await makeProduct({
      name: 'Grizzly Stardust',
      description: 'Une bière de style Saison brassée à dix kilomètres.',
    })
    const { product: unrelated } = await makeProduct({ name: 'Savon de Marseille' })

    const res = await request.get(`/shop/products?filter=q:like:${encodeURIComponent('bieres')}`)
    expect(res.status).toBe(200)
    const ids = res.body.data.map((p: { id: string }) => p.id)
    expect(ids).toContain(byCategory.id)
    expect(ids).not.toContain(unrelated.id)

    const single = await request.get(`/shop/products?filter=q:like:${encodeURIComponent('bière')}`)
    expect(single.body.data.map((p: { id: string }) => p.id)).toContain(byDescription.id)
  })

  it('treats LIKE wildcards typed by a shopper as plain characters', async () => {
    const { product: discounted } = await makeProduct({ name: 'Remise 50% jus de pomme' })
    const { product: other } = await makeProduct({ name: 'Jus de pomme' })

    const res = await request.get(`/shop/products?filter=q:like:${encodeURIComponent('%')}`)
    expect(res.status).toBe(200)
    const ids = res.body.data.map((p: { id: string }) => p.id)
    expect(ids).toContain(discounted.id)
    expect(ids).not.toContain(other.id)
  })

  it('sorts the product list by name', async () => {
    await makeProduct({ name: 'Zucchini' })
    await makeProduct({ name: 'Abricots' })

    const res = await request.get('/shop/products?sort=name:asc')
    expect(res.status).toBe(200)
    const names = res.body.data.map((p: { name: string }) => p.name)
    expect(names.indexOf('Abricots')).toBeLessThan(names.indexOf('Zucchini'))
  })

  it('returns photos, description, current price, sale unit, labels and ordering mode on detail', async () => {
    const { product } = await makeProduct({
      name: 'Carottes en vrac',
      saleMode: 'weight',
      orderingMode: 'both',
      initialPriceEur: 2.1,
      description: 'Carottes bio',
      labels: ['organic'],
      photos: ['photo.jpg'],
    })

    const res = await request.get(`/shop/products/${product.id}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      name: 'Carottes en vrac',
      description: 'Carottes bio',
      saleMode: 'weight',
      pricingUnit: 'kg',
      currentPriceEur: 2.1,
      labels: ['organic'],
      photos: ['photo.jpg'],
      orderingMode: 'both',
    })
    expect(res.body.version).toBeUndefined()
    expect(res.body.priceHistory).toBeUndefined()
  })

  it('defaults the by-weight quantity picker to 100 g steps shown in kilograms', async () => {
    const { product } = await makeProduct({ name: 'Farine T65', saleMode: 'weight' })

    const res = await request.get(`/shop/products/${product.id}`)
    expect(res.body).toMatchObject({ selectionUnit: 'kg', quantityStepGrams: 100 })
  })

  it('carries a product-specific selection unit and step to the shop', async () => {
    const { product } = await makeProduct({
      name: 'Comté à la coupe',
      saleMode: 'weight',
      selectionUnit: 'g',
      quantityStepGrams: 250,
    })

    const res = await request.get(`/shop/products/${product.id}`)
    expect(res.body).toMatchObject({ selectionUnit: 'g', quantityStepGrams: 250 })
  })

  /** Appends what a reception would, without going through the purchasing module. */
  async function receive(productId: string, quantity: string, unitCostAmountCents = 420) {
    const movement = new StockMovement()
    movement.product = em.getReference(Product, productId)
    movement.quantity = quantity
    movement.unitCostAmountCents = unitCostAmountCents
    await em.persist(movement).flush()
  }

  it('carries stock on hand to the shop, on the list and the detail, cost price on neither', async () => {
    const { product } = await makeProduct({ name: 'Savonnette' })
    await receive(product.id, '3')

    const detail = await request.get(`/shop/products/${product.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body).toMatchObject({ quantityOnHand: 3 })
    expect(detail.body.costPriceEur).toBeUndefined()

    const list = await request.get('/shop/products?filter=q:like:Savonnette')
    expect(list.body.data[0]).toMatchObject({ id: product.id, quantityOnHand: 3 })
    expect(list.body.data[0].costPriceEur).toBeUndefined()
  })

  it('reports a never-received product as zero on hand, not as missing', async () => {
    const { product } = await makeProduct({ name: 'Jamaisrecu' })

    const res = await request.get(`/shop/products/${product.id}`)
    expect(res.status).toBe(200)
    expect(res.body.quantityOnHand).toBe(0)
  })

  it('sums every movement of a product into one quantity on hand', async () => {
    const { product } = await makeProduct({ name: 'Lessive' })
    await receive(product.id, '2')
    await receive(product.id, '5')

    const res = await request.get(`/shop/products/${product.id}`)
    expect(res.body.quantityOnHand).toBe(7)
  })

  it('404s on an archived or unknown product id', async () => {
    const { product } = await makeProduct()
    await request.withSession(admin).post(`/admin/products/${product.id}/archive`)

    expect((await request.get(`/shop/products/${product.id}`)).status).toBe(404)
    expect((await request.get('/shop/products/00000000-0000-0000-0000-000000000000')).status).toBe(
      404,
    )
  })

  it('every shop route is reachable with no Authorization header', async () => {
    const { product } = await makeProduct()

    expect((await request.get('/shop/categories')).status).toBe(200)
    expect((await request.get('/shop/products')).status).toBe(200)
    expect((await request.get(`/shop/products/${product.id}`)).status).toBe(200)
  })

  describe('composition of the week', () => {
    const writeComposition = (id: string, text: string) =>
      request.withSession(admin).put(`/admin/products/${id}/composition`).send({ text })

    it('member-sees: the shop detail and list carry the composition text and date, never its author', async () => {
      const { product } = await makeProduct({ name: 'Panier de saison' })
      const written = await writeComposition(product.id, 'Carottes\nPoireaux')
      expect(written.status).toBe(200)

      const detail = await request.get(`/shop/products/${product.id}`)
      expect(detail.status).toBe(200)
      expect(detail.body.composition).toEqual({
        text: 'Carottes\nPoireaux',
        writtenAt: written.body.composition.writtenAt,
      })

      const list = await request.get('/shop/products?filter=q:like:Panier')
      expect(list.body.data[0]).toMatchObject({ id: product.id })
      expect(list.body.data[0].composition).toEqual({
        text: 'Carottes\nPoireaux',
        writtenAt: written.body.composition.writtenAt,
      })

      expect(JSON.stringify(detail.body)).not.toContain('writtenBy')
      expect(JSON.stringify(list.body)).not.toContain('writtenBy')
      expect(JSON.stringify(detail.body)).not.toContain('Admin')
    })

    it('reads null on a product with none, on the list and the detail', async () => {
      const { product } = await makeProduct({ name: 'Pommes' })
      const detail = await request.get(`/shop/products/${product.id}`)
      expect(detail.body.composition).toBeNull()
      const list = await request.get('/shop/products')
      expect(list.body.data.every((p: { composition: unknown }) => p.composition === null)).toBe(
        true,
      )
    })

    it('reads null again once the composition is cleared', async () => {
      const { product } = await makeProduct()
      await writeComposition(product.id, 'Chou')
      await request.withSession(admin).del(`/admin/products/${product.id}/composition`)

      const detail = await request.get(`/shop/products/${product.id}`)
      expect(detail.body.composition).toBeNull()
    })

    it('gives each product on the list its own composition', async () => {
      const first = await makeProduct({ name: 'Un' })
      const second = await makeProduct({ name: 'Deux' })
      await writeComposition(second.product.id, 'Navets')

      const list = await request.get('/shop/products')
      const byId = new Map<string, { composition: { text: string } | null }>(
        list.body.data.map((p: { id: string; composition: { text: string } | null }) => [p.id, p]),
      )
      expect(byId.get(first.product.id)?.composition).toBeNull()
      expect(byId.get(second.product.id)?.composition?.text).toBe('Navets')
    })
  })
  describe('pickup day', () => {
    const FRIDAY_EVERY_WEEK = {
      scheduleEnabled: true,
      scheduleFrequency: 'weekly',
      scheduleWeekParity: 'every',
      scheduleDistributionWeekday: 5,
      scheduleSendingWeekday: 3,
      scheduleSendingHour: 8,
    } as const

    async function setSchedule(supplierId: string, columns: Partial<Supplier>) {
      const fork = em.fork()
      const supplier = await fork.findOneOrFail(Supplier, { id: supplierId })
      Object.assign(supplier, columns)
      await fork.flush()
    }

    async function addProduct(supplierId: string, categoryId: string, orderingMode: string) {
      const res = await request
        .withSession(admin)
        .post('/admin/products')
        .send({
          name: `P-${Math.random().toString(36).slice(2, 7)}`,
          supplierId,
          categoryId,
          saleMode: 'unit',
          orderingMode,
          initialPriceEur: 2,
        })
      return res.body as { id: string }
    }

    async function markSent(supplierId: string, sentAt: Date) {
      const fork = em.fork()
      const order = new SupplierOrder()
      order.supplier = fork.getReference(Supplier, supplierId)
      order.status = 'sent'
      order.sentAt = sentAt
      await fork.persist(order).flush()
    }

    const pickupOf = async (productId: string) => {
      const detail = await request.get(`/shop/products/${productId}`)
      const list = await request.get('/shop/products')
      const fromList = list.body.data.find((p: { id: string }) => p.id === productId)
      return { detail: detail.body, fromList }
    }

    it('a pre-order product of a supplier whose schedule is on carries its pickup day, on the list and on the detail', async () => {
      const { product, supplier } = await makeProduct({ orderingMode: 'pre_order' })
      await setSchedule(supplier.id, FRIDAY_EVERY_WEEK)

      const { detail, fromList } = await pickupOf(product.id)

      const day: string = detail.preOrderPickupDay
      expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(fromList.preOrderPickupDay).toBe(day)
      // The clock is real here: only what holds whatever the day is.
      expect(new Date(`${day}T12:00:00Z`).getUTCDay()).toBe(5)
      const todayInParis = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(
        new Date(),
      )
      const daysAhead = (Date.parse(day) - Date.parse(todayInParis)) / 86_400_000
      expect(daysAhead).toBeGreaterThan(0)
      expect(daysAhead).toBeLessThanOrEqual(14)
      expect(day).toBe(
        supplierPickupDay({
          supplier: { ...FRIDAY_EVERY_WEEK },
          now: new Date(),
          lastSentAt: null,
        }),
      )
    })

    it('no-schedule-no-date: a supplier with no schedule, or a schedule that is off, gives null', async () => {
      const none = await makeProduct({ orderingMode: 'pre_order' })
      const off = await makeProduct({ orderingMode: 'pre_order' })
      await setSchedule(off.supplier.id, { ...FRIDAY_EVERY_WEEK, scheduleEnabled: false })

      for (const { product } of [none, off]) {
        const { detail, fromList } = await pickupOf(product.id)
        expect(detail.preOrderPickupDay).toBeNull()
        expect(fromList.preOrderPickupDay).toBeNull()
        expect(detail.name).toBe('Carrots')
        expect(detail.orderingMode).toBe('pre_order')
      }
    })

    it('an in_store product of a scheduled supplier has no date, a both product has the day', async () => {
      const { supplier, category } = await makeProduct({ orderingMode: 'pre_order' })
      await setSchedule(supplier.id, FRIDAY_EVERY_WEEK)
      const shelf = await addProduct(supplier.id, category.id, 'in_store')
      const both = await addProduct(supplier.id, category.id, 'both')

      expect((await pickupOf(shelf.id)).detail.preOrderPickupDay).toBeNull()
      expect((await pickupOf(shelf.id)).fromList.preOrderPickupDay).toBeNull()
      const bothPickup = await pickupOf(both.id)
      expect(bothPickup.detail.preOrderPickupDay).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(bothPickup.fromList.preOrderPickupDay).toBe(bothPickup.detail.preOrderPickupDay)
    })

    it('fixed queries: the number of queries of the list does not grow with products or suppliers', async () => {
      const connection = app.get(MikroORM).em.getConnection()
      const execute = vi.spyOn(connection, 'execute')
      const countQueries = async () => {
        execute.mockClear()
        await request.get('/shop/products')
        return execute.mock.calls.length
      }

      const { supplier, category } = await makeProduct({ orderingMode: 'pre_order' })
      await setSchedule(supplier.id, FRIDAY_EVERY_WEEK)
      await markSent(supplier.id, new Date('2026-01-01T10:00:00Z'))
      const before = await countQueries()
      // A spy that counts nothing would make this test pass for nothing.
      expect(before).toBeGreaterThan(0)

      for (let index = 0; index < 11; index += 1) {
        await addProduct(supplier.id, category.id, 'pre_order')
      }
      for (let index = 0; index < 2; index += 1) {
        const other = await makeSupplier(`Extra-${index}`)
        await setSchedule(other.id, FRIDAY_EVERY_WEEK)
        await addProduct(other.id, category.id, 'pre_order')
        await markSent(other.id, new Date('2026-01-01T10:00:00Z'))
      }
      const after = await countQueries()

      expect(after).toBe(before)
    })
  })
})
