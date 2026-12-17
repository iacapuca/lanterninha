import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { showtimeChanges } from '~/server/programme/showtimes.server'
import { db } from '~/server/db/client.server'
import { showtime } from '~/server/db/schema.server'

// The real migrations and queries against an in-memory SQLite standing in for D1.
const sqlite = vi.hoisted(() => ({ current: undefined as unknown as import('node:sqlite').DatabaseSync }))

vi.mock('~/server/db/client.server', async () => {
  const { drizzle } = await import('drizzle-orm/sqlite-proxy')
  // D1's column codecs, so timestamps and JSON decode as they do in production.
  const { d1Codecs } = await import('drizzle-orm/d1/codecs')
  const query = (sql: string, params: unknown[], rowMode?: 'array' | 'object') => {
    const statement = sqlite.current.prepare(sql)
    statement.setReturnArrays(rowMode !== 'object')
    const out = statement.all(...(params as never[]))
    return out as never
  }
  return {
    db: drizzle(
      {
        all: async (sql, params, rowMode) => query(sql, params, rowMode),
        get: async (sql, params, rowMode) => (query(sql, params, rowMode) as never[])[0],
        run: async (sql, params) => sqlite.current.prepare(sql).run(...(params as never[])),
      },
      { codecs: d1Codecs },
    ),
  }
})

const at = (time: string) => new Date(`2026-12-17T${time}:00-03:00`)
const session = (id: string, time = '20:00', extra: Partial<typeof showtime.$inferInsert> = {}) => ({
  id,
  theaterId: 't1',
  cinemaId: 'c1',
  roomId: null,
  filmId: 'f1',
  startsAt: at(time),
  localDay: '2026-12-17',
  localTime: time,
  roomName: 'Sala 1',
  types: ['2D', 'DUB'],
  price: null,
  checkoutUrl: null,
  ...extra,
})

/** Applies the changes and reports how many statements it took. */
async function sync(rows: Array<typeof showtime.$inferInsert>, window = { from: at('00:00'), to: at('23:59') }) {
  const statements = await showtimeChanges('t1', window, rows)
  for (const statement of statements) await statement
  return statements.length
}
const stored = async () => (await db.select().from(showtime)).map((r) => `${r.id}@${r.localTime}`).sort()

beforeEach(() => {
  sqlite.current = new DatabaseSync(':memory:')
  const dir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(dir).sort()) sqlite.current.exec(readFileSync(new URL(file, dir), 'utf8'))
  // Only showtime rows matter here, so their parents are left out.
  sqlite.current.exec('PRAGMA foreign_keys = OFF')
})

describe('showtimeChanges', () => {
  it('writes nothing when the programme is unchanged', async () => {
    const rows = [session('a'), session('b', '22:00', { price: 30 })]
    expect(await sync(rows)).toBe(2)
    expect(await sync(rows)).toBe(0)
  })

  it('writes only what changed, appeared or vanished', async () => {
    await sync([session('a'), session('b'), session('c')])
    expect(await sync([session('a'), session('b', '21:00'), session('d')])).toBe(3)
    expect(await stored()).toEqual(['a@20:00', 'b@21:00', 'd@20:00'])
  })

  it('keeps sessions outside the window', async () => {
    const later = session('later', '20:00', { startsAt: new Date('2026-12-24T00:00:00-03:00') })
    await sync([session('a'), later])
    await sync([])
    expect(await stored()).toEqual(['later@20:00'])
  })

  it('takes the first of duplicate listings and leaves other theaters alone', async () => {
    await sync([session('a')])
    await db.insert(showtime).values(session('x', '18:00', { theaterId: 't2' }))
    await sync([session('a'), session('a', '23:00'), session('x')])
    expect(await stored()).toEqual(['a@20:00', 'x@18:00'])
  })

  it('deletes more sessions than one statement can bind', async () => {
    await sync(Array.from({ length: 200 }, (_, i) => session(`s${i}`)))
    expect(await sync([])).toBe(3)
    expect(await stored()).toEqual([])
  })
})
