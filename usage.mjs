import { emptySeal } from './handoff.mjs';

export const usageSchema = `CREATE TABLE IF NOT EXISTS daily_usage (
  day INTEGER PRIMARY KEY, memories BIGINT NOT NULL, interactions BIGINT NOT NULL, registrations BIGINT NOT NULL
);`;
const dayMs = 86400000;
const iso = (n) => new Date(n * dayMs).toISOString().slice(0, 10);
const plus = `INSERT INTO daily_usage(day, memories, interactions, registrations)
  VALUES (?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET
  memories=daily_usage.memories+excluded.memories,
  interactions=daily_usage.interactions+excluded.interactions,
  registrations=daily_usage.registrations+excluded.registrations RETURNING day`;
const read = `SELECT * FROM daily_usage WHERE day>=? AND day<=?
  UNION ALL SELECT -1, SUM(memories), SUM(interactions), SUM(registrations)
  FROM daily_usage WHERE day<?`;
const keys = ['memories', 'interactions', 'registrations'];
const zero = () => ({ memories: 0, interactions: 0, registrations: 0 });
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
  async function add(memory, interaction, registration) {
    try {
      await hub.daily(plus, today(), Number(memory), Number(interaction), Number(registration));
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
        await add(write, true, false);
      }
      return r;
    },
    async use(actor, action, args) {
      const r = await hub.use(actor, action, args);
      if (taskActions.has(action))
        await add(
          action === 'save_memory' || (action === 'sync_task' && r.committed === true),
          true,
          false,
        );
      return r;
    },
    register: () => add(false, false, true),
  };
}
