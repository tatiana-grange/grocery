import type { Locator, Page } from '@playwright/test'
import { E2E_ORDER_MAIL, E2E_PURCHASING } from '../../api/src/seeders/e2e.fixtures'
import { E2E_USERS } from '../env'
import { expect, newRolePage, test, withRole } from '../fixtures'
import { clearMailbox, readMessagesTo } from '../maildev'
import { findSlotCard, findSlotIdByLabel, signUpAs } from '../participation'

const DAY_MS = 24 * 60 * 60 * 1000
const SUPPLIER_NAME = 'Fournisseur Achats E2E'
const ROLE_LABEL = 'Retrait de la commande E2E'

test.use(withRole('admin'))

test.beforeEach(async ({ resetDb }) => {
  await resetDb()
  await clearMailbox()
})

/** `yyyy-mm-dd` in the browser's own zone, which is what a date input holds. */
function localDate(daysAhead: number): string {
  const date = new Date(Date.now() + daysAhead * DAY_MS)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function slotRow(page: Page, roleLabel: string): Locator {
  return page.locator('[data-testid^="slot-row-"]').filter({ hasText: roleLabel })
}

async function createSlotWithSupplier(page: Page, supplierName: string): Promise<void> {
  await page.goto('/admin/slots')
  await page.getByTestId('slots-new').click()
  await page.getByTestId('slot-form-role').fill(ROLE_LABEL)
  await page.getByTestId('slot-form-date').fill(localDate(15))
  await page.getByTestId('slot-form-start').fill('10:00')
  await page.getByTestId('slot-form-end').fill('12:00')
  await page.getByTestId('slot-form-places').fill('2')
  await page.getByTestId('slot-form-supplier').selectOption({ label: supplierName })
  await page.getByTestId('slot-form-submit').click()
}

test("l'admin rattache un créneau à un fournisseur", async ({ page }) => {
  await createSlotWithSupplier(page, SUPPLIER_NAME)

  const row = slotRow(page, ROLE_LABEL)
  await expect(row.getByTestId('row-supplier')).toHaveText(SUPPLIER_NAME)

  await row.getByTestId('row-open').click()
  await expect(page.getByTestId('slot-detail-supplier')).toContainText(SUPPLIER_NAME)

  await page.getByTestId('slot-detail-edit').click()
  await expect(page.getByTestId('slot-form-supplier')).toHaveValue(/.+/)
  await page.getByTestId('slot-form-supplier').selectOption({ label: 'Aucun fournisseur' })
  await page.getByTestId('slot-form-submit').click()

  await expect(page.getByTestId('slot-detail-supplier')).toHaveCount(0)
  await page.goto('/admin/slots')
  await expect(slotRow(page, ROLE_LABEL).getByTestId('row-supplier')).toHaveText('—')
})

test("l'admin renseigne puis efface le contact et l'adresse d'un fournisseur", async ({ page }) => {
  await page.goto('/admin/catalog')
  await page.getByTestId('catalog-tab-suppliers').click()
  const row = page.getByTestId(`supplier-row-${E2E_ORDER_MAIL.supplierName}`)

  await row.getByTestId('supplier-edit').click()
  await page.getByTestId('supplier-contact-name').fill('Camille Durand')
  await page.getByTestId('supplier-contact-phone').fill('04 72 00 00 00')
  await page.getByTestId('supplier-address').fill('12 rue des Halles, 69001 Lyon')
  await page.getByTestId('supplier-save').click()
  await expect(page.getByTestId('supplier-save')).toHaveCount(0)

  await row.getByTestId('supplier-edit').click()
  await expect(page.getByTestId('supplier-contact-name')).toHaveValue('Camille Durand')
  await expect(page.getByTestId('supplier-contact-phone')).toHaveValue('04 72 00 00 00')
  await expect(page.getByTestId('supplier-address')).toHaveValue('12 rue des Halles, 69001 Lyon')

  await page.getByTestId('supplier-contact-name').fill('')
  await page.getByTestId('supplier-contact-phone').fill('')
  await page.getByTestId('supplier-address').fill('')
  await page.getByTestId('supplier-save').click()
  await expect(page.getByTestId('supplier-save')).toHaveCount(0)

  await row.getByTestId('supplier-edit').click()
  await expect(page.getByTestId('supplier-contact-name')).toHaveValue('')
  await expect(page.getByTestId('supplier-contact-phone')).toHaveValue('')
  await expect(page.getByTestId('supplier-address')).toHaveValue('')
})

const PICKUP_SUBJECT = `Commande à récupérer : ${E2E_PURCHASING.supplierName}`

/** The admin aggregates the supplier's pre-orders and sends the order, by hand. */
async function aggregateAndSend(page: Page, supplierName: string): Promise<void> {
  await page.goto('/admin/catalog')
  await page.getByTestId('catalog-tab-suppliers').click()
  await page.getByTestId(`supplier-row-${supplierName}`).getByTestId('supplier-aggregate').click()
  await expect(page.getByTestId('page-supplier-order-detail')).toBeVisible()
  await page.getByTestId('supplier-order-send').click()
  await expect(page.getByTestId('supplier-order-status')).toHaveText('Envoyée')
}

test("la commande part aux inscrits, puis à celui qui s'inscrit après", async ({
  page,
  browser,
}) => {
  await createSlotWithSupplier(page, E2E_PURCHASING.supplierName)
  await expect(slotRow(page, ROLE_LABEL)).toBeVisible()
  const slotId = await findSlotIdByLabel(ROLE_LABEL)
  await signUpAs('member', slotId)

  await aggregateAndSend(page, E2E_PURCHASING.supplierName)

  const [memberMail] = await readMessagesTo(E2E_USERS.member)
  expect(memberMail.subject).toBe(PICKUP_SUBJECT)
  expect(memberMail.text).toContain(E2E_PURCHASING.unitProductName)

  const { context, page: distributorPage } = await newRolePage(browser, 'distributor')
  await distributorPage.goto('/participation')
  await findSlotCard(distributorPage, ROLE_LABEL).getByTestId('slot-signup').click()
  await expect(findSlotCard(distributorPage, ROLE_LABEL).getByTestId('slot-signup')).toBeDisabled()
  await context.close()

  const [lateMail] = await readMessagesTo(E2E_USERS.distributor)
  expect(lateMail.subject).toBe(PICKUP_SUBJECT)
  expect(lateMail.text).toContain(E2E_PURCHASING.unitProductName)
})

test('le fournisseur est verrouillé', async ({ page }) => {
  await createSlotWithSupplier(page, E2E_PURCHASING.supplierName)
  await expect(slotRow(page, ROLE_LABEL)).toBeVisible()
  const slotId = await findSlotIdByLabel(ROLE_LABEL)
  await signUpAs('member', slotId)
  await aggregateAndSend(page, E2E_PURCHASING.supplierName)

  await page.goto(`/admin/slots/${slotId}`)
  await page.getByTestId('slot-detail-edit').click()

  await expect(page.getByTestId('slot-form-supplier')).toBeDisabled()
  await expect(page.getByTestId('slot-form-supplier-locked')).toContainText(
    'est déjà partie aux inscrits',
  )

  await page.getByTestId('slot-form-role').fill('Retrait renommé E2E')
  await page.getByTestId('slot-form-submit').click()
  await expect(page.getByTestId('slot-form-dialog')).toHaveCount(0)
  await expect(page.getByTestId('slot-detail-supplier')).toContainText(E2E_PURCHASING.supplierName)
})
