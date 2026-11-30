import { z } from 'zod'

/**
 * The schema of every id in a route path. All the app's ids are UUIDs, so a malformed one is
 * refused with a 400 before it reaches a service, instead of a 500 from the database.
 */
export const idParamSchema = z.uuid().meta({
  title: 'Id',
  description: 'The UUID of the resource',
  examples: ['00000000-0000-4000-8000-000000000000'],
})
