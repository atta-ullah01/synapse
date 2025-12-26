const test = require('node:test');
const assert = require('node:assert/strict');
const { bootTestServer } = require('./helpers/testServer');
const { createSandboxRunner } = require('../src/sandbox/runner');
const { ExecutionQueue } = require('../src/sandbox/ExecutionQueue');
const { DockerSandboxDriver, buildDockerArgs } = require('../src/sandbox/DockerSandboxDriver');
const { CappedOutputBuffer } = require('../src/sandbox/outputBuffer');
const { loadEnv } = require('../src/config/env');

test('DockerSandboxDriver builds strict non-root, no-network, read-only, cap-dropped container args', () => {
  const args = buildDockerArgs({
    image: 'synapse-sandbox:latest',
    workDir: '/tmp/job-1',
    cmdArgs: ['python3', '-I', '/workspace/main.py'],
  });
  assert.ok(args.includes('-i'));
  assert.ok(args.includes('--user=10001:10001'));
  assert.ok(args.includes('--network=none'));
  assert.ok(args.includes('--read-only'));
  assert.ok(args.includes('--cap-drop=ALL'));
  assert.ok(args.includes('--security-opt=no-new-privileges:true'));
  assert.ok(args.includes('--pids-limit=64'));
  assert.ok(args.includes('--memory=128m'));
});

test('CappedOutputBuffer and ExecutionQueue enforce stream memory caps and 503 backpressure', async () => {
  const buf = new CappedOutputBuffer(32);
  buf.append('0123456789'.repeat(10));
  assert.equal(buf.truncated, true);
  assert.equal(Buffer.byteLength(buf.toString(), 'utf8'), 32);

  const queue = new ExecutionQueue({ maxConcurrent: 1, maxQueue: 1 });
  let releaseFirst;
  const blocker = new Promise((r) => { releaseFirst = r; });

  const p1 = queue.run(() => blocker);
  const p2 = queue.run(async () => 'second');

  await assert.rejects(
    () => queue.run(async () => 'overflow'),
    (err) => err.statusCode === 503 && err.code === 'SANDBOX_OVERLOADED',
  );

  releaseFirst();
  await p1;
  assert.equal(await p2, 'second');
});

test('DockerSandboxDriver isolates network, rootfs writes, non-root UID, and compiled C++ inside real container', async () => {
  const driver = new DockerSandboxDriver({ image: 'synapse-sandbox:latest' });
  assert.equal(driver.isAvailable(), true);

  // Verify non-root uid=10001, read-only /workspace, and blocked outbound networking
  const secRes = await driver.execute({
    language: 'python',
    code: [
      'import os, socket',
      'print("uid", os.getuid())',
      'try:',
      '    open("/workspace/evil.txt", "w").write("x")',
      '    print("WRITE_ALLOWED")',
      'except Exception as e:',
      '    print("WRITE_BLOCKED")',
      'try:',
      '    socket.create_connection(("1.1.1.1", 80), timeout=0.5)',
      '    print("NET_OPEN")',
      'except Exception:',
      '    print("NET_BLOCKED")',
    ].join('\n'),
  });
  assert.equal(secRes.driver, 'docker');
  assert.equal(secRes.exitCode, 0);
  assert.match(secRes.run.stdout, /uid 10001/);
  assert.match(secRes.run.stdout, /WRITE_BLOCKED/);
  assert.match(secRes.run.stdout, /NET_BLOCKED/);

  // Verify C++ compiles into /build tmpfs and runs in hardened container
  const cppRes = await driver.execute({
    language: 'cpp',
    code: '#include <iostream>\nint main(){ int n; std::cin >> n; std::cout << n * 3 << std::endl; }\n',
    stdin: '14',
  });
  assert.equal(cppRes.exitCode, 0);
  assert.equal(cppRes.run.stdout.trim(), '42');
});

test('LocalSubprocessDriver executes all 4 languages, scrubs host secrets, reaps PGID timeouts, and persists PG telemetry', async () => {
  process.env.JWT_SECRET = 'super-secret-host-token-never-leaked';
  const env = {
    ...loadEnv({ NODE_ENV: 'test', JWT_SECRET: 'super-secret-host-token-never-leaked' }),
    sandboxDriver: 'local',
    sandboxTimeoutMs: 600,
    sandboxMaxOutputBytes: 4096,
  };
  const runner = createSandboxRunner({ env });

  const jsRes = await runner.execute({
    language: 'javascript',
    code: "const fs = require('fs'); console.log('hi', fs.readFileSync(0, 'utf8').trim(), String(process.env.JWT_SECRET));",
    stdin: 'synapse',
  });
  assert.equal(jsRes.run.stdout.trim(), 'hi synapse undefined');

  const javaRes = await runner.execute({
    language: 'java',
    code: 'public class Main { public static void main(String[] args) { System.out.println(6 * 7); } }',
  });
  assert.equal(javaRes.exitCode, 0);
  assert.equal(javaRes.run.stdout.trim(), '42');

  const cppErr = await runner.execute({
    language: 'cpp',
    code: 'int main() { syntax_error }',
  });
  assert.equal(cppErr.compile.ok, false);

  const timeoutRes = await runner.execute({
    language: 'javascript',
    code: 'while (true) {}',
  });
  assert.equal(timeoutRes.timedOut, true);
  assert.equal(timeoutRes.exitCode, 124);

  // End-to-end REST /api/execute persisting execution audit log in PostgreSQL
  const ctx = await bootTestServer({ envOverrides: { sandboxDriver: 'local' } });
  try {
    const user = (await ctx.apiFetch('/api/auth/signup', {
      method: 'POST',
      body: { username: 'exec_user', email: 'exec@pg.dev', password: 'password123' },
    })).data;
    const room = (await ctx.apiFetch('/api/rooms/create', {
      method: 'POST',
      token: user.token,
      body: { name: 'exec-audit-room' },
    })).data;

    const runRes = await ctx.apiFetch('/api/execute', {
      method: 'POST',
      token: user.token,
      body: { roomId: room.roomId, language: 'python', code: 'print(2 + 2)' },
    });
    assert.equal(runRes.status, 200);
    assert.equal(runRes.data.run.stdout.trim(), '4');
    assert.ok(runRes.data.id);

    const histRes = await ctx.apiFetch(`/api/rooms/${room.roomId}/executions`, { token: user.token });
    assert.equal(histRes.status, 200);
    assert.equal(histRes.data.length, 1);
    assert.equal(histRes.data[0].username, 'exec_user');
    assert.equal(histRes.data[0].language, 'python');
  } finally {
    await ctx.teardown();
  }
});
