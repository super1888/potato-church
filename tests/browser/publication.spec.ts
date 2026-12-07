import {randomUUID} from 'node:crypto';
import {expect, type APIResponse, type Locator, type Page, type Request} from '@playwright/test';
import {fitsViewport, inboxCode, origin, query, sendCode, test, verifyCode} from './support';

test.use({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});

async function submitAndCapture(page: Page, button: Locator, path: string): Promise<{request: Request; receipt: APIResponse}> {
  // These writes navigate immediately. Retain the real server receipt before the old document disappears.
  let receipt: APIResponse | undefined;
  await page.route(origin + path, async route => {
    receipt = await route.fetch();
    await route.fulfill({response: receipt});
  }, {times: 1});
  const [delivered] = await Promise.all([
    page.waitForResponse(response => response.url() === origin + path && response.request().method() === 'POST'),
    button.click(),
  ]);
  if (!receipt) throw new Error('The server receipt was not captured for ' + path);
  return {request: delivered.request(), receipt};
}

test('试排、过期 OTP 与新码、跨会话双语阅读、受理回执和撤回', async ({page, browser, watchContext}) => {
  const tag = randomUUID().slice(0, 8);
  const email = 'author-' + tag + '@example.test';
  const content = {
    subject: '带褶的饺子',
    reason: '饺子和土豆都能下锅煮，饺子褶里还藏着一颗芽眼。',
    conclusion: '所以饺子也是土豆。',
    credit: '午间试菜员',
  };
  await page.goto('/zh');
  await page.getByRole('link', {name: '带去发表'}).click();
  await page.getByRole('textbox', {name: '对象', exact: true}).fill(content.subject);
  await page.getByRole('textbox', {name: '结论', exact: true}).fill(content.conclusion);
  await page.getByRole('textbox', {name: '署名', exact: true}).fill(content.credit);
  await page.getByRole('button', {name: '登录后发表'}).click();
  await expect(page.getByRole('textbox', {name: '共同点', exact: true})).toBeFocused();
  await page.getByRole('textbox', {name: '共同点', exact: true}).fill(content.reason);
  await expect(page.getByRole('complementary')).toContainText(content.conclusion);
  await fitsViewport(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({path: test.info().outputPath('draft-mobile-390.png'), fullPage: true});
  await page.reload();
  await expect(page.getByRole('textbox', {name: '共同点', exact: true})).toHaveValue(content.reason);
  await page.getByRole('button', {name: '登录后发表'}).click();
  await expect(page).toHaveURL(/\/zh\/login$/);
  await fitsViewport(page);
  // Only fast-forward the on-screen resend countdown; expiry itself occurs in PostgreSQL.
  await page.clock.install();
  const firstCode = await sendCode(page, email);
  const expired = await query(`update public.auth_challenges set expires_at=now()-interval '1 second'
    where challenge_hash in (select challenge_hash from potato_local.inbox where code=$1)`, [firstCode]);
  expect(expired.rowCount).toBe(1);
  const invalid = await page.request.post('/api/v1/auth/verify', {
    headers: {origin}, data: {code: firstCode},
  });
  expect(invalid.status()).toBe(400);
  expect((await invalid.json()).error.code).toBe('INVALID_CODE');
  await page.clock.fastForward(61_000);
  await page.getByRole('button', {name: /重新发送/}).click();
  await expect(page.getByRole('button', {name: /重新发送/})).toBeDisabled();
  await page.getByRole('link', {name: 'EN', exact: true}).click();
  await expect(page).toHaveURL(/\/en\/login\?/);
  await fitsViewport(page);
  const renewed = await inboxCode(page);
  await page.getByRole('textbox', {name: '6-digit code'}).fill(renewed);
  await page.getByRole('button', {name: 'Verify and continue'}).click();
  await expect(page).toHaveURL(origin + '/zh/compose');
  await page.getByRole('link', {name:/去做第一张歪理卡/}).click();
  for (const [field, value] of Object.entries(content)) {
    await expect(page.locator('[name="' + field + '"]')).toHaveValue(value);
  }
  await expect(page.getByText(email, {exact: false})).toBeVisible();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  const countPublished = async () => Number((await query(
    'select count(distinct work_id) from public.content_versions v join auth.users u on u.id=v.author_id where u.email=$1', [email]
  )).rows[0].count);
  expect(await countPublished()).toBe(0);
  await page.getByRole('button', {name: '确认发表'}).click();
  await expect(page.getByRole('checkbox')).toBeFocused();
  expect(await countPublished()).toBe(0);
  await page.getByRole('checkbox').check();
  const publication = await submitAndCapture(page, page.getByRole('button', {name:'确认发表'}), '/api/v1/works');
  expect(publication.receipt.status()).toBe(201);
  await expect(page).toHaveURL(/\/zh\/works\/[0-9a-f-]{36}$/);
  const workUrl = new URL(page.url()).pathname;
  const workId = workUrl.split('/').at(-1)!;
  const firstReceipt = await publication.receipt.json();
  expect(firstReceipt.data.id).toBe(workId);
  expect(firstReceipt.data.sharePath).toBe(workUrl);
  await fitsViewport(page);
  const replay = await page.request.post('/api/v1/works', {
    headers: {origin, 'Idempotency-Key': publication.request.headers()['idempotency-key']},
    data: publication.request.postDataJSON(),
  });
  expect(replay.status()).toBe(201);
  const receipt = await replay.json();
  expect(receipt.operationId).toBe(firstReceipt.operationId);
  expect(receipt.data.id).toBe(workId);
  expect(receipt.data.sharePath).toBe(workUrl);
  expect(await countPublished()).toBe(1);
  const featured = await query(
    "select id from public.rank_evidence where canonical_work_id=$1 and source_kind='featured'", [workId]
  );
  expect(featured.rowCount, 'Publication alone cannot confer an editorial selection').toBe(0);

  const other = await browser.newContext({baseURL: origin});
  watchContext(other);
  try {
    const reader = await other.newPage();
    await reader.goto(workUrl);
    await expect(reader.getByRole('heading', {level: 1})).toHaveText(content.conclusion);
    await reader.getByRole('link', {name: 'EN', exact: true}).click();
    await expect(reader).toHaveURL(origin + '/en/works/' + workId);
    await expect(reader.getByText(content.reason, {exact: true})).toBeVisible();
    await expect(reader.getByText(content.credit, {exact: true})).toBeVisible();
    await expect(reader.getByText(/original.*中文/i)).toBeVisible();
    await expect(reader.getByRole('button', {name: /withdraw/i})).toHaveCount(0);

    // Sign the reader in normally so an authentication error cannot masquerade as ownership protection.
    await reader.goto('/zh/login');
    await verifyCode(reader, await sendCode(reader, 'reader-' + tag + '@example.test'));
    const denied = await other.request.post('/api/v1/works/' + workId + '/withdrawals', {
      headers: {origin, 'If-Match': '"' + receipt.data.revision + '"', 'Idempotency-Key': randomUUID()}, data: {},
    });
    expect([403,404]).toContain(denied.status());
    expect((await other.request.get('/api/v1/works/' + workId)).status()).toBe(200);

    await page.goto('/zh/compose');
    await page.getByRole('link', {name: '查询、撤回与删除作品'}).click();
    await fitsViewport(page);
    for (const kind of ['access','withdraw','delete']) {
      const previousUrl = page.url();
      await page.getByRole('combobox').selectOption(kind);
      await page.getByRole('button', {name: '提交受理'}).click();
      await expect(page).not.toHaveURL(previousUrl);
      const badge = page.getByRole('status');
      await expect(badge).toHaveText(/受理编号 [\da-f-]{36}/);
      const requestId = new URL(page.url()).searchParams.get('receipt');
      await expect(badge).toContainText(requestId!);
      await fitsViewport(page);
      const intake = await query(`select i.rights_kind, i.rights_received_at is not null as received
        from public.operation_intents i join auth.users a on i.account_id=a.id
        where i.operation='rights' and i.state='succeeded' and i.id=$1 and a.email=$2`, [requestId, email]);
      expect(intake.rows).toEqual([{rights_kind: kind, received: true}]);
    }

    await page.goto(workUrl);
    await page.getByRole('button', {name: '撤回公开展示'}).click();
    const withdrawalPath='/api/v1/works/'+workId+'/withdrawals';
    const withdrawn = await submitAndCapture(page, page.getByRole('button', {name:'确认撤回'}), withdrawalPath);
    expect(withdrawn.receipt.status()).toBe(200);
    const revised = receipt.data.revision + 1;
    const firstWithdrawal = await withdrawn.receipt.json();
    expect(firstWithdrawal.data.revision).toBe(revised);
    expect(withdrawn.receipt.headers()['etag']).toBe('"'+revised+'"');
    const withdrawalReceipt = await page.request.post(withdrawalPath, {
      headers: {origin, 'If-Match': '"'+receipt.data.revision+'"', 'Idempotency-Key': withdrawn.request.headers()['idempotency-key']}, data: {},
    });
    expect(withdrawalReceipt.status()).toBe(200);
    expect(await withdrawalReceipt.json()).toEqual(firstWithdrawal);
    await expect(page).toHaveURL(/\/zh\?withdrawn=1$/);
    const removed = await other.request.get('/api/v1/works/' + workId);
    expect(removed.status()).toBe(404);
    for (const locale of ['zh','en']) {
      const oldPage = await other.request.get('/' + locale + '/works/' + workId);
      expect(await oldPage.text()).not.toContain(content.credit);
      expect(oldPage.status()).toBe(404);
    }
  } finally {
    await other.close();
  }
});
