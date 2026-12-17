// Writes one theater's fetched sessions as a diff against what's stored. D1
// bills a written row for the table and for each index entry, so replacing a
// whole programme on every run costs millions of rows a day for schedules that
// rarely change.
import { eq, inArray } from 'drizzle-orm'
import { db } from '../db/client.server'
import { showtime } from '../db/schema.server'
import { chunk } from './shared.server'

type Row = typeof showtime.$inferInsert

/** Everything a provider can change about a session; `id` is the key. */
const fingerprint = (r: Row | typeof showtime.$inferSelect) =>
  JSON.stringify([
    r.theaterId,
    r.cinemaId,
    r.roomId ?? null,
    r.filmId,
    r.startsAt.getTime(),
    r.localDay,
    r.localTime,
    r.roomName,
    r.types,
    r.price ?? null,
    r.checkoutUrl ?? null,
  ])

/**
 * The statements that make the theater's sessions starting within `window`
 * match `rows`: new and changed sessions are written, vanished ones deleted,
 * unchanged ones left alone. Run them in a batch, after the films they name.
 */
export async function showtimeChanges(theaterId: string, window: { from: Date; to?: Date }, rows: Row[]) {
  const stored = await db.select().from(showtime).where(eq(showtime.theaterId, theaterId))
  const before = new Map(stored.map((r) => [r.id, fingerprint(r)]))

  // A provider may list a session twice; the first listing wins.
  const next = new Map<string, Row>()
  for (const r of rows) if (!next.has(r.id)) next.set(r.id, r)

  const gone = stored
    .filter((r) => r.startsAt >= window.from && (!window.to || r.startsAt <= window.to) && !next.has(r.id))
    .map((r) => r.id)
  const changed = [...next.values()].filter((r) => before.get(r.id) !== fingerprint(r))

  return [
    // D1 caps a statement at 100 bound parameters.
    ...chunk(gone, 90).map((ids) => db.delete(showtime).where(inArray(showtime.id, ids))),
    ...changed.map((r) => {
      const { id: _id, ...set } = r
      return (
        db
          .insert(showtime)
          .values(r)
          // Another theater's session with the same id is left as it is.
          .onConflictDoUpdate({ target: showtime.id, set, setWhere: eq(showtime.theaterId, theaterId) })
      )
    }),
  ]
}
