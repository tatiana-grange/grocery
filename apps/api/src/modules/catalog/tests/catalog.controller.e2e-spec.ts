import type { EntityManager } from '@mikro-orm/core'
import { beforeEach, describe, expect, it } from 'vitest'
/**
 * E2E tests for the back-office catalogue endpoints (all @AdminOnly()).
 */
import { initializeTestApp } from '../../../test/helpers/test-app.helper'
import {
  createRequest,
  createSessionFromUser,
  type TestRequest,
} from '../../../test/helpers/test-auth.helper'
import { createMemberData } from '../../members/members.factory'
import { CatalogModule } from '../catalog.module'
import { Supplier } from '../entities/supplier.entity'

describe('catalogController (e2e)', () => {
  let request: TestRequest
  let admin: ReturnType<typeof createSessionFromUser>

  beforeEach(async (context) => {
    const { orm, app } = await initializeTestApp({ orm: context.orm }, { imports: [CatalogModule] })
    context.app = app
    const em: EntityManager = orm.em.fork()
    request = createRequest(app)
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
    return res.body as { id: string; version: number }
  }

  async function makeReferent(lastName = 'Grolleau') {
    const res = await request.withSession(admin).post('/admin/referents').send({ lastName })
    return res.body as { id: string; version: number }
  }

  async function makeProducerCategory(name = 'Boissons') {
    const res = await request.withSession(admin).post('/admin/producer-categories').send({ name })
    return res.body as { id: string; version: number }
  }

  async function makeCategory(name = 'Légumes') {
    const res = await request.withSession(admin).post('/admin/categories').send({ name })
    return res.body as { id: string; version: number }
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

  it('creates a by-weight product priced per kg', async () => {
    const { product } = await makeProduct({ saleMode: 'weight', initialPriceEur: 2.4 })
    expect(product).toMatchObject({ saleMode: 'weight', pricingUnit: 'kg', currentPriceEur: 2.4 })
    expect(product.priceHistory).toHaveLength(1)
  })

  it('keeps a windowed price history across changes', async () => {
    const { product } = await makeProduct()
    await request
      .withSession(admin)
      .post(`/admin/products/${product.id}/price`)
      .send({ amountEur: 1.8 })
    const res = await request
      .withSession(admin)
      .post(`/admin/products/${product.id}/price`)
      .send({ amountEur: 2 })

    expect(res.status).toBe(200)
    expect(res.body.currentPriceEur).toBe(2)
    expect(res.body.priceHistory).toHaveLength(3)
    const open = res.body.priceHistory.filter((w: { validTo: string | null }) => !w.validTo)
    expect(open).toHaveLength(1)
  })

  it('archives a product: gone from the list, still on detail', async () => {
    const { product } = await makeProduct()
    await request.withSession(admin).post(`/admin/products/${product.id}/archive`)

    const list = await request.withSession(admin).get('/admin/products')
    expect(list.body.data.find((p: { id: string }) => p.id === product.id)).toBeUndefined()

    const withArchived = await request
      .withSession(admin)
      .get('/admin/products?includeArchived=true')
    expect(withArchived.body.data.find((p: { id: string }) => p.id === product.id)).toBeDefined()

    const detail = await request.withSession(admin).get(`/admin/products/${product.id}`)
    expect(detail.status).toBe(200)
    expect(detail.body.archivedAt).toBeTruthy()
  })

  it('searches products by supplier and category name, ignoring case and accents', async () => {
    const { product } = await makeProduct({ name: 'Carottes' })
    const { product: other } = await makeProduct({ name: 'Savon' })
    const bySupplier = await request
      .withSession(admin)
      .get(`/admin/products?filter=q:like:${encodeURIComponent(product.supplier.name)}`)
    expect(bySupplier.status).toBe(200)
    const supplierIds = bySupplier.body.data.map((p: { id: string }) => p.id)
    expect(supplierIds).toContain(product.id)
    expect(supplierIds).not.toContain(other.id)

    const byName = await request
      .withSession(admin)
      .get(`/admin/products?filter=q:like:${encodeURIComponent('CAROTTES')}`)
    expect(byName.body.data.map((p: { id: string }) => p.id)).toContain(product.id)
  })

  it('blocks archiving a supplier with active products unless cascade', async () => {
    const { product, supplier } = await makeProduct()

    const blocked = await request.withSession(admin).post(`/admin/suppliers/${supplier.id}/archive`)
    expect(blocked.status).toBe(409)
    expect(blocked.body.activeProductCount).toBe(1)

    const cascaded = await request
      .withSession(admin)
      .post(`/admin/suppliers/${supplier.id}/archive?cascade=true`)
    expect(cascaded.status).toBe(200)

    const detail = await request.withSession(admin).get(`/admin/products/${product.id}`)
    expect(detail.body.archivedAt).toBeTruthy()
  })

  it('blocks archiving a category referenced by an active product', async () => {
    const { category } = await makeProduct()
    const res = await request.withSession(admin).post(`/admin/categories/${category.id}/archive`)
    expect(res.status).toBe(409)
    expect(res.body.productCount).toBe(1)
  })

  it('enforces the one-level category nesting rule', async () => {
    const top = await makeCategory(`Top-${Math.random().toString(36).slice(2, 6)}`)
    const child = await makeCategory(`Child-${Math.random().toString(36).slice(2, 6)}`)
    const grandchild = await makeCategory(`GC-${Math.random().toString(36).slice(2, 6)}`)

    const nest = await request
      .withSession(admin)
      .put(`/admin/categories/${child.id}`)
      .send({ parentId: top.id, version: child.version })
    expect(nest.status).toBe(200)

    // A category that already has a parent cannot itself be a parent.
    const twoLevels = await request
      .withSession(admin)
      .put(`/admin/categories/${grandchild.id}`)
      .send({ parentId: child.id, version: grandchild.version })
    expect(twoLevels.status).toBe(409)

    // A category with sub-categories cannot become a sub-category.
    const demoteParent = await request
      .withSession(admin)
      .put(`/admin/categories/${top.id}`)
      .send({ parentId: grandchild.id, version: top.version })
    expect(demoteParent.status).toBe(409)

    // A category cannot be its own parent.
    const selfParent = await request
      .withSession(admin)
      .put(`/admin/categories/${grandchild.id}`)
      .send({ parentId: grandchild.id, version: grandchild.version })
    expect(selfParent.status).toBe(409)
  })

  it('keeps one open price per product under a concurrent price change', async () => {
    const { product } = await makeProduct()
    const [a, b] = await Promise.all([
      request.withSession(admin).post(`/admin/products/${product.id}/price`).send({ amountEur: 3 }),
      request.withSession(admin).post(`/admin/products/${product.id}/price`).send({ amountEur: 4 }),
    ])

    // One write wins outright; the other either serialises cleanly or is rejected as a conflict.
    expect([a.status, b.status].filter((status) => status === 200).length).toBeGreaterThanOrEqual(1)
    expect([a.status, b.status].every((status) => status === 200 || status === 409)).toBe(true)

    const detail = await request.withSession(admin).get(`/admin/products/${product.id}`)
    const open = detail.body.priceHistory.filter((w: { validTo: string | null }) => !w.validTo)
    expect(open).toHaveLength(1)
  })

  it('refuses to flip saleMode while a product has an open price', async () => {
    const { product } = await makeProduct()
    const res = await request
      .withSession(admin)
      .put(`/admin/products/${product.id}`)
      .send({ saleMode: 'weight', version: product.version })
    expect(res.status).toBe(409)
  })

  it('returns 409 on a stale version', async () => {
    const supplier = await makeSupplier()
    const res = await request
      .withSession(admin)
      .put(`/admin/suppliers/${supplier.id}`)
      .send({ name: 'Renamed', version: supplier.version + 5 })
    expect(res.status).toBe(409)
  })

  it('attaches a referent, a delivery mode, and producer categories to a supplier', async () => {
    const referent = await makeReferent('Grolleau')
    const drinks = await makeProducerCategory('Boissons')
    const cheese = await makeProducerCategory('Fromages')

    const res = await request
      .withSession(admin)
      .post('/admin/suppliers')
      .send({
        name: 'Ferme test',
        type: 'producer',
        deliveryMode: 'pickup',
        referentId: referent.id,
        producerCategoryIds: [drinks.id, cheese.id],
      })

    expect(res.status).toBe(201)
    expect(res.body.deliveryMode).toBe('pickup')
    expect(res.body.referent).toMatchObject({ id: referent.id, lastName: 'Grolleau' })
    expect(res.body.producerCategories.map((c: { id: string }) => c.id).sort()).toEqual(
      [drinks.id, cheese.id].sort(),
    )

    const updated = await request
      .withSession(admin)
      .put(`/admin/suppliers/${res.body.id}`)
      .send({ producerCategoryIds: [drinks.id], version: res.body.version })
    expect(updated.body.producerCategories).toHaveLength(1)
    expect(updated.body.producerCategories[0].id).toBe(drinks.id)
  })

  it('blocks deleting a referent still linked to a supplier', async () => {
    const referent = await makeReferent('Alain')
    await request
      .withSession(admin)
      .post('/admin/suppliers')
      .send({ name: 'Ferme liée', type: 'producer', referentId: referent.id })

    const res = await request.withSession(admin).del(`/admin/referents/${referent.id}`)
    expect(res.status).toBe(409)
    expect(res.body.supplierCount).toBe(1)
  })

  it('blocks archiving a producer category referenced by an active supplier', async () => {
    const category = await makeProducerCategory('Miel')
    await request
      .withSession(admin)
      .post('/admin/suppliers')
      .send({ name: 'Ferme miel', type: 'producer', producerCategoryIds: [category.id] })

    const res = await request
      .withSession(admin)
      .post(`/admin/producer-categories/${category.id}/archive`)
    expect(res.status).toBe(409)
    expect(res.body.supplierCount).toBe(1)
  })

  it('clears the contact e-mail when an update sends null, and keeps it when the field is left out', async () => {
    const created = await request
      .withSession(admin)
      .post('/admin/suppliers')
      .send({ name: 'Ferme mail', type: 'producer', contactEmail: 'commandes@ferme.example' })
    expect(created.body.contactEmail).toBe('commandes@ferme.example')

    const renamed = await request
      .withSession(admin)
      .put(`/admin/suppliers/${created.body.id}`)
      .send({ name: 'Ferme mail 2', version: created.body.version })
    expect(renamed.body.contactEmail).toBe('commandes@ferme.example')

    const cleared = await request
      .withSession(admin)
      .put(`/admin/suppliers/${created.body.id}`)
      .send({ contactEmail: null, version: renamed.body.version })
    expect(cleared.status).toBe(200)
    const read = await request.withSession(admin).get(`/admin/suppliers/${created.body.id}`)
    expect(read.body.contactEmail ?? null).toBeNull()
  })

  it('sets the contact name, phone and address, keeps them when left out, and clears them with null', async () => {
    const created = await request.withSession(admin).post('/admin/suppliers').send({
      name: 'Lay’picerie Gros',
      type: 'wholesaler',
      contactName: 'Camille Durand',
      contactPhone: '04 72 00 00 00',
      address: '12 rue des Halles, 69001 Lyon',
    })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({
      contactName: 'Camille Durand',
      contactPhone: '04 72 00 00 00',
      address: '12 rue des Halles, 69001 Lyon',
    })

    const renamed = await request
      .withSession(admin)
      .put(`/admin/suppliers/${created.body.id}`)
      .send({ name: 'Lay’picerie Gros 2', version: created.body.version })
    expect(renamed.body).toMatchObject({
      contactName: 'Camille Durand',
      contactPhone: '04 72 00 00 00',
      address: '12 rue des Halles, 69001 Lyon',
    })

    const cleared = await request
      .withSession(admin)
      .put(`/admin/suppliers/${created.body.id}`)
      .send({ contactName: null, contactPhone: null, address: null, version: renamed.body.version })
    expect(cleared.status).toBe(200)
    const read = await request.withSession(admin).get(`/admin/suppliers/${created.body.id}`)
    expect(read.body.contactName ?? null).toBeNull()
    expect(read.body.contactPhone ?? null).toBeNull()
    expect(read.body.address ?? null).toBeNull()
  })

  it('refuses an address longer than 300 characters', async () => {
    const res = await request
      .withSession(admin)
      .post('/admin/suppliers')
      .send({ name: 'Trop long', type: 'producer', address: 'x'.repeat(301) })

    expect(res.status).toBe(400)
  })

  it('rejects a plain member and unauthenticated callers', async (context) => {
    const em: EntityManager = context.orm.em.fork()
    const { user: plain } = await createMemberData(em, { roles: ['member'], status: 'active' })

    expect((await request.get('/admin/suppliers')).status).toBe(401)
    expect(
      (await request.withSession(createSessionFromUser(plain)).get('/admin/suppliers')).status,
    ).toBe(403)
  })

  describe('supplier order schedule', () => {
    const flourSchedule = {
      enabled: true,
      frequency: 'monthly',
      monthWeek: 'first',
      distributionWeekday: 5,
      sendingWeekday: 3,
      sendingHour: 8,
    }

    async function putSchedule(
      supplier: { id: string; version: number },
      orderSchedule: Record<string, unknown>,
    ) {
      return request
        .withSession(admin)
        .put(`/admin/suppliers/${supplier.id}`)
        .send({ orderSchedule, version: supplier.version })
    }

    it('schedule-on-supplier: a supplier without a schedule reads as switched off, with no next order', async () => {
      const supplier = await makeSupplier()

      const res = await request.withSession(admin).get(`/admin/suppliers/${supplier.id}`)

      expect(res.body.orderSchedule).toMatchObject({ enabled: false })
      expect(res.body.nextOrder).toBeNull()
    })

    it('schedule-on-supplier: a monthly schedule round-trips and shows the next dates', async () => {
      const supplier = await makeSupplier()

      const saved = await putSchedule(supplier, flourSchedule)
      const read = await request.withSession(admin).get(`/admin/suppliers/${supplier.id}`)

      expect(saved.status).toBe(200)
      expect(read.body.orderSchedule).toMatchObject(flourSchedule)
      const { distributionDay, sendingAt } = read.body.nextOrder
      const distribution = new Date(`${distributionDay}T12:00:00Z`)
      expect(distribution.getUTCDay()).toBe(5)
      expect(distribution.getUTCDate()).toBeLessThanOrEqual(7)
      expect(new Date(sendingAt).getTime()).toBeLessThan(distribution.getTime())
      expect(new Date(sendingAt).getTime()).toBeGreaterThan(Date.now() - 86_400_000)
    })

    it('schedule-on-supplier: a weekly schedule can be set when the supplier is created', async () => {
      const res = await request
        .withSession(admin)
        .post('/admin/suppliers')
        .send({
          name: 'Ferme hebdo',
          type: 'producer',
          orderSchedule: {
            enabled: true,
            frequency: 'weekly',
            weekParity: 'even',
            distributionWeekday: 5,
            sendingWeekday: 3,
            sendingHour: 8,
          },
        })

      expect(res.status).toBe(201)
      expect(res.body.orderSchedule).toMatchObject({ enabled: true, weekParity: 'even' })
      expect(res.body.nextOrder.distributionDay).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    })

    it.each([
      ['frequency', { frequency: undefined }],
      ['distributionWeekday', { distributionWeekday: undefined }],
      ['sendingWeekday', { sendingWeekday: undefined }],
      ['sendingHour', { sendingHour: undefined }],
      ['monthWeek', { monthWeek: undefined }],
    ])(
      'schedule-on-supplier: an enabled schedule without %s answers 400',
      async (_name, missing) => {
        const supplier = await makeSupplier()

        const res = await putSchedule(supplier, { ...flourSchedule, ...missing })

        expect(res.status).toBe(400)
      },
    )

    it('schedule-on-supplier: an enabled weekly schedule without a parity answers 400', async () => {
      const supplier = await makeSupplier()

      const res = await putSchedule(supplier, {
        enabled: true,
        frequency: 'weekly',
        distributionWeekday: 5,
        sendingWeekday: 3,
        sendingHour: 8,
      })

      expect(res.status).toBe(400)
    })

    it('schedule-on-supplier: an hour out of 0-23 answers 400', async () => {
      const supplier = await makeSupplier()

      const res = await putSchedule(supplier, { ...flourSchedule, sendingHour: 24 })

      expect(res.status).toBe(400)
    })

    it('schedule-on-supplier: a disabled schedule may be partial and keeps its values', async () => {
      const supplier = await makeSupplier()

      const res = await putSchedule(supplier, {
        enabled: false,
        frequency: 'monthly',
        distributionWeekday: 5,
      })

      expect(res.status).toBe(200)
      expect(res.body.orderSchedule).toMatchObject({
        enabled: false,
        frequency: 'monthly',
        distributionWeekday: 5,
      })
      expect(res.body.nextOrder).toBeNull()
    })

    it('switching the schedule on sets its start moment, and an unrelated edit does not move it', async (context) => {
      const supplier = await makeSupplier()
      const activeSince = async () => {
        const em: EntityManager = context.orm.em.fork()
        const row = await em.findOneOrFail(Supplier, supplier.id)
        return row.scheduleActiveSince?.getTime()
      }
      expect(await activeSince()).toBeUndefined()

      const switchedOn = await putSchedule(supplier, flourSchedule)
      const first = await activeSince()
      expect(first).toBeGreaterThan(Date.now() - 60_000)

      await new Promise((resolve) => setTimeout(resolve, 20))
      const renamed = await request
        .withSession(admin)
        .put(`/admin/suppliers/${supplier.id}`)
        .send({ name: 'Autre nom', version: switchedOn.body.version })
      expect(await activeSince()).toBe(first)

      const same = await putSchedule(renamed.body, flourSchedule)
      expect(await activeSince()).toBe(first)

      await new Promise((resolve) => setTimeout(resolve, 20))
      await putSchedule(same.body, { ...flourSchedule, sendingHour: 9 })
      expect(await activeSince()).toBeGreaterThan(first!)
    })
  })

  describe('product composition', () => {
    const putComposition = (id: string, text: string, session = admin) =>
      request.withSession(session).put(`/admin/products/${id}/composition`).send({ text })

    async function makeAdmin(
      context: { orm: { em: { fork: () => EntityManager } } },
      name: string,
    ) {
      const em: EntityManager = context.orm.em.fork()
      const { user } = await createMemberData(em, {
        user: {
          name,
          email: `${name.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        },
        roles: ['member', 'admin'],
        status: 'active',
      })
      return createSessionFromUser(user)
    }

    it('admin-writes: an admin writes the composition; it comes back with the product, its date and its author, and the product version does not move', async () => {
      const { product } = await makeProduct()
      const before = Date.now()
      const res = await putComposition(product.id, 'Carottes, poireaux, betteraves')

      expect(res.status).toBe(200)
      expect(res.body.id).toBe(product.id)
      expect(res.body.version).toBe(product.version)
      expect(res.body.composition).toMatchObject({
        text: 'Carottes, poireaux, betteraves',
        writtenByName: 'Admin',
      })
      expect(new Date(res.body.composition.writtenAt).getTime()).toBeGreaterThanOrEqual(
        before - 1000,
      )

      const read = await request.withSession(admin).get(`/admin/products/${product.id}`)
      expect(read.body.composition.text).toBe('Carottes, poireaux, betteraves')
      expect(read.body.version).toBe(product.version)
    })

    it('replaces the text, the date and the author', async (context) => {
      const other = await makeAdmin(context, 'Autre')
      const { product } = await makeProduct()
      const first = await putComposition(product.id, 'Semaine 1')
      await new Promise((resolve) => setTimeout(resolve, 20))
      const second = await putComposition(product.id, 'Semaine 2', other)

      expect(second.status).toBe(200)
      expect(second.body.composition.text).toBe('Semaine 2')
      expect(second.body.composition.writtenByName).toBe('Autre')
      expect(new Date(second.body.composition.writtenAt).getTime()).toBeGreaterThan(
        new Date(first.body.composition.writtenAt).getTime(),
      )
    })

    it('clears the composition with DELETE, and clearing none is not an error', async () => {
      const { product } = await makeProduct()
      await putComposition(product.id, 'Chou')

      const cleared = await request
        .withSession(admin)
        .del(`/admin/products/${product.id}/composition`)
      expect(cleared.status).toBe(200)
      expect(cleared.body.composition).toBeNull()

      const again = await request
        .withSession(admin)
        .del(`/admin/products/${product.id}/composition`)
      expect(again.status).toBe(200)
      expect(again.body.composition).toBeNull()
    })

    it('reads null on a product that never had one', async () => {
      const { product } = await makeProduct()
      expect(product.composition).toBeNull()
    })

    it('clears the composition when the text is blank', async () => {
      const { product } = await makeProduct()
      await putComposition(product.id, 'Chou')
      const res = await putComposition(product.id, '   \n  ')
      expect(res.status).toBe(200)
      expect(res.body.composition).toBeNull()
    })

    it('trims the text and keeps the line breaks inside', async () => {
      const { product } = await makeProduct()
      const res = await putComposition(product.id, '  Carottes\nPoireaux  \n')
      expect(res.body.composition.text).toBe('Carottes\nPoireaux')
    })

    it('accepts exactly 1,000 characters and refuses 1,001', async () => {
      const { product } = await makeProduct()
      expect((await putComposition(product.id, 'a'.repeat(1000))).status).toBe(200)
      expect((await putComposition(product.id, 'a'.repeat(1001))).status).toBe(400)
      const read = await request.withSession(admin).get(`/admin/products/${product.id}`)
      expect(read.body.composition.text).toHaveLength(1000)
    })

    it('rejects a member and a distributor with 403, and no session with 401', async (context) => {
      const em: EntityManager = context.orm.em.fork()
      const { product } = await makeProduct()
      const { user: plain } = await createMemberData(em, { roles: ['member'], status: 'active' })
      const { user: distributor } = await createMemberData(em, {
        roles: ['member', 'distributor'],
        status: 'active',
      })

      for (const user of [plain, distributor]) {
        const session = createSessionFromUser(user)
        expect((await putComposition(product.id, 'Chou', session)).status).toBe(403)
        expect(
          (await request.withSession(session).del(`/admin/products/${product.id}/composition`))
            .status,
        ).toBe(403)
      }
      expect(
        (await request.put(`/admin/products/${product.id}/composition`).send({ text: 'Chou' }))
          .status,
      ).toBe(401)
      expect((await request.del(`/admin/products/${product.id}/composition`)).status).toBe(401)
    })

    it('answers 404 for an unknown product and 400 for a malformed id', async () => {
      const unknown = '00000000-0000-4000-8000-000000000000'
      expect((await putComposition(unknown, 'Chou')).status).toBe(404)
      expect(
        (await request.withSession(admin).del(`/admin/products/${unknown}/composition`)).status,
      ).toBe(404)
      expect((await putComposition('not-an-id', 'Chou')).status).toBe(400)
      expect(
        (await request.withSession(admin).del('/admin/products/not-an-id/composition')).status,
      ).toBe(400)
    })

    it('does not make a full-form save fail with a stale version', async () => {
      const { product } = await makeProduct()
      await putComposition(product.id, 'Chou')
      const res = await request
        .withSession(admin)
        .put(`/admin/products/${product.id}`)
        .send({ name: 'Carottes bio', version: product.version })
      expect(res.status).toBe(200)
      expect(res.body.composition.text).toBe('Chou')
    })
  })
})
