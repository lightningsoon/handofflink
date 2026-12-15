import { emptySeal } from './handoff.mjs';

export const usageSchema = `CREATE TABLE IF NOT EXISTS daily_usage (
  day INTEGER PRIMARY KEY, memories BIGINT NOT NULL, interactions BIGINT NOT NULL, registrations BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS daily_libraries (
  day INTEGER PRIMARY KEY, libraries BIGINT NOT NULL
);`;
const dayMs = 86400000;
const iso = (n) => new Date(n * dayMs).toISOString().slice(0, 10);
const plus = `INSERT INTO daily_usage(day, memories, interactions, registrations)
  VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET
  memories=daily_usage.memories+excluded.memories,
  interactions=daily_usage.interactions+excluded.interactions,
  registrations=daily_usage.registrations+excluded.registrations RETURNING day`;
const addLibrary = `INSERT INTO daily_libraries(day,libraries) VALUES(?,1)
  ON CONFLICT(day) DO UPDATE SET libraries=daily_libraries.libraries+1`;
const read = `WITH counts AS (
    SELECT u.day, u.memories, u.interactions, u.registrations, COALESCE(l.libraries,0) AS libraries
    FROM daily_usage u LEFT JOIN daily_libraries l ON l.day=u.day
  )
  SELECT * FROM counts WHERE day>=? AND day<=?
  UNION ALL SELECT -1, SUM(memories), SUM(interactions), SUM(registrations), SUM(libraries)
  FROM counts WHERE day<?`;
const keys = ['memories', 'libraries', 'interactions', 'registrations'];
const zero = () => ({ memories: 0, libraries: 0, interactions: 0, registrations: 0 });

// Group related increments in one transaction on both database engines.
export function recordUsage(adapter, day, memory, interaction, registration, created) {
  const batch = [
    adapter.prepare(plus).bind(day, Number(memory), Number(interaction), Number(registration)),
  ];
  if (created) batch.push(adapter.prepare(addLibrary).bind(day));
  return adapter.batch(batch);
}

// Optional illustrative history. Never persist samples or alter measured counters.
const examples = {
  libraries: [1, 2, 2, 1, 3, 4, 2, 4, 3, 5, 4, 3, 2, 4, 6, 4, 3, 5, 7, 4, 5, 6, 3, 6, 8, 5, 6, 9, 5, 6],
  interactions: [
    3, 4, 6, 3, 8, 11, 6, 9, 10, 13, 11, 8, 7, 11, 15, 12, 8, 12, 18, 14, 11, 17, 10, 16, 22, 14, 19, 26,
    15, 17,
  ],
  registrations: Array.from({ length: 30 }, (_, i) => Number(i === 10 || i === 24)),
};
export function homepageUsage({ total, series }, sampleEnd) {
  const end = Date.parse(sampleEnd + 'T00:00:00Z');
  const illustrative =
    Number.isFinite(end) && iso(end / dayMs) === sampleEnd && sampleEnd <= series.at(-1).date;
  const display = (counts, dayIndex) =>
    Object.fromEntries(
      Object.entries(examples).map(([key, samples]) => {
        const extra = !illustrative
          ? 0
          : dayIndex === undefined
            ? samples.reduce((a, b) => a + b, 0)
            : (samples[dayIndex] ?? 0);
        return [key, (counts?.[key] ?? 0) + extra];
      }),
    );
  return {
    includesExamples: illustrative,
    total: display(total),
    series: series.map(({ date, counts }) => {
      const index = 29 + (Date.parse(date) - end) / dayMs;
      return {
        date,
        counts: counts || (illustrative && index >= 0 && index < 30) ? display(counts, index) : null,
      };
    }),
  };
}
const linkActions = new Set(['create', 'open', 'save', 'update', 'diff', 'reuse', 'claim']);
const taskActions = new Set([
  'read_memory',
  'preview_backup',
  'save_memory',
  'sync_task',
  'backup_memory',
  'restore_backup',
]);

// One row per day, shared by all processes. No event or actor identifiers.
export function usage(hub, now = Date.now) {
  const today = () => Math.floor((now() + 8 * 3600000) / dayMs);
  let cache, inflight;
  const ready = hub
    .daily('INSERT INTO daily_usage VALUES(?,0,0,0) ON CONFLICT(day) DO NOTHING', today())
    .then(
      () => true,
      () => false,
    );
  async function add(memory, interaction, registration, created = false) {
    try {
      await hub.recordUsage(today(), memory, interaction, registration, created);
      cache = null;
    } catch {
      console.warn('Daily counter unavailable');
    }
  }
  async function query(day) {
    if (!(await ready)) throw Error('Daily counters unavailable');
    const rows = await hub.daily(read, day - 29, day, day - 29);
    const total = zero(),
      byDay = new Map();
    let first = day;
    for (const r of rows) {
      if (+r.day === -1 && r.memories === null) continue;
      const counts = zero();
      for (const k of keys) {
        counts[k] = Number(r[k]);
        total[k] += counts[k];
      }
      if (+r.day !== -1) byDay.set(+r.day, counts);
      first = Math.min(first, +r.day);
    }
    const series = Array.from({ length: 30 }, (_, i) => {
      const d = day - 29 + i;
      return { date: iso(d), counts: d < first ? null : (byDay.get(d) ?? zero()) };
    });
    const value = { total, series };
    cache = { day, until: now() + 5000, value };
    return value;
  }
  return {
    summary() {
      const d = today();
      if (cache?.day === d && cache.until > now()) return cache.value;
      if (!inflight)
        inflight = query(d).finally(() => {
          inflight = null;
        });
      return inflight;
    },
    async relay(body, actor, allow) {
      const r = await hub.relay(body, actor, allow);
      if (linkActions.has(body.action)) {
        const write =
          body.action === 'create' ? !!r.content && r.content !== emptySeal : r.committed === true;
        await add(write, true, false, body.action === 'create');
      }
      return r;
    },
    async use(actor, action, args) {
      const r = await hub.use(actor, action, args);
      if (taskActions.has(action)) {
        const write = action === 'save_memory' || (action === 'sync_task' && r.committed === true);
        await add(write, true, false, write && args.baseVersion === 'new');
      }
      return r;
    },
    register: () => add(false, false, true),
  };
}
