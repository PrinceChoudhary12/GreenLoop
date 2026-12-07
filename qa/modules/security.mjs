import { createQaContext, emitModuleResult, moduleResult, pytestCheck } from '../lib/runner.mjs';

const context = createQaContext();
try {
  const checks = [
    pytestCheck(context, 'Authentication, authorization, ownership and security hardening', [
      'backend/tests/test_auth.py',
      'backend/tests/test_admin.py',
      'backend/tests/test_collectors.py',
      'backend/tests/test_reports.py',
      'backend/tests/test_pickups.py',
      'backend/tests/test_messaging.py',
      'backend/tests/test_notifications.py',
      'backend/tests/test_security_hardening.py',
    ]),
  ];
  emitModuleResult(moduleResult('security', checks, [
    'NOT IMPLEMENTED: Hosted ingress and historical provider exposure require separate verification.',
    'NOT IMPLEMENTED: Current third-party dependency advisories are not queried by this local module.',
  ]));
} finally {
  context.cleanup();
}
