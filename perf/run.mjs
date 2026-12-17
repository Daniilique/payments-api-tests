// Starts the API on its own port, runs one k6 profile against it, stops the API, and exits with
// k6's code (non-zero when a threshold fails). Usage: node perf/run.mjs <load|spike|smoke>
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const profile = process.argv[2] || 'load';
const port = process.env.PERF_PORT || '4185';
const base = `http://localhost:${port}`;
mkdirSync('perf-results', { recursive: true });

const api = spawn('npx', ['tsx', 'src/server.ts'], { env: { ...process.env, PORT: port }, stdio: 'ignore' });
const stop = () => { if (api.exitCode === null) api.kill(); };
process.on('exit', stop);

async function waitForHealth() {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`The API did not start on ${base}`);
}

await waitForHealth();
const k6 = spawn('k6', [
  'run', '--quiet',
  '--env', `PROFILE=${profile}`, '--env', `BASE_URL=${base}`,
  '--summary-export', `perf-results/${profile}-summary.json`,
  'perf/checkout.ts',
], {
  stdio: 'inherit',
  // k6's HTML report: latency, request rate and errors over time.
  env: { ...process.env, K6_WEB_DASHBOARD: 'true', K6_WEB_DASHBOARD_EXPORT: `perf-results/${profile}-report.html` },
});
k6.on('error', (e) => { console.error(`Could not run k6 (${e.message}). Install it: https://grafana.com/docs/k6/latest/set-up/install-k6/`); process.exit(1); });
k6.on('exit', (code) => { stop(); process.exit(code ?? 1); });
