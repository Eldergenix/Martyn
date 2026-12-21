import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { NightJob, NightPlan } from "../../shared/agentNight.js";
import type { TrainingReport } from "../../shared/agentTrainer.js";

export type NightModel = { id: string; account: string; model: string; url: string };
export type Assignment = {
  scope: string; thread: string; grant: string; root: string; plan: NightPlan; route: NightModel;
  trainer?: string; benchmark?: string; selection?: string;
};
export type Work = Assignment & { id: string; attempts: number };

export function nextNight(time: string, now: number) {
  const next = new Date(now);
  next.setHours(Number(time.slice(0, 2)), Number(time.slice(3)), 0, 0);
  if (+next <= now) next.setDate(next.getDate() + 1);
  return +next;
}

/** A profile has one supervisor and one durable queue. The renderer has no file or SQL access. */
export class NightQueue {
  private db: DatabaseSync;
  constructor(home: string) {
    const dir = join(home, ".ide-agent");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(dir, "night.sqlite"));
    this.db.exec(`PRAGMA busy_timeout=3000;
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS schedules(thread TEXT PRIMARY KEY, spec TEXT NOT NULL, next INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, thread TEXT NOT NULL, spec TEXT NOT NULL, queued INTEGER NOT NULL, scheduled INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued', detail TEXT NOT NULL DEFAULT 'Waiting for the service',
        attempts INTEGER NOT NULL DEFAULT 0, ready INTEGER NOT NULL DEFAULT 0, cancel INTEGER NOT NULL DEFAULT 0, training TEXT);
      CREATE UNIQUE INDEX IF NOT EXISTS one_active ON jobs(thread) WHERE status IN ('queued','running');
      CREATE TABLE IF NOT EXISTS service(id INTEGER PRIMARY KEY, heartbeat INTEGER NOT NULL);`);
  }

  close() { this.db.close(); }
  pulse(at = Date.now()) {
    this.db.prepare("INSERT OR REPLACE INTO service VALUES(1,?)").run(at);
  }
  online() {
    const row = this.db.prepare("SELECT heartbeat FROM service WHERE id=1").get();
    return !!row && Number(row.heartbeat) > Date.now() - 20000;
  }
  private atomic<T>(op: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try { const value = op(); this.db.exec("COMMIT"); return value; }
    catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  set(spec: Assignment, once: boolean, now = Date.now()) {
    if (once) return this.atomic(() => {
      if (this.active(spec.thread)) throw new Error("This chat already has a background job.");
      this.insert(spec.thread, JSON.stringify(spec), now, false);
    });
    this.db.prepare("INSERT OR REPLACE INTO schedules VALUES(?,?,?)").run(spec.thread, JSON.stringify(spec), nextNight(spec.plan.time, now));
  }
  remove(thread: string) {
    this.db.prepare("DELETE FROM schedules WHERE thread=?").run(thread);
  }
  forget(thread: string | string[], scheduleOnly = false) {
    const threads = Array.isArray(thread) ? thread : [thread];
    this.atomic(() => {
      // If any project member is busy, retain all of its siblings' schedules.
      if (threads.some(id => this.active(id))) throw new Error("Cancel this chat’s background job before removing the chat.");
      for (const id of threads) {
        this.remove(id);
        if (!scheduleOnly) this.db.prepare("DELETE FROM jobs WHERE thread=?").run(id);
      }
    });
  }
  private insert(thread: string, spec: string, now: number, scheduled: boolean) {
    this.db.prepare("INSERT INTO jobs (id,thread,spec,queued,scheduled) VALUES(?,?,?,?,?)")
      .run(randomUUID(), thread, spec, now, Number(scheduled));
  }
  active(thread: string) {
    return this.db.prepare("SELECT id FROM jobs WHERE thread=? AND status IN ('queued','running')").get(thread)?.id;
  }
  resume(thread: string, id: string, route?: NightModel) {
    this.atomic(() => {
      if (this.active(thread)) throw new Error("This chat already has a background job.");
      const saved = this.db.prepare("SELECT spec FROM jobs WHERE thread=? AND id=?").get(thread, id);
      if (!saved) throw new Error("This job is unavailable.");
      const spec = JSON.parse(String(saved.spec)) as Assignment;
      // An explicit model switch applies to this job only. The task, original
      // grant, benchmark, verifier and future schedule cannot be changed here.
      if (route) {
        spec.route = route;
        spec.plan.model = route.id;
      }
      const changed = this.db.prepare(`UPDATE jobs SET spec=?,status='queued',detail='Resuming saved work',cancel=0,ready=0,attempts=0
        WHERE thread=? AND id=? AND status IN ('failed','cancelled')`).run(JSON.stringify(spec), thread, id);
      if (!changed.changes) throw new Error("This job can no longer be resumed.");
    });
  }
  cancel(thread: string, id: string) {
    this.db.prepare(`UPDATE jobs SET cancel=1,detail=CASE status WHEN 'queued' THEN 'Cancelled' ELSE 'Stopping…' END,
      status=CASE status WHEN 'queued' THEN 'cancelled' ELSE status END
      WHERE thread=? AND id=? AND status IN ('running','queued')`).run(thread, id);
  }
  cancelled(id: string) {
    return this.db.prepare("SELECT cancel FROM jobs WHERE id=?").get(id)?.cancel !== 0;
  }
  recover() {
    this.db.exec(`UPDATE jobs SET status=CASE WHEN cancel THEN 'cancelled' WHEN attempts>=4 THEN 'failed' ELSE 'queued' END,
      detail=CASE WHEN cancel THEN 'Cancelled' WHEN attempts>=4 THEN 'Interrupted repeatedly. Review this run.' ELSE 'Resuming saved work' END
      WHERE status='running'`);
  }
  claim(now = Date.now()): Work | undefined {
    return this.atomic(() => {
      // A sleeping machine catches up once. A DST clock change must not replay a completed day.
      for (const row of this.db.prepare("SELECT thread,spec FROM schedules WHERE next<=?").all(now)) {
        const thread = String(row.thread), spec = String(row.spec);
        if (this.active(thread)) continue;
        this.insert(thread, spec, now, true);
        this.db.prepare("UPDATE schedules SET next=? WHERE thread=?").run(nextNight(JSON.parse(spec).plan.time, now), thread);
      }
      const job = this.db.prepare("SELECT id,spec,attempts FROM jobs WHERE status='queued' AND ready<=? ORDER BY queued LIMIT 1").get(now);
      if (!job) return;
      this.db.prepare("UPDATE jobs SET status='running',attempts=attempts+1,detail='Opening workspace' WHERE id=?").run(job.id!);
      return { ...JSON.parse(String(job.spec)), id: String(job.id), attempts: Number(job.attempts) + 1 };
    });
  }
  progress(id: string, detail: string) {
    this.db.prepare("UPDATE jobs SET detail=? WHERE id=? AND cancel=0").run(detail, id);
  }
  finish(id: string, status: Exclude<NightJob["status"], "running">, detail: string, training?: TrainingReport) {
    this.db.prepare(`UPDATE jobs SET status=CASE WHEN cancel AND ?!='completed' THEN 'cancelled' ELSE ? END,
      detail=CASE WHEN cancel AND ?!='completed' THEN 'Cancelled' ELSE ? END,training=?,ready=? WHERE id=?`)
      .run(status, status, status, detail.slice(0, 1200), training ? JSON.stringify(training) : null, Date.now() + 60000, id);
  }
  status(thread: string) {
    const row = this.db.prepare("SELECT * FROM schedules WHERE thread=?").get(thread);
    const jobs: NightJob[] = this.db.prepare("SELECT * FROM jobs WHERE thread=? ORDER BY queued DESC LIMIT 15").all(thread)
      .map(item => {
        const { plan } = JSON.parse(String(item.spec)) as Assignment;
        return { id: String(item.id), task: plan.task, model: plan.model, queued: Number(item.queued),
        scheduled: !!item.scheduled, status: item.status as NightJob["status"], detail: String(item.detail),
        ...(item.training && { training: JSON.parse(String(item.training)) }) };
      });
    const plans = Number(this.db.prepare("SELECT count(*) AS n FROM schedules").get()!.n);
    return { jobs, plans, online: this.online(), ...(row && { schedule: { ...JSON.parse(String(row.spec)).plan, next: Number(row.next) } }) };
  }
}
