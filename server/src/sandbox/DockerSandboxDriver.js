const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { runIsolatedProcess } = require('./spawnProcess');
const { extractJavaClassName } = require('./LocalSubprocessDriver');

function buildDockerArgs({
  image,
  workDir,
  cmdArgs,
  memoryMb = 128,
  cpus = '0.5',
  pidsLimit = 64,
  networkMode = 'none',
  user = '10001:10001',
}) {
  return [
    'run',
    '-i',
    '--rm',
    '--init',
    `--user=${user}`,
    `--network=${networkMode}`,
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    `--pids-limit=${pidsLimit}`,
    `--memory=${memoryMb}m`,
    `--memory-swap=${memoryMb}m`,
    `--cpus=${cpus}`,
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,size=16m',
    '--tmpfs',
    '/build:rw,exec,nosuid,nodev,size=32m',
    '-v',
    `${workDir}:/workspace:ro`,
    '-w',
    '/workspace',
    image,
    ...cmdArgs,
  ];
}

/**
 * Container-isolated execution driver using unprivileged UID (`10001:10001`),
 * read-only workspace mount, ephemeral executable tmpfs `/build` for compiled artifacts,
 * disabled network namespace (`--network=none`), and cgroup PID/RAM/CPU caps.
 */
class DockerSandboxDriver {
  constructor({ image = 'synapse-sandbox:latest', memoryMb = 128, cpus = '0.5', pidsLimit = 64 } = {}) {
    this.name = 'docker';
    this.image = image;
    this.memoryMb = memoryMb;
    this.cpus = cpus;
    this.pidsLimit = pidsLimit;
  }

  isAvailable() {
    if (!this.image) return false;
    try {
      execFileSync('docker', ['image', 'inspect', this.image], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  }

  async execute({ language, code, stdin = '', timeoutMs = 3000, maxOutputBytes = 65536 }) {
    if (!this.image) {
      throw new Error('DOCKER_SANDBOX_IMAGE is not configured');
    }

    const startedAt = Date.now();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'synapse-docker-'));
    await fs.chmod(tmpDir, 0o755);

    try {
      let cmdArgs;

      if (language === 'javascript') {
        await fs.writeFile(path.join(tmpDir, 'main.js'), code, { encoding: 'utf8', mode: 0o644 });
        cmdArgs = ['node', '/workspace/main.js'];
      } else if (language === 'python') {
        await fs.writeFile(path.join(tmpDir, 'main.py'), code, { encoding: 'utf8', mode: 0o644 });
        cmdArgs = ['python3', '-I', '/workspace/main.py'];
      } else if (language === 'cpp') {
        await fs.writeFile(path.join(tmpDir, 'main.cpp'), code, { encoding: 'utf8', mode: 0o644 });
        cmdArgs = [
          'sh',
          '-c',
          'g++ -std=c++20 -O2 /workspace/main.cpp -o /build/main.out && /build/main.out',
        ];
      } else if (language === 'java') {
        const cls = extractJavaClassName(code);
        await fs.writeFile(path.join(tmpDir, `${cls}.java`), code, { encoding: 'utf8', mode: 0o644 });
        cmdArgs = [
          'sh',
          '-c',
          `javac -d /build /workspace/${cls}.java && java -Xmx128m -cp /build ${cls}`,
        ];
      } else {
        throw new Error(`Unsupported language: ${language}`);
      }

      const args = buildDockerArgs({
        image: this.image,
        workDir: tmpDir,
        cmdArgs,
        memoryMb: this.memoryMb,
        cpus: this.cpus,
        pidsLimit: this.pidsLimit,
      });

      const run = await runIsolatedProcess({
        command: 'docker',
        args,
        cwd: tmpDir,
        stdin,
        timeoutMs: timeoutMs + 2500,
        maxOutputBytes,
        env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin' },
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
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

module.exports = { DockerSandboxDriver, buildDockerArgs };
