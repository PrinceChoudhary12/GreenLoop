import { createQaContext, emitModuleResult, moduleResult, pytestCheck } from '../lib/runner.mjs';

const context = createQaContext();
try {
  const checks = [
    pytestCheck(context, 'Complete backend pytest suite', [
      'backend/tests',
      '--ignore=backend/tests/test_migrations.py',
      '--ignore=backend/tests/test_report_coordinate_migration.py',
    ]),
  ];
  emitModuleResult(moduleResult('backend', checks, [
    'NOT IMPLEMENTED: Migration test suites are excluded to avoid modifying schemas or database state.',
  ]));
} finally {
  context.cleanup();
}
