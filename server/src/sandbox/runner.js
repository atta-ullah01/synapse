const { AppError } = require('../middleware/errorHandler');
const { SUPPORTED_LANGUAGES } = require('../utils/languages');
const { ExecutionQueue } = require('./ExecutionQueue');
const { LocalSubprocessDriver } = require('./LocalSubprocessDriver');
const { DockerSandboxDriver } = require('./DockerSandboxDriver');
const { PistonDriver } = require('./PistonDriver');

const MAX_SOURCE_BYTES = 100 * 1024;

function normalizeLanguage(input) {
  const lower = String(input || '').trim().toLowerCase();
  if (lower === 'cplusplus' || lower === 'c++' || lower === 'cc') return 'cpp';
  return lower;
}

function createSandboxRunner({ env, metrics = null } = {}) {
  const queue = new ExecutionQueue({
    maxConcurrent: env.sandboxMaxConcurrent || 4,
    maxQueue: env.sandboxMaxQueue || 20,
    metrics,
  });

  const localDriver = new LocalSubprocessDriver();
  const dockerDriver = new DockerSandboxDriver({ image: env.dockerSandboxImage });
  const pistonDriver = new PistonDriver({ apiUrl: env.pistonApiUrl });

  function selectDriver(language) {
    const mode = env.sandboxDriver || 'auto';
    if (mode === 'docker') return dockerDriver;
    if (mode === 'local') return localDriver;
    if (mode === 'piston') return pistonDriver;

    if (dockerDriver.isAvailable()) return dockerDriver;
    const caps = localDriver.detectCapabilities();
    if (caps[language]) return localDriver;
    return pistonDriver;
  }

  async function execute({ language: rawLang, code, stdin = '' }) {
    const language = normalizeLanguage(rawLang);
    if (!SUPPORTED_LANGUAGES.includes(language)) {
      throw new AppError(
        400,
        'UNSUPPORTED_LANGUAGE',
        `Language "${rawLang}" is not supported. Allowed: ${SUPPORTED_LANGUAGES.join(', ')}`,
      );
    }

    if (typeof code !== 'string' || !code.trim()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Source code cannot be empty');
    }

    if (Buffer.byteLength(code, 'utf8') > MAX_SOURCE_BYTES) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Source file exceeds 100 KB execution limit');
    }

    const driver = selectDriver(language);

    const result = await queue.run(() =>
      driver.execute({
        language,
        code,
        stdin: typeof stdin === 'string' ? stdin : '',
        timeoutMs: env.sandboxTimeoutMs || 3000,
        maxOutputBytes: env.sandboxMaxOutputBytes || 65536,
      }),
    );

    if (metrics) {
      if (result.timedOut) {
        metrics.inc('executions_timed_out_total');
      } else if (result.exitCode !== 0 || (result.compile && !result.compile.ok)) {
        metrics.inc('executions_failed_total');
      } else {
        metrics.inc('executions_completed_total');
      }
    }

    return result;
  }

  function capabilities() {
    return {
      configuredMode: env.sandboxDriver || 'auto',
      dockerReady: dockerDriver.isAvailable(),
      localRuntimes: localDriver.detectCapabilities(),
      queue: queue.stats(),
    };
  }

  return { execute, capabilities, queue };
}

module.exports = { createSandboxRunner, normalizeLanguage, MAX_SOURCE_BYTES };
