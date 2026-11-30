/**
 * The cooperative's two yearly membership amounts until an admin changes them, in cents. Kept out
 * of the entity file: MikroORM's discovery reads every export of an `*.entity.ts` file and expects
 * entity classes only.
 */
export const DEFAULT_HOUSEHOLD_AMOUNT_CENTS = 1000
export const DEFAULT_SINGLE_AMOUNT_CENTS = 500
