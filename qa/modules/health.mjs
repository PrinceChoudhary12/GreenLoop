import { createQaContext, emitModuleResult, moduleResult, pytestCheck } from '../lib/runner.mjs';

const context = createQaContext();
try {
  const checks = [
    pytestCheck(context, 'Application root and API health endpoints', ['backend/tests/test_health.py']),
  ];
  emitModuleResult(moduleResult('health', checks));
} finally {
  context.cleanup();
}
