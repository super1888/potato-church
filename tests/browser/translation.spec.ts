import {expect} from '@playwright/test';
import {test} from './support';

test('reading the original from an English translation keeps the English interface and the original signature', async ({page}) => {
  const workPath = '/en/works/51e10000-0000-4000-8000-000000000001';
  await page.goto('/en?eye=51e10000-0000-4000-8000-000000000001');
  const card = page.getByTestId('featured-card');
  await expect(card).toContainText('Recorded by · 豆门编辑部');
  await expect(card).toContainText('Translated by · The Museum Editors');
  await expect(card.getByRole('link', {name:'View original'})).toHaveAttribute('href', workPath+'?view=original');
  await card.getByRole('link', {name:/Read the record/}).click();
  const work = page.getByRole('article');
  await expect(work.getByRole('heading',{level:1})).toHaveText('The Moon is a potato.');
  await expect(work).toContainText('Recorded by · 豆门编辑部');
  await expect(work).toContainText('Translated by · The Museum Editors');
  await work.getByRole('link', {name:'View original'}).click();
  expect(new URL(page.url()).pathname).toBe(workPath);
  await expect(page.locator('html')).toHaveAttribute('lang','en');
  await expect(work.getByRole('heading',{level:1})).toHaveText('月球是一颗土豆。');
  await expect(work).toContainText('月球表面有坑，土豆身上也有坑。');
  await expect(work).toContainText('Recorded by · 豆门编辑部');
  await expect(work).not.toContainText('The Museum Editors');
  await work.getByRole('link', {name:'Back to record'}).click();
  await expect(work.getByRole('heading',{level:1})).toHaveText('The Moon is a potato.');
});
