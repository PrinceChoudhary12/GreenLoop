import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const qaDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(qaDirectory, '..');
const moduleNames = ['health', 'backend', 'frontend', 'security', 'e2e'];
const modules = [];

for (const moduleName of moduleNames) {
  const modulePath = path.join(qaDirectory, 'modules', `${moduleName}.mjs`);
  const child = spawnSync(process.execPath, [modulePath], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 240_000,
  });
  const output = `${child.stdout ?? ''}${child.stderr ?? ''}`;
  if (output) process.stdout.write(output);

  const marker = output.match(/^QA_MODULE_RESULT (.+)$/m);
  if (!marker) {
    modules.push({
      module: moduleName,
      status: 'FAIL',
      checks: [{
        name: `Run ${moduleName} module`,
        status: 'FAIL',
        exit_code: child.status ?? 1,
        tests: { passed: 0, failed: 1, skipped: 0, errors: 0 },
        failure_details: (child.error?.message ?? output.trim().slice(-12000)) || 'Module did not emit a result.',
      }],
      not_implemented: [],
      totals: { passed: 0, failed: 1, skipped: 0 },
    });
    continue;
  }

  try {
    const result = JSON.parse(marker[1]);
    if (child.status !== 0 && result.status !== 'FAIL') {
      result.status = 'FAIL';
      result.checks.push({
        name: `Module process exit: ${moduleName}`,
        status: 'FAIL',
        exit_code: child.status ?? 1,
        tests: { passed: 0, failed: 1, skipped: 0, errors: 0 },
        failure_details: child.error?.message ?? 'Module exited unsuccessfully.',
      });
      result.totals.failed += 1;
    }
    modules.push(result);
  } catch (error) {
    modules.push({
      module: moduleName,
      status: 'FAIL',
      checks: [{
        name: `Parse ${moduleName} result`,
        status: 'FAIL',
        exit_code: 1,
        tests: { passed: 0, failed: 1, skipped: 0, errors: 0 },
        failure_details: error instanceof Error ? error.message : String(error),
      }],
      not_implemented: [],
      totals: { passed: 0, failed: 1, skipped: 0 },
    });
  }
}

const limitations = [
  {
    classification: 'NOT IMPLEMENTED',
    area: 'Production deployment smoke checks',
    details: 'No production endpoints, accounts, or credentials are contacted.',
  },
  {
    classification: 'NOT IMPLEMENTED',
    area: 'Browser-to-live-backend integration',
    details: 'Playwright intercepts API calls; the actual API lifecycle is exercised separately through isolated FastAPI TestClient tests.',
  },
  {
    classification: 'NOT IMPLEMENTED',
    area: 'Live cloud storage integration',
    details: 'Cloudinary and Supabase are not contacted; QA disables cloud credentials and existing backend fixtures mock storage.',
  },
  {
    classification: 'NOT IMPLEMENTED',
    area: 'Dependency advisory feed checks',
    details: 'No live package vulnerability database is queried by these local QA commands.',
  },
  {
    classification: 'NOT IMPLEMENTED',
    area: 'Live map provider',
    details: 'The current map is schematic and no live map provider integration is exercised.',
  },
  {
    classification: 'WARN',
    area: 'Public report media URLs',
    details: 'The existing /uploads route remains publicly accessible to anyone who obtains a media URL.',
  },
  {
    classification: 'WARN',
    area: 'Forwarded-IP authentication rate limiting',
    details: 'Synthetic tests cover transport-peer and forwarded-chain trust. Hosted ingress behavior still requires staging verification.',
  },
];
const moduleLimitations = modules.flatMap(module => module.not_implemented.map(details => ({
  classification: 'NOT IMPLEMENTED',
  area: `${module.module} module`,
  details,
})));
const allLimitations = [...limitations, ...moduleLimitations];

