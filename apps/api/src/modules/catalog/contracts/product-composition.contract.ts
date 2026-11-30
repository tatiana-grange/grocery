import { z } from 'zod'

export const COMPOSITION_MAX_LENGTH = 1000

/** The composition as an admin sees it: with the admin who wrote it. */
export const productCompositionSchema = z
  .object({
    text: z.string(),
    writtenAt: z.date(),
    writtenByName: z.string().nullish(),
  })
  .meta({
    title: 'ProductComposition',
    description: 'The week’s composition of a product, admin view',
  })

export type ProductComposition = z.infer<typeof productCompositionSchema>

/** The composition as the public shop sees it: never its author. */
export const shopProductCompositionSchema = productCompositionSchema
  .pick({ text: true, writtenAt: true })
  .meta({
    title: 'ShopProductComposition',
    description: 'The week’s composition of a product, shop view, without its author',
  })

export type ShopProductComposition = z.infer<typeof shopProductCompositionSchema>

export const setProductCompositionSchema = z
  .object({
    text: z.string().trim().max(COMPOSITION_MAX_LENGTH),
  })
  .meta({
    title: 'SetProductComposition',
    description:
      'Write or replace the week’s composition of a product; a text empty after the trim clears it',
    examples: [{ text: 'Carottes, poireaux, betteraves rouges, une botte de persil' }],
  })

export type SetProductCompositionInput = z.infer<typeof setProductCompositionSchema>
