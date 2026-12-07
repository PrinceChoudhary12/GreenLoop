import path from 'node:path';
import {
  createQaContext,
  emitModuleResult,
  moduleResult,
  npmCommand,
  npmScriptArgs,
  repositoryRoot,
  runCheck,
} from '../lib/runner.mjs';

const context = createQaContext();
try {
  const checks = [
    runCheck(context, 'Frontend Vitest suite', npmCommand, npmScriptArgs('test', ['--', '--run'])),
    runCheck(context, 'Frontend lint', npmCommand, npmScriptArgs('lint')),
    runCheck(context, 'TypeScript and production build', npmCommand, npmScriptArgs('build')),
    runCheck(
      context,
      'Playwright browser smoke tests',
      path.join(repositoryRoot, 'node_modules', '.bin', 'playwright'),
      ['test', '--config', 'qa/playwright.config.ts'],
      { timeout: 120_000 },
    ),
  ];
  emitModuleResult(moduleResult('frontend', checks, [
    'NOT IMPLEMENTED: Playwright intercepts API calls; browser-to-live-backend integration is not exercised.',
  ]));
} finally {
  context.cleanup();
}
