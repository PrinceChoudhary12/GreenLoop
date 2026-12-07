import { expect, test } from '@playwright/test';

test('collector registration displays pending approval without storing a token', async ({ page }) => {
  await page.route('**/health', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      status: 'healthy',
      app_name: 'GreenLoop',
      version: '1.0.0',
      environment: 'qa',
      components: {
        database: { status: 'healthy', details: 'isolated QA database' },
      },
    }),
  }));
  await page.route('**/api/v1/auth/register/collector', route => route.fulfill({
    status: 201,
    contentType: 'application/json',
    body: JSON.stringify({
      message: 'Collector registration submitted. Your account is pending administrator approval.',
    }),
  }));

  await page.goto('/register');
  await page.getByRole('button', { name: /Waste Collector/ }).click();
  await page.getByLabel('Full name').fill('QA Applicant');
  await page.getByLabel('Email address').fill('qa-applicant@example.test');
  await page.getByLabel('Password', { exact: true }).fill('QA-only-password-123!');
  await page.getByLabel('Confirm password', { exact: true }).fill('QA-only-password-123!');
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('status')).toContainText('pending administrator approval');
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  expect(await page.evaluate(() => localStorage.getItem('greenloop_token'))).toBeNull();
});
