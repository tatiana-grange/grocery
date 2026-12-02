import type { Browser, Page } from '@playwright/test'
import { expect, newRolePage, test, withRole } from '../fixtures'

test.use(withRole('admin'))

test.beforeEach(async ({ resetDb }) => {
  await resetDb()
})

const PRE_ORDER = 'Panier de légumes du producteur'
const BOTH = 'Carottes en vrac'
const SHELF = 'Pommes Golden'
const DATE_LINE =
  /^À retirer le vendredi \d{1,2}(er)? (janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)$/
const SHELF_LINE = 'Disponible à la prochaine distribution'

/** « Ferme des Prés » livre chaque vendredi, l'envoi part le mercredi à 8 h. */
async function setEveryFridaySchedule(page: Page) {
  await page.goto('/admin/catalog')
  await page.getByTestId('catalog-tab-suppliers').click()
  await page
    .getByTestId('supplier-row-Ferme des Prés')
    .getByTestId('supplier-schedule-edit')
    .click()
  await page.getByTestId('schedule-enabled').click()
  await page.getByTestId('schedule-frequency').selectOption('weekly')
  await page.getByTestId('schedule-week-parity').selectOption('every')
  await page.getByTestId('schedule-distribution-weekday').selectOption('5')
  await page.getByTestId('schedule-sending-weekday').selectOption('3')
  await page.getByTestId('schedule-sending-hour').selectOption('8')
  await page.getByTestId('schedule-save').click()
  await expect(
    page.getByTestId('supplier-row-Ferme des Prés').getByTestId('supplier-next-order'),
  ).not.toHaveText('—')
}

async function asMember(browser: Browser, run: (member: Page) => Promise<void>) {
  const { context, page } = await newRolePage(browser, 'member')
  try {
    await run(page)
  } finally {
    await context.close()
  }
}

const cardOf = (member: Page, name: string) =>
  member.locator('[data-slot="card"]').filter({ hasText: name })

async function openProductPage(member: Page, name: string) {
  await member.goto('/shop')
  await cardOf(member, name).getByTestId('shop-product-card-link').click()
  await expect(member.getByTestId('shop-product-name')).toHaveText(name)
}

test("un membre voit la date de retrait d'un produit en précommande sur la carte et sur la fiche", async ({
  page,
  browser,
}) => {
  await setEveryFridaySchedule(page)

  await asMember(browser, async (member) => {
    await member.goto('/shop')
    const card = cardOf(member, PRE_ORDER)
    await expect(card.getByTestId('shop-pickup-date')).toHaveText(DATE_LINE)
    await expect(card.getByTestId('shop-pickup-shelf')).toHaveCount(0)

    await openProductPage(member, PRE_ORDER)
    await expect(member.getByTestId('shop-pickup-date')).toHaveText(DATE_LINE)
    await expect(member.getByTestId('shop-pickup-shelf')).toHaveCount(0)
  })
})

test('un produit sur stock dit « Disponible à la prochaine distribution »', async ({ browser }) => {
  await asMember(browser, async (member) => {
    await member.goto('/shop')
    const card = cardOf(member, SHELF)
    await expect(card.getByTestId('shop-pickup-shelf')).toHaveText(SHELF_LINE)
    await expect(card.getByTestId('shop-pickup-date')).toHaveCount(0)

    await openProductPage(member, SHELF)
    await expect(member.getByTestId('shop-pickup-shelf')).toHaveText(SHELF_LINE)
    await expect(member.getByTestId('shop-pickup-date')).toHaveCount(0)
  })
})

test('un produit vendu des deux façons montre les deux lignes', async ({ page, browser }) => {
  await setEveryFridaySchedule(page)

  await asMember(browser, async (member) => {
    await member.goto('/shop')
    const lines = cardOf(member, BOTH).getByTestId('shop-pickup')
    await expect(lines.getByTestId('shop-pickup-date')).toHaveText(DATE_LINE)
    await expect(lines.getByTestId('shop-pickup-shelf')).toHaveText(SHELF_LINE)
    // La date d'abord, puis la ligne du rayon.
    await expect(lines.locator('p')).toHaveText([DATE_LINE, SHELF_LINE])

    await openProductPage(member, BOTH)
    await expect(member.getByTestId('shop-pickup-date')).toHaveText(DATE_LINE)
    await expect(member.getByTestId('shop-pickup-shelf')).toHaveText(SHELF_LINE)
  })
})

test("sans rythme, un produit en précommande n'a pas de ligne de retrait", async ({ browser }) => {
  await asMember(browser, async (member) => {
    await member.goto('/shop')
    await expect(cardOf(member, PRE_ORDER)).toBeVisible()
    await expect(cardOf(member, PRE_ORDER).getByTestId('shop-pickup')).toHaveCount(0)

    await openProductPage(member, PRE_ORDER)
    await expect(member.getByTestId('shop-pickup')).toHaveCount(0)
  })
})
