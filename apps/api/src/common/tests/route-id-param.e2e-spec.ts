import { beforeEach, describe, expect, it } from 'vitest'
import { initializeTestApp } from '../../test/helpers/test-app.helper'
import {
  createRequest,
  createSessionFromUser,
  type TestRequest,
} from '../../test/helpers/test-auth.helper'
import { AccountingModule } from '../../modules/accounting/accounting.module'
import { CatalogModule } from '../../modules/catalog/catalog.module'
import { DistributionModule } from '../../modules/distribution/distribution.module'
import { InventoryModule } from '../../modules/inventory/inventory.module'
import { createMemberData } from '../../modules/members/members.factory'
import { MembersModule } from '../../modules/members/members.module'
import { OrdersModule } from '../../modules/orders/orders.module'
import { ParticipationModule } from '../../modules/participation/participation.module'
import { PaymentsModule } from '../../modules/payments/payments.module'
import { PurchasingModule } from '../../modules/purchasing/purchasing.module'
import { WalletModule } from '../../modules/wallet/wallet.module'

const MALFORMED = 'not-an-id'
const SOME_UUID = '00000000-0000-4000-8000-000000000000'

/**
 * One route per module whose id used to be any string. Each takes no body, so a 400 can only
 * come from the id. Before the fix they answered 500, when the database refused the value.
 */
const ROUTES: { module: string; method: 'get' | 'post' | 'del'; path: string }[] = [
  { module: 'catalog (suppliers)', method: 'get', path: `/admin/suppliers/${MALFORMED}` },
  { module: 'catalog (referents)', method: 'get', path: `/admin/referents/${MALFORMED}` },
  {
    module: 'catalog (categories)',
    method: 'post',
    path: `/admin/categories/${MALFORMED}/archive`,
  },
  {
    module: 'catalog (producer categories)',
    method: 'post',
    path: `/admin/producer-categories/${MALFORMED}/archive`,
  },
  { module: 'catalog (products)', method: 'get', path: `/admin/products/${MALFORMED}` },
  { module: 'catalog (shop)', method: 'get', path: `/shop/products/${MALFORMED}` },
  { module: 'distribution', method: 'get', path: `/distribution/members/${MALFORMED}` },
  { module: 'distribution', method: 'get', path: `/distribution/handovers/${MALFORMED}` },
  {
    module: 'inventory',
    method: 'get',
    path: `/admin/inventory/products/${MALFORMED}/stock`,
  },
  { module: 'members', method: 'get', path: `/admin/members/${MALFORMED}` },
  { module: 'orders (cart)', method: 'del', path: `/cart/lines/${MALFORMED}` },
  {
    module: 'participation',
    method: 'del',
    path: `/admin/slots/${SOME_UUID}/signups/${MALFORMED}`,
  },
  {
    module: 'purchasing',
    method: 'get',
    path: `/admin/purchasing/supplier-orders/${MALFORMED}`,
  },
  {
    module: 'purchasing',
    method: 'post',
    path: `/admin/suppliers/${MALFORMED}/purchasing/aggregate`,
  },
  { module: 'wallet', method: 'get', path: `/wallet/members/${MALFORMED}` },
]

describe('malformed route ids (e2e)', () => {
  let request: TestRequest
  let admin: ReturnType<typeof createSessionFromUser>

  beforeEach(async (context) => {
    const { orm, app } = await initializeTestApp(
      { orm: context.orm },
      {
        imports: [
          AccountingModule,
          CatalogModule,
          DistributionModule,
          InventoryModule,
          MembersModule,
          OrdersModule,
          ParticipationModule,
          PaymentsModule,
          PurchasingModule,
          WalletModule,
        ],
      },
    )
    context.app = app
    request = createRequest(app)
    const { user } = await createMemberData(orm.em.fork(), {
      user: { name: 'Admin', email: `admin-${Math.random().toString(36).slice(2)}@example.com` },
      roles: ['member', 'admin', 'distributor'],
      status: 'active',
    })
    admin = createSessionFromUser(user)
  })

  it.each(ROUTES)('$module: $method $path answers 400', async ({ method, path }) => {
    const response = await request.withSession(admin)[method](path)

    expect(response.status).toBe(400)
  })
})
