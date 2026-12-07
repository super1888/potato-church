import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {expect} from '@playwright/test';
import {query, test} from './support';

test('实际暂停本地 PostgreSQL 后保留草稿，以站方示例兜底，再恢复读写', async ({page, request}) => {
  const control = process.env.POTATO_TEST_DB_CONTROL;
  if (!control) throw new Error('The local browser runner must provide PostgreSQL pause/resume control.');
  const workId = randomUUID();
  const credit = '仅联机可见-' + workId.slice(0, 8);
  await query(`select public.create_s1_work($1,(select owner_id from public.works where state='published' limit 1),
    'zh','蒸锅','蒸锅和土豆都在冒热气。','蒸锅也有一颗土豆心。',$2)`, [workId,credit]);
  await page.goto('/zh/works/' + workId);
  await expect(page.getByText(credit, {exact:true})).toBeVisible();
  await page.goto('/zh/compose');
  const draft = '留在此设备的平底锅土豆';
  await page.getByRole('textbox', {name: '对象', exact: true}).fill(draft);
  const health = async () => (await request.get('/api/v1/health')).status();
  try {
    writeFileSync(control, 'pause');
    await expect.poll(health, {timeout: 20000}).toBe(503);
    const probe = await (await request.get('/api/v1/health')).json();
    expect(probe.status).toBe('unavailable');
    expect(probe.phase).toBe('connect');
    for (const locale of ['zh','en']) {
      await page.goto('/' + locale);
      const sample = page.getByTestId('featured-card');
      await expect(sample).toContainText(locale === 'zh' ? '离线 · 站方示例' : 'Offline · house example');
      await expect(sample).not.toContainText(credit);
      await expect(page.locator('#potato-subject')).toBeEditable();
    }
    const originalView = '/works/' + workId + '?view=original';
    await page.goto('/zh' + originalView);
    await expect(page.getByTestId('offline')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(credit);
    await page.getByRole('link', {name:'EN', exact:true}).click();
    await expect(page).toHaveURL('/en' + originalView);
    await expect(page.getByTestId('offline')).toContainText('Permanent museum example');
    await page.getByRole('link', {name:'中', exact:true}).click();
    await expect(page).toHaveURL('/zh' + originalView);
    await page.getByRole('link', {name:'本地试排'}).click();
    await expect(page.getByRole('textbox', {name: '对象', exact: true})).toHaveValue(draft);
    await page.getByRole('textbox', {name: '共同点', exact: true}).fill('暂停期间也能记下这条共同点。');
    await page.reload();
    await expect(page.getByRole('textbox', {name: '共同点', exact: true})).toHaveValue('暂停期间也能记下这条共同点。');
    await page.goto('/zh/works/' + workId);
    await expect(page.getByTestId('offline')).toBeVisible();
  } finally {
    writeFileSync(control, 'resume');
    await expect.poll(health, {timeout: 25000}).toBe(200);
  }
  await page.getByRole('link', {name: '重试联机'}).click();
  await expect(page).toHaveURL(new RegExp('/zh/works/' + workId + '$'));
  await expect(page.getByText(credit, {exact:true})).toBeVisible();
  await page.goto('/zh');
  await expect(page.getByTestId('featured-card')).toBeVisible();
});
