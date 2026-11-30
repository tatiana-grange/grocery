import { expect, newRolePage, test, withRole } from '../fixtures'

type Page = import('@playwright/test').Page

const NEWCOMER_NAME = 'Nina Newcomer'

/** Puts "Pain de campagne" (3,20 €, en rayon) in the signed-in member's cart. */
async function addBreadToCart(page: Page) {
  await page.goto('/shop')
  await page.getByTestId('shop-search').fill('Pain de campagne')
  await page.getByTestId('shop-search').press('Enter')
  await page.getByTestId('shop-product-card-name').filter({ hasText: 'Pain de campagne' }).click()
  await expect(page.getByTestId('page-shop-product-detail')).toBeVisible()
  await page.getByTestId('add-to-cart-submit').click()
}

async function openExpress(page: Page, name: string) {
  await page.goto('/distribution')
  await page.getByTestId('distribution-member-search').fill(name)
  await page.locator('[data-testid^="distribution-member-row-"]').filter({ hasText: name }).click()
  await page.getByTestId('distribution-start-express').click()
  await expect(page.getByTestId('page-express-order')).toBeVisible()
}

test.beforeEach(async ({ resetDb }) => {
  await resetDb()
})

/** L'adhésion annuelle s'ajoute au premier achat de l'année, en ligne comme au comptoir. */
test.describe('adhésion annuelle en ligne', () => {
  test.use(withRole('newcomer'))

  test("le panier de la nouvelle adhérente montre la ligne d'adhésion et la validation attend une formule", async ({
    page,
  }) => {
    await addBreadToCart(page)
    await page.goto('/cart')

    await expect(page.getByTestId('membership-line')).toBeVisible()
    await expect(page.getByTestId('membership-line-amount')).toContainText('à choisir')
    await expect(page.getByTestId('cart-checkout')).toBeDisabled()

    await page.getByTestId('membership-category-single').click()

    await expect(page.getByTestId('membership-line-amount')).toContainText('5.00')
    // 3,20 € de pain + 5,00 € d'adhésion.
    await expect(page.getByTestId('cart-total')).toContainText('8.20')
    await expect(page.getByTestId('cart-checkout')).toBeEnabled()
  })

  test('avec Personne seule, la commande passe et le compte montre l’année réglée', async ({
    page,
  }) => {
    await addBreadToCart(page)
    await page.goto('/cart')
    await page.getByTestId('membership-category-single').click()
    await page.getByTestId('cart-checkout').click()

    await expect(page.getByTestId('checkout-confirmation')).toBeVisible()
    await expect(page.getByTestId('checkout-membership')).toContainText('5.00')

    await page.goto('/account')
    await expect(page.getByTestId('account-membership')).toContainText('réglée')
    await expect(page.getByTestId('account-membership')).toContainText('Personne seule')

    // La commande suivante ne porte plus l'adhésion.
    await addBreadToCart(page)
    await page.goto('/cart')
    await expect(page.getByTestId('membership-line')).toHaveCount(0)
  })
})

test.describe('adhésion annuelle au comptoir', () => {
  test.use(withRole('distributor'))

  test('le distributeur doit choisir la formule avant de valider la vente', async ({ page }) => {
    await openExpress(page, NEWCOMER_NAME)
    await page.getByTestId('express-product-search').fill('Miel')
    await page.locator('[data-testid^="express-product-option-"]').first().click()

    await expect(page.getByTestId('membership-line')).toBeVisible()
    await expect(page.getByTestId('express-submit')).toBeDisabled()

    await page.getByTestId('membership-category-household').click()
    // 7 € de miel + 10 € d'adhésion.
    await expect(page.getByTestId('express-total')).toContainText('17')
    await page.getByTestId('express-submit').click()
    await expect(page.getByTestId('handover-receipt')).toBeVisible()

    // 30 € − 17 € = 13 €.
    await page.goto('/distribution')
    await page.getByTestId('distribution-member-search').fill(NEWCOMER_NAME)
    await expect(
      page.locator('[data-testid^="distribution-member-row-"]').filter({ hasText: NEWCOMER_NAME }),
    ).toContainText('13')
  })
})

test.describe('montants de l’adhésion', () => {
  test.use(withRole('admin'))

  test('un admin change les montants et le panier de la nouvelle adhérente affiche le nouveau', async ({
    page,
    browser,
  }) => {
    await page.goto('/admin/members')
    await page.getByTestId('membership-amounts-open').click()
    await page.getByTestId('membership-amounts-household').fill('12')
    await page.getByTestId('membership-amounts-single').fill('6')
    await page.getByTestId('membership-amounts-save').click()
    await expect(page.getByTestId('membership-amounts-save')).toBeHidden()

    const newcomer = await newRolePage(browser, 'newcomer')
    try {
      await addBreadToCart(newcomer.page)
      await newcomer.page.goto('/cart')
      await newcomer.page.getByTestId('membership-category-single').click()
      await expect(newcomer.page.getByTestId('membership-line-amount')).toContainText('6.00')
    } finally {
      await newcomer.context.close()
    }
  })
})
