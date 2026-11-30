import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const MODULES_DIR = join(__dirname, '../../modules')

/** Every `*controller.ts` file under `src/modules`, test-only modules included. */
function listControllerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : listControllerFiles(path)
    return entry.name.endsWith('controller.ts') ? [path] : []
  })
}

/**
 * Every route id is a UUID. A route that took any string answered 500 on a malformed id, when
 * the database refused it; checked as a UUID, it answers 400 before reaching the service.
 * This guard reads the controllers so that a new route cannot forget the check.
 */
describe('route id parameters', () => {
  it('check every id parameter with idParamSchema', () => {
    const offenders = listControllerFiles(MODULES_DIR).flatMap((file) => {
      const source = readFileSync(file, 'utf8')
      return [...source.matchAll(/TypedParam\(\s*'(\w+)',\s*([^)]*\)?)/g)]
        .filter(([, name]) => name === 'id' || name.endsWith('Id'))
        .filter(([, , schema]) => !schema.startsWith('idParamSchema'))
        .map(([, name]) => `${relative(MODULES_DIR, file)}: ${name}`)
    })

    expect(offenders).toEqual([])
  })
})
