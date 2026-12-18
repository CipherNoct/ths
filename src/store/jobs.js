// src/store/jobs.js — job_runs / audit_log / watch_state
function createJobsRepo(db) {
  const jrStart = db.prepare('INSERT INTO job_runs(job, status, started_at, trigger, meta_json) VALUES(?,?,?,?,?)');
  const jrFinish = db.prepare('UPDATE job_runs SET status=?, finished_at=?, duration_ms=?, meta_json=?, error=? WHERE id=?');
  const jrGet = db.prepare('SELECT * FROM job_runs WHERE id = ?');
  const jrList = db.prepare('SELECT * FROM job_runs ORDER BY id DESC LIMIT ? OFFSET ?');
  const jrByJob = db.prepare('SELECT * FROM job_runs WHERE job = ? ORDER BY id DESC LIMIT ? OFFSET ?');
  const jrPurge = db.prepare('DELETE FROM job_runs WHERE started_at < ?');
  const jrLastSuccess = db.prepare("SELECT * FROM job_runs WHERE job = ? AND status = 'success' ORDER BY id DESC LIMIT 1");

  function mapRun(r) {
    if (!r) return null;
    return {
      id: r.id, job: r.job, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at,
      durationMs: r.duration_ms, trigger: r.trigger, meta: r.meta_json ? (() => { try { return JSON.parse(r.meta_json); } catch (e) { return null; } })() : null,
      error: r.error || null,
    };
  }
  function startRun(job, { trigger = 'schedule', meta = null } = {}) {
    const info = jrStart.run(job, 'running', Date.now(), trigger, meta ? JSON.stringify(meta) : null);
    return mapRun(jrGet.get(Number(info.lastInsertRowid)));
  }
  function finishRun(id, status, { meta = null, error = null } = {}) {
    const cur = jrGet.get(Number(id));
    if (!cur) return null;
    const finished = Date.now();
    const duration = finished - cur.started_at;
    let finalMeta = cur.meta_json;
    if (meta !== null && meta !== undefined) finalMeta = JSON.stringify(meta);
    jrFinish.run(status, finished, duration, finalMeta, error ? String(error) : null, Number(id));
    return mapRun(jrGet.get(Number(id)));
  }
  function listRuns({ job, limit = 50, offset = 0 } = {}) {
    return (job ? jrByJob.all(job, limit, offset) : jrList.all(limit, offset)).map(mapRun);
  }
  function lastSuccess(job) { return mapRun(jrLastSuccess.get(job)); }
  function purgeRunsBefore(ts) { return Number(jrPurge.run(Number(ts)).changes) || 0; }

  // audit
  const auIns = db.prepare('INSERT INTO audit_log(ts, kind, name, status, duration_ms, detail_json) VALUES(?,?,?,?,?,?)');
  const auList = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?');
  const auPurge = db.prepare('DELETE FROM audit_log WHERE ts < ?');
  function logAudit({ kind, name, status, durationMs = null, detail = null, ts = Date.now() }) {
    auIns.run(ts, kind, name || null, status || null, durationMs, detail ? JSON.stringify(detail) : null);
  }
  function listAudit({ limit = 100, offset = 0 } = {}) {
    return auList.all(limit, offset).map(r => ({
      id: r.id, ts: r.ts, kind: r.kind, name: r.name, status: r.status, durationMs: r.duration_ms,
      detail: r.detail_json ? (() => { try { return JSON.parse(r.detail_json); } catch (e) { return null; } })() : null,
    }));
  }
  function purgeAuditBefore(ts) { return Number(auPurge.run(Number(ts)).changes) || 0; }

  // watch_state
  const wsGet = db.prepare('SELECT * FROM watch_state WHERE id = 1');
  const wsUpsert = db.prepare(`INSERT INTO watch_state(id, date, state_json, updated_at) VALUES(1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET date=excluded.date, state_json=excluded.state_json, updated_at=excluded.updated_at`);
  function getWatchState() {
    const r = wsGet.get();
    if (!r) return null;
    try { return { date: r.date, ...JSON.parse(r.state_json), updatedAt: r.updated_at }; } catch (e) { return null; }
  }
  function saveWatchState(date, state) {
    wsUpsert.run(String(date), JSON.stringify(state || {}), new Date().toISOString());
  }

  function stats() {
    return {
      jobRuns: db.prepare('SELECT COUNT(*) AS n FROM job_runs').get().n,
      auditLogs: db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n,
    };
  }

  return {
    startRun, finishRun, listRuns, lastSuccess, purgeRunsBefore,
    logAudit, listAudit, purgeAuditBefore,
    getWatchState, saveWatchState,
    stats,
  };
}

module.exports = { createJobsRepo };
