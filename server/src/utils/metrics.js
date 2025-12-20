function createMetricsRegistry() {
  const counters = {
    http_requests_total: 0,
    ws_connections_total: 0,
    ws_unauthorized_writes_dropped_total: 0,
    yjs_wal_appends_total: 0,
    yjs_compactions_total: 0,
    yjs_flush_errors_total: 0,
    executions_completed_total: 0,
    executions_failed_total: 0,
    executions_timed_out_total: 0,
    executions_rejected_total: 0,
  };

  const gauges = {
    ws_connections_active: 0,
    yjs_active_docs: 0,
    sandbox_active_workers: 0,
    sandbox_queued_jobs: 0,
    pg_pool_total: 0,
    pg_pool_idle: 0,
  };

  return {
    inc(name, delta = 1) {
      if (Object.hasOwn(counters, name)) counters[name] += delta;
    },
    set(name, value) {
      if (Object.hasOwn(gauges, name)) gauges[name] = value;
    },
    snapshot() {
      return { counters: { ...counters }, gauges: { ...gauges } };
    },
    toPrometheusText() {
      const lines = [];
      for (const [k, v] of Object.entries(counters)) {
        lines.push(`# TYPE synapse_${k} counter`);
        lines.push(`synapse_${k} ${v}`);
      }
      for (const [k, v] of Object.entries(gauges)) {
        lines.push(`# TYPE synapse_${k} gauge`);
        lines.push(`synapse_${k} ${v}`);
      }
      return `${lines.join('\n')}\n`;
    },
  };
}

module.exports = { createMetricsRegistry };
