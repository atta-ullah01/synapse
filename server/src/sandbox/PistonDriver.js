const axios = require('axios');
const { AppError } = require('../middleware/errorHandler');

const PISTON_RUNTIMES = {
  javascript: { language: 'javascript', version: '18.15.0', ext: 'js' },
  python: { language: 'python', version: '3.10.0', ext: 'py' },
  cpp: { language: 'c++', version: '10.2.0', ext: 'cpp' },
  java: { language: 'java', version: '15.0.2', ext: 'java' },
};

class PistonDriver {
  constructor({ apiUrl = 'https://emkc.org/api/v2/piston/execute' } = {}) {
    this.name = 'piston';
    this.apiUrl = apiUrl;
  }

  async execute({ language, code, stdin = '', timeoutMs = 3000 }) {
    const rt = PISTON_RUNTIMES[language] || PISTON_RUNTIMES.javascript;
    const startedAt = Date.now();

    try {
      const { data } = await axios.post(
        this.apiUrl,
        {
          language: rt.language,
          version: rt.version,
          files: [{ name: `main.${rt.ext}`, content: code }],
          stdin: stdin || '',
          run_timeout: timeoutMs,
        },
        { timeout: timeoutMs + 4000 },
      );

      const compile = data?.compile
        ? {
            ok: (data.compile.code || 0) === 0,
            exitCode: data.compile.code || 0,
            stderr: data.compile.stderr || data.compile.output || '',
            durationMs: 0,
          }
        : null;

      const run = {
        stdout: data?.run?.stdout || '',
        stderr: data?.run?.stderr || '',
        exitCode: data?.run?.code ?? 0,
        truncated: false,
        durationMs: Date.now() - startedAt,
      };

      return {
        driver: this.name,
        language,
        timedOut: data?.run?.signal === 'SIGKILL',
        exitCode: run.exitCode,
        durationMs: Date.now() - startedAt,
        compile,
        run,
      };
    } catch (err) {
      throw new AppError(
        502,
        'SANDBOX_UPSTREAM_ERROR',
        `Remote execution provider unavailable (${err.response?.status || err.message})`,
      );
    }
  }
}

module.exports = { PistonDriver, PISTON_RUNTIMES };
