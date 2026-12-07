// Status: DRAFT
/** @param {any} db @param {{id:string,operation:string,dashboardRunId?:string,scope:string}} run */
export async function startPipelineRun(db, run) {
  await db.query(`INSERT INTO public.pipeline_runs (id,operation,source,dashboard_run_id,scope)
    VALUES ($1,$2,$3,$4,$5)`, [run.id, run.operation, run.dashboardRunId ? 'dashboard' : 'cli', run.dashboardRunId || null, run.scope]);
}

/** @param {any} db @param {{runId:string,jobKey?:string,applywizzId?:string,stage:string,status:string,errorCode?:string,details?:Record<string,number|string|null>}} event */
export async function appendPipelineEvent(db, event) {
  await db.query(`INSERT INTO public.pipeline_events
    (run_id,job_key,applywizz_id,stage,status,error_code,details) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [
    event.runId, event.jobKey || null, event.applywizzId || null, event.stage,
    event.status, event.errorCode || null, JSON.stringify(event.details || {}),
  ]);
}

/** @param {any} db @param {string} id @param {string} status */
export async function finishPipelineRun(db, id, status) {
  await db.query('UPDATE public.pipeline_runs SET status=$2,finished_at=now() WHERE id=$1', [id, status]);
}

/** Record an unexpected process failure without overwriting a completed run. @param {any} db @param {string} id */
export async function failPipelineRunIfRunning(db, id) {
  await db.query("UPDATE public.pipeline_runs SET status='failed',finished_at=now() WHERE id=$1 AND status='running'", [id]);
}

/** @param {any} db @param {{from?:string,to?:string,operation?:string,status?:string}} filter */
export async function listPipelineRuns(db, filter = {}) {
  const result = await db.query(`SELECT id,operation,source,dashboard_run_id,scope,status,started_at,finished_at
    FROM public.pipeline_runs WHERE ($1::date IS NULL OR started_at >= $1::date)
    AND ($2::date IS NULL OR started_at < $2::date + INTERVAL '1 day')
    AND ($3::text IS NULL OR operation=$3) AND ($4::text IS NULL OR status=$4)
    ORDER BY started_at DESC LIMIT 100`, [filter.from || null, filter.to || null, filter.operation || null, filter.status || null]);
  return result.rows;
}

/** @param {any} db @param {string} id */
export async function getPipelineRunEvents(db, id) {
  const result = await db.query(`SELECT id,job_key,applywizz_id,stage,status,error_code,details,created_at
    FROM public.pipeline_events WHERE run_id=$1 ORDER BY id ASC`, [id]);
  return result.rows;
}
