const { spawn } = require('child_process');
const { CappedOutputBuffer } = require('./outputBuffer');

function runIsolatedProcess({
  command,
  args = [],
  cwd,
  stdin = '',
  timeoutMs = 3000,
  maxOutputBytes = 65536,
  env = {},
} = {}) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const stdoutBuf = new CappedOutputBuffer(maxOutputBytes);
    const stderrBuf = new CappedOutputBuffer(maxOutputBytes);

    let timedOut = false;
    let settled = false;

    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      reject(err);
      return;
    }

    const killProcessTree = () => {
      try {
        if (process.platform !== 'win32' && child.pid) {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        try {
          child.kill('SIGKILL');
        } catch {
          // Process already exited
        }
      }
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree();
    }, timeoutMs);
    timer.unref?.();

    child.stdout.on('data', (chunk) => stdoutBuf.append(chunk));
    child.stderr.on('data', (chunk) => stderrBuf.append(chunk));

    child.stdin.on('error', () => {});
    if (stdin) {
      child.stdin.write(String(stdin));
    }
    child.stdin.end();

    child.on('error', (err) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(err);
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;

      resolve({
        exitCode: code === null ? 1 : code,
        signal: signal || null,
        stdout: stdoutBuf.toString(),
        stderr: stderrBuf.toString(),
        stdoutTruncated: stdoutBuf.truncated,
        stderrTruncated: stderrBuf.truncated,
        timedOut,
        durationMs: Math.max(1, Date.now() - startedAt),
      });
    });
  });
}

module.exports = { runIsolatedProcess };
