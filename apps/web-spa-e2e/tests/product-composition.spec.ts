import { E2E_USER_NAMES } from '../env'
import { expect, newRolePage, test, withRole } from '../fixtures'

test.use(withRole('admin'))

test.beforeEach(async ({ resetDb }) => {
  await resetDb()
})

async function openSeededProduct(page: import('@playwright/test').Page, name: string) {
  await page.goto('/admin/catalog')
  await page.getByTestId(`product-row-${name}`).getByTestId('product-row-open').click()
  await expect(page.getByTestId('page-product-detail')).toBeVisible()
}

async function writeComposition(page: import('@playwright/test').Page, text: string) {
  await page.getByTestId('product-composition-text').fill(text)
  await page.getByTestId('product-composition-save').click()
  await expect(page.getByTestId('product-composition-written')).toContainText(E2E_USER_NAMES.admin)
}

test('un admin écrit la composition de la semaine et un membre la voit sur la fiche et sur la carte', async ({
  page,
  browser,
}) => {
  await openSeededProduct(page, 'Pommes Golden')
  await expect(page.getByTestId('product-composition-clear')).toHaveCount(0)
  await writeComposition(page, 'Carottes\nPoireaux et betteraves')
  await expect(page.getByTestId('product-composition-count')).toContainText('/ 1000')

  const { context, page: member } = await newRolePage(browser, 'member')
  try {
    await member.goto('/shop')
    await member.getByText('Pommes Golden').click()
    await expect(member.getByTestId('shop-product-composition')).toBeVisible()
    await expect(member.getByTestId('shop-product-composition-date')).toContainText(
      'Composition du',
    )
    await expect(member.getByTestId('shop-product-composition-text')).toContainText(
      'Poireaux et betteraves',
    )

    await member.goto('/shop')
    const card = member.getByTestId('shop-product-card-composition')
    await expect(card).toHaveCount(1)
    await expect(card).toContainText('Composition du')
  } finally {
    await context.close()
  }
})

test('effacer la composition la retire de la boutique', async ({ page, browser }) => {
  await openSeededProduct(page, 'Pommes Golden')
  await writeComposition(page, 'Chou et navets')

  await page.getByTestId('product-composition-clear').click()
  await page.getByTestId('product-composition-clear-confirm').click()
  await expect(page.getByTestId('product-composition-clear')).toHaveCount(0)
  await expect(page.getByTestId('product-composition-text')).toHaveValue('')

  const { context, page: member } = await newRolePage(browser, 'member')
  try {
    await member.goto('/shop')
    await member.getByText('Pommes Golden').click()
    await expect(member.getByTestId('shop-product-name')).toBeVisible()
    await expect(member.getByTestId('shop-product-composition')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test("un produit sans composition n'affiche rien de nouveau", async ({ browser }) => {
  const { context, page: member } = await newRolePage(browser, 'member')
  try {
    await member.goto('/shop')
    await expect(member.getByText('Pommes Golden')).toBeVisible()
    await expect(member.getByTestId('shop-product-card-composition')).toHaveCount(0)
    await member.getByText('Pommes Golden').click()
    await expect(member.getByTestId('shop-product-name')).toBeVisible()
    await expect(member.getByTestId('shop-product-composition')).toHaveCount(0)
  } finally {
    await context.close()
  }
})
