import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const password = 'DisposableBrowserFixture123!';
const api = '/api/v1';

test('citizen photo and pickup flow reaches PostgreSQL and respects all three roles', async ({ page, request, browser, baseURL }) => {
  const id = randomUUID();
  const citizenEmail = `citizen-${id}@example.test`;
  const collectorEmail = `collector-${id}@example.test`;
  const register = (email: string) => ({ name: 'Synthetic QA Account', email, password, password_confirm: password });
  const headers = (token: string) => ({ Authorization: `Bearer ${token}` });

  await page.goto('/register');
  await page.getByLabel('Full name').fill('Synthetic QA Citizen');
  await page.getByLabel('Email address').fill(citizenEmail);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const citizenToken = await page.evaluate(() => localStorage.getItem('greenloop_token'));
  expect(citizenToken).toBeTruthy();

  await page.goto('/report-waste');
  await page.getByLabel('Waste Category').selectOption('PLASTIC');
  await page.getByLabel('Description').fill('Synthetic browser fixture for waste collection.');
  await page.locator('#waste-location').fill('Synthetic QA location');
  await page.locator('#waste-image').setInputFiles({
    name: 'synthetic.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGNkaGBgYGBgAhEMDAAGKgCE2O/yUgAAAABJRU5ErkJggg==', 'base64'),
  });
  const submitted = page.waitForResponse(r => r.url().endsWith('/api/v1/reports') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Submit Report' }).click();
  const submission = await submitted;
  expect(submission.status()).toBe(201);
  const report = await submission.json();
  await expect(page).toHaveURL(new RegExp(`/reports/${report.id}$`));
  await expect(page.getByRole('img', { name: 'Waste photo submitted with report' })).toBeVisible();
  expect((await request.get(report.image_path)).status()).toBe(401);

  const unrelated = await request.post(`${api}/auth/register`, { data: register(`unrelated-${id}@example.test`) });
  expect(unrelated.status()).toBe(201);
  expect((await request.get(report.image_path, { headers: headers((await unrelated.json()).access_token) })).status()).toBe(404);
  const application = await request.post(`${api}/auth/register/collector`, { data: register(collectorEmail) });
  expect(application.status()).toBe(201);
  const admin = await request.post(`${api}/auth/login`, {
    data: { email: process.env.QA_LIVE_ADMIN_EMAIL, password: process.env.QA_LIVE_ADMIN_PASSWORD },
  });
  expect(admin.ok()).toBeTruthy();
  const operator = headers((await admin.json()).access_token);
  const users = await request.get(`${api}/admin/users?search=${encodeURIComponent(collectorEmail)}`, { headers: operator });
  const directory = await users.json();
  const collector = (Array.isArray(directory) ? directory : directory.items).find((user: { email: string }) => user.email === collectorEmail);
  expect(collector).toBeTruthy();
  expect((await request.patch(`${api}/admin/users/${collector.id}/status`, {
    headers: operator, data: { is_active: true },
  })).ok()).toBeTruthy();
  const login = await request.post(`${api}/auth/login`, { data: { email: collectorEmail, password } });
  expect(login.ok()).toBeTruthy();
  const worker = headers((await login.json()).access_token);
  expect((await request.post(`${api}/collectors/reports/${report.id}/claim`, { headers: worker })).ok()).toBeTruthy();
  expect((await request.get(report.image_path, { headers: worker })).status()).toBe(200);

  const pickup = await request.post(`${api}/pickups`, {
    headers: headers(citizenToken!), data: { report_id: report.id },
  });
  expect(pickup.status()).toBe(201);
  const pickupId = (await pickup.json()).id;
  const date = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  expect((await request.post(`${api}/admin/pickups/${pickupId}/schedule`, {
    headers: operator, data: { collector_id: collector.id, scheduled_date: date, time_slot: 'Morning' },
  })).ok()).toBeTruthy();
  for (const transition of ['accept', 'start', 'complete']) {
    expect((await request.post(`${api}/collectors/pickups/${pickupId}/${transition}`, { headers: worker })).ok()).toBeTruthy();
  }
  await page.reload();
  await expect(page.getByText(/resolved/i).first()).toBeVisible();
  expect((await request.get(`${api}/admin/metrics`, { headers: operator })).ok()).toBeTruthy();

  await page.goto('/notifications');
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByText(/Marked \d+ notifications as read/)).toBeVisible();
  const unread = await request.get(`${api}/notifications/unread-count`, { headers: headers(citizenToken!) });
  expect(unread.ok()).toBeTruthy();
  expect((await unread.json()).unread_count).toBe(0);

  for (const [email, secret, heading] of [
    [process.env.QA_LIVE_ADMIN_EMAIL!, process.env.QA_LIVE_ADMIN_PASSWORD!, 'System Administration'],
    [collectorEmail, password, 'Collector Workspace'],
  ]) {
    const staff = await browser.newPage({ baseURL });
    try {
      await staff.goto('/login');
      await staff.getByLabel('Email address').fill(email);
      await staff.getByLabel('Password', { exact: true }).fill(secret);
      await staff.getByRole('button', { name: 'Sign in' }).click();
      await expect(staff.getByRole('heading', { name: heading })).toBeVisible();
    } finally {
      await staff.close();
    }
  }
});

test('registration fits a small viewport and exposes keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/register');
  const fullName = page.getByRole('textbox', { name: 'Full name' });
  await expect(fullName).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (await fullName.evaluate(input => input === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(fullName).toBeFocused();
  await page.keyboard.type('Keyboard fixture');
  await expect(fullName).toHaveValue('Keyboard fixture');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeFocused();
});
