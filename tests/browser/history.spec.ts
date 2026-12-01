import {randomUUID} from 'node:crypto';
import {expect} from '@playwright/test';
import {query, test} from './support';

for (const change of ['移出精选', '撤回展示授权'] as const) {
  test('新增精选可从首页选中，' + change + '后返回浏览器历史不恢复原文', async ({page, request}) => {
    const workId = randomUUID();
    const subject = '手写展签-' + workId.slice(0, 8);
    const reason = '一枚新观察：笔尖与芽眼都先露出一点。';
    const credit = '临时展品作者-' + workId.slice(0, 8);
    const prepared = await query(`select public.create_s1_work($1,
      (select owner_id from public.works where state='published' limit 1),
      'zh',$2,$3,'原来展签也会发芽。',$4) as version`, [workId,subject,reason,credit]);
    const version = prepared.rows[0].version;
    await query(`insert into public.rank_evidence(canonical_work_id, source_kind, source_id,
      source_version_id,actor_id,reason) select id,'featured',$1,$2,owner_id,'有独立观察的署名歪理'
      from public.works where id=$1`, [workId,version]);

    // Detect a stale visible frame even when the browser restores a document before reloading it.
    await page.addInitScript(({subject}) => {
      addEventListener('pageshow', () => {
        requestAnimationFrame(() => {
          if (sessionStorage.getItem('history-check') === subject &&
              getComputedStyle(document.documentElement).visibility === 'visible' &&
              document.body.innerText.includes(subject)) {
            sessionStorage.setItem('stale-work-visible', subject);
          }
        });
      });
    }, {subject});
    await page.goto('/zh');
    const eye = page.getByRole('button', {name: new RegExp('^芽眼 .*' + subject + '$')});
    await eye.click();
    await expect(page.getByTestId('featured-card')).toContainText(reason);
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('link', {name: /写一张物证卡/}).last().click();
    await expect(page).toHaveURL(/\/zh\/compose$/);
    if (change === '移出精选') {
      const changed = await query(`update public.rank_evidence set status='withdrawn'
        where canonical_work_id=$1 and source_kind='featured' and status='accepted'`, [workId]);
      expect(changed.rowCount).toBe(1);
      // Removal from the exhibition leaves the author's separately permitted source intact.
      expect((await request.get('/api/v1/works/' + workId)).status()).toBe(200);
    } else {
      const changed = await query(`update public.sentence_grants set state='withdrawn',revision=revision+1
        where sentence_version_id=$1 and purpose='display' and state='granted'`, [version]);
      expect(changed.rowCount).toBe(1);
      expect((await request.get('/api/v1/works/' + workId)).status()).toBe(404);
    }
    await page.evaluate(subject => sessionStorage.setItem('history-check',subject), subject);
    await page.goBack({waitUntil: 'commit'});
    await expect(page.getByTestId('featured-card')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(subject);
    await expect(page.getByTestId('featured-card')).not.toContainText(reason);
    await expect(page.locator('body')).not.toContainText(credit);
    expect(await page.evaluate(() => sessionStorage.getItem('stale-work-visible'))).toBeNull();
    expect((await request.get('/zh?eye=' + workId)).status()).toBe(200);
  });
}
