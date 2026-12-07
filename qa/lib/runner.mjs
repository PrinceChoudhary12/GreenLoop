import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(currentDirectory, '../..');
export const frontendDirectory = path.join(repositoryRoot, 'frontend');
export const backendDirectory = path.join(repositoryRoot, 'backend');
export const pythonCommand = (() => {
  const virtualenvPython = path.join(
    backendDirectory,
    '.venv',
    'bin',
    process.platform === 'win32' ? 'python.exe' : 'python',
  );
  return existsSync(virtualenvPython) ? virtualenvPython : 'python3';
})();
export const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

export function createQaContext() {
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'greenloop-local-qa-'));
  const environment = {
    ...process.env,
    APP_ENV: 'test',
    DEBUG: 'false',
    SECRET_KEY: 'greenloop-qa-only-not-a-real-secret-key-2026',
    DATABASE_URL: 'sqlite:///:memory:',
    UPLOAD_DIR: path.join(temporaryDirectory, 'uploads'),
    QA_TEMP_DIR: temporaryDirectory,
    CLOUDINARY_URL: '',
    CLOUDINARY_CLOUD_NAME: '',
    CLOUDINARY_API_KEY: '',
    CLOUDINARY_API_SECRET: '',
    SUPABASE_URL: '',
    SUPABASE_KEY: '',
    BACKEND_CORS_ORIGINS: JSON.stringify([
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:5175',
      'http://127.0.0.1:5175',
      'http://localhost:3000',
    ]),
    RATE_LIMIT_ENABLED: 'true',
    RATE_LIMIT_AUTH_PER_MINUTE: '30',
    RATE_LIMIT_API_PER_MINUTE: '150',
    ENABLE_SECURITY_HEADERS: 'true',
    MAX_REQUEST_BODY_BYTES: String(10 * 1024 * 1024),
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONPATH: [repositoryRoot, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    VITE_API_BASE_URL: '',
  };

  return {
    environment,
    temporaryDirectory,
    cleanup() {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    },
  };
}

function stripAnsi(value) {
  return value.replace(/\u001b\[[0-9;]*m/g, '');
}

function parseTestTotals(output) {
  const cleanOutput = stripAnsi(output);
  const matches = [...cleanOutput.matchAll(/\b(\d+)\s+passed\b/g)];
  const failedMatches = [...cleanOutput.matchAll(/\b(\d+)\s+failed\b/g)];
  const skippedMatches = [...cleanOutput.matchAll(/\b(\d+)\s+skipped\b/g)];
  const errorMatches = [...cleanOutput.matchAll(/\b(\d+)\s+errors?\b/g)];
  return {
    passed: Number(matches.at(-1)?.[1] ?? 0),
    failed: Number(failedMatches.at(-1)?.[1] ?? 0),
    skipped: Number(skippedMatches.at(-1)?.[1] ?? 0),
    errors: Number(errorMatches.at(-1)?.[1] ?? 0),
  };
}

function failureDetails(output) {
  const lines = stripAnsi(output).trim().split(/\r?\n/);
  return lines.slice(-60).join('\n').slice(-12000);
}

export function runCheck(context, name, command, args, options = {}) {
  const startedAt = Date.now();
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repositoryRoot,
    env: { ...context.environment, ...options.environment },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: options.timeout ?? 180_000,
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const combinedOutput = `${stdout}${stderr}`;
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);

  const warningLines = stripAnsi(combinedOutput)
    .split(/\r?\n/)
    .filter(line => /:\d+:\d+:\s*warning\b|\(!\)\s/.test(line));
  const totals = parseTestTotals(combinedOutput);
  const exitCode = result.status ?? (result.error ? 1 : 0);
  const status = exitCode !== 0 ? 'FAIL' : warningLines.length > 0 ? 'WARN' : 'PASS';

  return {
    name,
    command: [command, ...args].join(' '),
    status,
    exit_code: exitCode,
    duration_ms: Date.now() - startedAt,
    tests: totals,
    warnings: warningLines,
    failure_details: status === 'FAIL'
      ? result.error?.message ?? failureDetails(combinedOutput)
      : null,
  };
}

export function pytestCheck(context, name, testPaths, extraArgs = []) {
  return runCheck(
    context,
    name,
    pythonCommand,
    [
      '-m',
      'pytest',
      '-q',
      '-p',
      'no:cacheprovider',
      ...testPaths,
      ...extraArgs,
    ],
    { cwd: repositoryRoot },
  );
}

export function moduleResult(moduleName, checks, notImplemented = []) {
  const status = checks.some(check => check.status === 'FAIL')
    ? 'FAIL'
    : checks.some(check => check.status === 'WARN') || notImplemented.length > 0
      ? 'WARN'
      : 'PASS';
  return {
    module: moduleName,
    status,
    checks,
    not_implemented: notImplemented,
    totals: checks.reduce(
      (total, check) => ({
        passed: total.passed + check.tests.passed,
        failed: total.failed + check.tests.failed + check.tests.errors,
        skipped: total.skipped + check.tests.skipped,
      }),
      { passed: 0, failed: 0, skipped: 0 },
    ),
  };
}

export function emitModuleResult(result) {
  console.log(`QA_MODULE_RESULT ${JSON.stringify(result)}`);
  if (result.status === 'FAIL') process.exitCode = 1;
}

export function npmScriptArgs(script, extraArgs = []) {
  return ['--prefix', frontendDirectory, 'run', script, ...extraArgs];
}
