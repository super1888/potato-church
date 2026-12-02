import {randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {expect,test,type Page} from '@playwright/test';
import jsQR from 'jsqr';
import pg from 'pg';
import sharp from 'sharp';
import {requireLocalDatabase} from '../../src/server/db';
import {recipe} from '../fixtures/s5-plates';
import {fitsViewport,origin,sendCode,verifyCode} from './support';

const credit='陈 · Lin Li and Jill Hill in Little Italy';
const sample=recipe(13);
const [name,amounts]=sample.blocks[0].text.split('\n');
const ingredients=amounts.replace(/。$/,'').split('，');
const steps=sample.blocks.slice(1).map((block,index)=>index<8?block.text.split('。')[0]+'。':block.text);

// S5 can exercise personal recipes before S6 uploads exist. Append a new
// immutable version on the same work; the author grants export in the UI.
async function saveRecipe(owner:string,work:string,object:string,seq:1|2) {
  const db=new pg.Client({connectionString:requireLocalDatabase()});
  await db.connect();
  const version=randomUUID();
  try {
    await db.query('begin');
    if(seq===1) {
      await db.query('insert into public.accounts(id) values($1) on conflict do nothing',[owner]);
      await db.query('insert into public.works(id,owner_id) values($1,$2)',[work,owner]);
      await db.query("insert into public.use_objects(id,kind,host_work_id,owner_id) values($1,'single',$2,$3)",[object,work,owner]);
    }
    const recipeBody={name,ingredients,steps:steps.slice(0,seq===1?12:13),minutes:45,servings:4};
    await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,credit,stamp_code,body)
      values($1,$2,$3,$4,'zh',$5,'personal_recipe',$6)`,[version,work,seq,owner,credit,{recipe:recipeBody}]);
    await db.query('insert into public.work_parts values($1,1,$1)',[version]);
    await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
      values($1,$2,$3,'display','granted')`,[owner,version,object]);
    await db.query("update public.works set state='published',current_version_id=$2,revision=revision+1,published_at=coalesce(published_at,now()) where id=$1",[work,version]);
    if(seq===2) await db.query('update public.use_objects set revision=revision+1 where id=$1',[object]);
    await db.query('commit');
  } catch(error) {await db.query('rollback');throw error;}
  finally {await db.end();}
}

async function chooseRecipe(page:Page,work:string) {
  await page.goto('/zh/works/'+work);
  await expect(page.getByRole('heading',{level:1})).toHaveText(name);
  const options=page.getByRole('group',{name:'选择完整导出片段'});
  const grant=options.getByRole('button',{name:/^允许导出 · 原文/});
  await grant.focus();
  await Promise.all([page.waitForEvent('load'),page.keyboard.press('Enter')]);
  const original=options.getByRole('checkbox',{name:/^原文 · zh/});
  await original.focus();await page.keyboard.press('Space');
  await expect(original).toBeChecked();
}
async function generate(page:Page) {
  await page.getByRole('button',{name:'生成票根预览'}).focus();
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.url()===origin+'/api/v1/exports'&&r.request().method()==='POST'),
    page.keyboard.press('Enter'),
  ]);
  return response;
}

async function downloadEdition(page:Page,work:string,record?: (n:number)=>string) {
  await expect(page.getByRole('img',{name:/^票根预览/})).toHaveCount(4);
  const sourceUrl=origin+'/zh/works/'+work;
  await expect(page.getByRole('link',{name:'票根来源页'})).toHaveAttribute('href','/zh/works/'+work);
  const marks:Buffer[]=[];
  for(let n=1;n<=4;n++) {
    const image=page.getByRole('img',{name:'票根预览 '+n+'/4'});
    await expect(image).toBeVisible();
    await expect.poll(()=>image.evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(1200);
    const src=await image.getAttribute('src');
    expect(src).toMatch(/^\/api\/v1\/exports\/[a-f0-9-]+\/pages\/[1-4]$/);
    const button=page.getByRole('button',{name:'下载第 '+n+' 张',exact:true});
    await button.focus();
    const [file,response]=await Promise.all([page.waitForEvent('download'),page.waitForResponse(r=>r.url()===origin+src),page.keyboard.press('Enter')]);
    expect(file.suggestedFilename()).toBe('potato-'+work+'-'+n+'.png');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-store');
    const png=await readFile((await file.path())!);
    if(record) await writeFile(record(n),png);
    const meta=await sharp(png).metadata();
    expect(meta).toMatchObject({format:'png',width:1200,height:1600});
    expect(meta.exif).toBeUndefined();
    const {data,info}=await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    expect(jsQR(new Uint8ClampedArray(data),info.width,info.height)?.data).toBe(sourceUrl);
    marks.push(await sharp(png).extract({left:850,top:164,width:290,height:70}).raw().toBuffer());
    await expect(page.getByRole('status').filter({hasText:'已开始下载第 '+n+' 张。'})).toBeVisible();
  }
  return marks;
}

test('12 个实做步骤四张，追加一步超限，键盘改选完整节选后逐张解码下载',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{
    if(e.type()==='error'&&!(e.location().url===origin+'/api/v1/exports'&&/\b422\b/.test(e.text()))) errors.push(e.text());
  });
  expect([...credit]).toHaveLength(40);
  expect(ingredients).toHaveLength(12);
  await page.setViewportSize({width:320,height:760});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,randomUUID()+'@example.test'));
  const session=await page.request.get('/api/v1/auth/session');
  const owner=(await session.json()).data.id;
  const work=randomUUID(),object=randomUUID();
  await saveRecipe(owner,work,object,1);
  await chooseRecipe(page,work);
  const full=await generate(page);
  expect(full.status()).toBe(201);
  await expect(page.getByRole('status').filter({hasText:'已生成 4 张票根。'})).toBeVisible();
  await fitsViewport(page);
  const fullMarks=await downloadEdition(page,work,n=>test.info().outputPath('recipe-'+n+'.png'));

  await saveRecipe(owner,work,object,2);
  await chooseRecipe(page,work);
  const failure=await generate(page);
  expect(failure.status()).toBe(422);
  expect((await failure.json()).error).toMatchObject({code:'EXPORT_ENVELOPE',fields:{reason:'PAGE_LIMIT',block:16,maxPages:4}});
  await expect(page.getByRole('status').filter({hasText:'超出四张票根的范围'})).toBeVisible();
  await expect(page.getByRole('button',{name:/^下载第/})).toHaveCount(0);

  const excerpt=page.getByRole('checkbox',{name:'标明「节选」'});
  await excerpt.focus();await page.keyboard.press('Space');
  const lastStep=page.getByRole('checkbox',{name:'步骤 13',exact:true});
  await lastStep.focus();await page.keyboard.press('Space');
  await expect(lastStep).not.toBeChecked();
  const selection=await generate(page);
  expect(selection.status()).toBe(201);
  const {data}=await selection.json();
  expect(data.excerpt).toBe(true);
  expect(data.pages).toHaveLength(4);
  expect(data.pages.at(-1).range).toContain('步骤 12');
  await page.setViewportSize({width:390,height:844});
  await fitsViewport(page);
  await page.screenshot({path:test.info().outputPath('recipe-selection-390.png')});
  const excerptMarks=await downloadEdition(page,work);
  for(let i=0;i<4;i++) expect(excerptMarks[i].equals(fullMarks[i])).toBe(false);
  expect(errors).toEqual([]);
});
