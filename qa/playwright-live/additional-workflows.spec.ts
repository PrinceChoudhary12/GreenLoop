import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

test('citizen and collector exchange messages, profile persists, rewards and analytics load with scoped access', async ({ browser, baseURL, request }) => {
  const suffix = randomUUID();
  const password = 'SyntheticIntegrationOnly321!';
  const accounts = {
    CITIZEN: { email: `workflow-citizen-${suffix}@example.test`, password },
    COLLECTOR: { email: `workflow-collector-${suffix}@example.test`, password },
    ADMIN: { email: process.env.QA_LIVE_ADMIN_EMAIL!, password: process.env.QA_LIVE_ADMIN_PASSWORD! },
  };
  const prefix = '/api/v1';
  const citizenRegistration = await request.post(`${prefix}/auth/register`, {
    data: { ...accounts.CITIZEN, name: 'Synthetic Release Citizen', password_confirm: password },
  });
  expect(citizenRegistration.status()).toBe(201);
  const collectorRegistration = await request.post(`${prefix}/auth/register/collector`, {
    data: { ...accounts.COLLECTOR, name: 'Synthetic Release Collector', password_confirm: password },
  });
  expect(collectorRegistration.status()).toBe(201);
  const operatorLogin = await request.post(`${prefix}/auth/login`, { data: accounts.ADMIN });
  expect(operatorLogin.ok()).toBeTruthy();
  const operatorHeaders = { Authorization: `Bearer ${(await operatorLogin.json()).access_token}` };
  const directory = await request.get(`${prefix}/admin/users?search=${encodeURIComponent(accounts.COLLECTOR.email)}`, {
    headers: operatorHeaders,
  });
  expect(directory.ok()).toBeTruthy();
  const payload = await directory.json();
  const collector = (Array.isArray(payload) ? payload : payload.items).find((user: { email: string }) =>
    user.email === accounts.COLLECTOR.email,
  );
  expect(collector).toBeTruthy();
  expect((await request.patch(`${prefix}/admin/users/${collector.id}/status`, {
    headers: operatorHeaders,
    data: { is_active: true },
  })).ok()).toBeTruthy();
  const login = async (role: keyof typeof accounts, width: number) => {
    const page = await browser.newPage({ baseURL, viewport: { width, height: 900 } });
    await page.goto('/login');
    await page.getByLabel('Email address').fill(accounts[role].email);
    await page.getByLabel('Password', { exact: true }).fill(accounts[role].password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/(dashboard|collector|admin)$/);
    return page;
  };
  const citizen = await login('CITIZEN', 390);
  const worker = await login('COLLECTOR', 1280);
  const admin = await login('ADMIN', 1280);
  const token = async (page: typeof citizen) => page.evaluate(() => localStorage.getItem('greenloop_token'));
  const headers = (value: string | null) => ({ Authorization: `Bearer ${value}` });
  const workerResponse = await worker.request.get('/api/v1/collectors/me', { headers: headers(await token(worker)) });
  expect(workerResponse.ok()).toBeTruthy();
  const workerId = (await workerResponse.json()).id;
  expect(workerId).toBeTruthy();
  await citizen.goto('/profile');
  await citizen.getByRole('button', { name: 'Edit', exact: true }).click();
  await citizen.getByLabel('Full Name').fill('Local Release Citizen');
  await citizen.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(citizen.getByRole('heading', { name: 'Local Release Citizen' })).toBeVisible();
  await citizen.reload();
  await expect(citizen.getByRole('heading', { name: 'Local Release Citizen' })).toBeVisible();
  const rewards = citizen.waitForResponse(r => r.url().includes('/rewards/leaderboard'));
  await citizen.goto('/rewards');
  expect((await rewards).status()).toBe(200);
  await expect(citizen.getByRole('heading', { name: 'Eco Rewards & Impact Badges' })).toBeVisible();
  for (const path of ['/analytics/overview', '/admin/metrics']) {
    expect((await citizen.request.get('/api/v1' + path, { headers: headers(await token(citizen)) })).status()).toBe(403);
  }
  const analytics = admin.waitForResponse(r => r.url().includes('/analytics/overview'));
  await admin.goto('/admin/analytics');
  expect((await analytics).status()).toBe(200);
  await expect(admin.getByLabel('Platform Overview KPIs')).toBeVisible();
  await citizen.goto('/messages');
  await citizen.getByRole('button', { name: 'Start new conversation' }).click();
  await citizen.getByLabel('Recipient User ID').fill(String(workerId));
  const message = `Synthetic release check ${Date.now()}`;
  await citizen.getByLabel('Initial Message (Optional)', { exact: true }).fill(message);
  await citizen.getByRole('button', { name: 'Start Chat', exact: true }).click();
  await expect(citizen.getByRole('log').getByText(message)).toBeVisible();
  await worker.goto('/messages');
  await worker.getByText('Local Release Citizen', { exact: true }).first().click();
  await expect(worker.getByRole('log').getByText(message)).toBeVisible();
  const reply = `Received ${message}`;
  await worker.getByRole('textbox', { name: 'Type your message' }).fill(reply);
  await worker.getByRole('button', { name: 'Send message' }).click();
  await expect(worker.getByRole('log').getByText(reply)).toBeVisible();
  await expect(citizen.getByRole('log').getByText(reply)).toBeVisible({ timeout: 20000 });
});