const totals = modules.reduce(
  (result, module) => ({
    passed: result.passed + module.totals.passed,
    failed: result.failed + module.totals.failed,
    skipped: result.skipped + module.totals.skipped,
  }),
  { passed: 0, failed: 0, skipped: 0 },
);
const classificationCounts = { PASS: 0, FAIL: 0, WARN: 0, 'NOT IMPLEMENTED': 0 };
for (const module of modules) {
  for (const check of module.checks) classificationCounts[check.status] += 1;
  classificationCounts['NOT IMPLEMENTED'] += module.not_implemented.length;
}
for (const limitation of limitations) classificationCounts[limitation.classification] += 1;

const hasFailures = modules.some(module => module.status === 'FAIL');
const hasWarnings = modules.some(module => module.status === 'WARN') || limitations.some(
  limitation => limitation.classification === 'WARN' || limitation.classification === 'NOT IMPLEMENTED',
);
const overallStatus = hasFailures ? 'FAIL' : hasWarnings ? 'WARN' : 'PASS';
const generatedAt = new Date();
const timestamp = generatedAt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const reportsDirectory = path.join(qaDirectory, 'reports');
mkdirSync(reportsDirectory, { recursive: true });

const report = {
  generated_at: generatedAt.toISOString(),
  overall_status: overallStatus,
  classifications: classificationCounts,
  test_totals: {
    ...totals,
    executed: totals.passed + totals.failed + totals.skipped,
    note: 'Totals count executions; tests repeated across modules are counted each time.',
  },
  modules,
  failures: modules.flatMap(module => module.checks
    .filter(check => check.status === 'FAIL')
    .map(check => ({ module: module.module, ...check }))),
  deployment_readiness_limitations: allLimitations,
};

const jsonPath = path.join(reportsDirectory, `local-qa-${timestamp}.json`);
const markdownPath = path.join(reportsDirectory, `local-qa-${timestamp}.md`);
writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });

const moduleRows = modules.map(module => {
  const moduleTests = module.totals;
  return `| ${module.module} | ${module.status} | ${moduleTests.passed} | ${moduleTests.failed} | ${moduleTests.skipped} |`;
}).join('\n');
const checkRows = modules.flatMap(module => module.checks.map(check =>
  `| ${module.module} | ${check.name} | ${check.status} | ${check.tests.passed} | ${check.tests.failed + check.tests.errors} | ${check.tests.skipped} |`,
)).join('\n');
const limitationRows = allLimitations.map(item =>
  `| ${item.classification} | ${item.area} | ${item.details} |`,
).join('\n');
const failures = report.failures.length
  ? report.failures.map(item => `### ${item.module}: ${item.name}\n\n\`\`\`text\n${item.failure_details}\n\`\`\``).join('\n\n')
  : 'No failed checks.';
const markdown = `# GreenLoop Local QA Report

- Generated: ${report.generated_at}
- Overall: **${overallStatus}**
- Test executions: **${report.test_totals.executed}** (${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped)
- Classifications: PASS ${classificationCounts.PASS}, FAIL ${classificationCounts.FAIL}, WARN ${classificationCounts.WARN}, NOT IMPLEMENTED ${classificationCounts['NOT IMPLEMENTED']}

## Modules

| Module | Status | Passed | Failed | Skipped |
|---|---:|---:|---:|---:|
${moduleRows}

## Check details

| Module | Check | Classification | Passed | Failed | Skipped |
|---|---|---:|---:|---:|---:|
${checkRows}

## Failure details

${failures}

## Deployment-readiness limitations

| Classification | Area | Details |
|---|---|---|
${limitationRows}

The QA commands use an in-memory SQLite database, temporary upload directories, and synthetic test identities. Migration tests are excluded. This report is not evidence of production deployment readiness.
`;
writeFileSync(markdownPath, markdown, { flag: 'wx' });

console.log(`Local QA status: ${overallStatus}`);
console.log(`Tests: ${totals.passed} passed, ${totals.failed} failed, ${totals.skipped} skipped`);
console.log(`Report: ${path.relative(repositoryRoot, markdownPath)}`);
console.log(`JSON: ${path.relative(repositoryRoot, jsonPath)}`);
if (hasFailures) process.exitCode = 1;
