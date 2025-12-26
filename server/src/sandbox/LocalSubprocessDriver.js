const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runIsolatedProcess } = require('./spawnProcess');

function commandExists(cmd) {
  try {
    execFileSync('which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function buildScrubbedEnv(tmpDir) {
  return {
    PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
    HOME: tmpDir,
    TMPDIR: tmpDir,
    TEMP: tmpDir,
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    NODE_NO_WARNINGS: '1',
  };
}

function extractJavaClassName(code) {
  const match = String(code || '').match(/public\s+class\s+([A-Za-z_][A-Za-z0-9_]*)/);
  return match ? match[1] : 'Main';
}

class LocalSubprocessDriver {
  constructor() {
    this.name = 'local-subprocess';
  }

  detectCapabilities() {
    return {
      javascript: true,
      python: commandExists('python3'),
      cpp: commandExists('g++'),
      java: commandExists('javac') && commandExists('java'),
    };
  }

  async execute({ language, code, stdin = '', timeoutMs = 3000, maxOutputBytes = 65536 }) {
    const startedAt = Date.now();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'synapse-run-'));
    const env = buildScrubbedEnv(tmpDir);

    try {
      if (language === 'javascript') {
        const entry = path.join(tmpDir, 'main.js');
        await fs.writeFile(entry, code, 'utf8');
        const run = await runIsolatedProcess({
          command: process.execPath,
          args: [entry],
          cwd: tmpDir,
          stdin,
          timeoutMs,
          maxOutputBytes,
          env,
        });
        return {
          driver: this.name,
          language,
          timedOut: run.timedOut,
          exitCode: run.timedOut ? 124 : run.exitCode,
          durationMs: Date.now() - startedAt,
          compile: null,
          run,
        };
      }

      if (language === 'python') {
        const entry = path.join(tmpDir, 'main.py');
        await fs.writeFile(entry, code, 'utf8');
        const run = await runIsolatedProcess({
          command: 'python3',
          args: ['-I', entry],
          cwd: tmpDir,
          stdin,
          timeoutMs,
          maxOutputBytes,
          env,
        });
        return {
          driver: this.name,
          language,
          timedOut: run.timedOut,
          exitCode: run.timedOut ? 124 : run.exitCode,
          durationMs: Date.now() - startedAt,
          compile: null,
          run,
        };
      }

      if (language === 'cpp') {
        const srcPath = path.join(tmpDir, 'main.cpp');
        const binPath = path.join(tmpDir, 'main.out');
        await fs.writeFile(srcPath, code, 'utf8');

        const compile = await runIsolatedProcess({
          command: 'g++',
          args: ['-std=c++20', '-O2', '-Wall', '-Wextra', srcPath, '-o', binPath],
          cwd: tmpDir,
          timeoutMs: Math.max(timeoutMs, 10000),
          maxOutputBytes,
          env,
        });

        if (compile.exitCode !== 0 || compile.timedOut) {
          return {
            driver: this.name,
            language,
            timedOut: compile.timedOut,
            exitCode: compile.timedOut ? 124 : compile.exitCode,
            durationMs: Date.now() - startedAt,
            compile: {
              ok: false,
              exitCode: compile.exitCode,
              stderr: compile.stderr || compile.stdout,
              durationMs: compile.durationMs,
            },
            run: { stdout: '', stderr: '', exitCode: compile.exitCode, truncated: false, durationMs: 0 },
          };
        }

        const run = await runIsolatedProcess({
          command: binPath,
          args: [],
          cwd: tmpDir,
          stdin,
          timeoutMs,
          maxOutputBytes,
          env,
        });
        return {
          driver: this.name,
          language,
          timedOut: run.timedOut,
          exitCode: run.timedOut ? 124 : run.exitCode,
          durationMs: Date.now() - startedAt,
          compile: {
            ok: true,
            exitCode: 0,
            stderr: compile.stderr,
            durationMs: compile.durationMs,
          },
          run,
        };
      }

      if (language === 'java') {
        const className = extractJavaClassName(code);
        const srcPath = path.join(tmpDir, `${className}.java`);
        await fs.writeFile(srcPath, code, 'utf8');

        const compile = await runIsolatedProcess({
          command: 'javac',
          args: [srcPath],
          cwd: tmpDir,
          timeoutMs: Math.max(timeoutMs, 10000),
          maxOutputBytes,
          env,
        });

        if (compile.exitCode !== 0 || compile.timedOut) {
          return {
            driver: this.name,
            language,
            timedOut: compile.timedOut,
            exitCode: compile.timedOut ? 124 : compile.exitCode,
            durationMs: Date.now() - startedAt,
            compile: {
              ok: false,
              exitCode: compile.exitCode,
              stderr: compile.stderr || compile.stdout,
              durationMs: compile.durationMs,
            },
            run: { stdout: '', stderr: '', exitCode: compile.exitCode, truncated: false, durationMs: 0 },
          };
        }

        const run = await runIsolatedProcess({
          command: 'java',
          args: ['-Xmx128m', '-cp', tmpDir, className],
          cwd: tmpDir,
          stdin,
          timeoutMs,
          maxOutputBytes,
          env,
        });
        return {
          driver: this.name,
          language,
          timedOut: run.timedOut,
          exitCode: run.timedOut ? 124 : run.exitCode,
          durationMs: Date.now() - startedAt,
          compile: {
            ok: true,
            exitCode: 0,
            stderr: compile.stderr,
            durationMs: compile.durationMs,
          },
          run,
        };
      }

      throw new Error(`Unsupported language: ${language}`);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

module.exports = { LocalSubprocessDriver, buildScrubbedEnv, extractJavaClassName };
