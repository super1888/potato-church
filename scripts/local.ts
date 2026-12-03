// The local rehearsal uses an isolated PostgreSQL cluster with the same business migration as Supabase.
import EmbeddedPostgres from 'embedded-postgres';
import {createHash, randomBytes} from 'node:crypto';
import {spawn, type ChildProcess} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import pg from 'pg';
import {seed} from './seed';

async function freePort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>((ok,fail)=>socket.once('error',fail).listen(0,'127.0.0.1',ok));
  const address = socket.address();
  if (typeof address !== 'object' || !address) throw new Error('No local TCP port');
  await new Promise<void>((ok,fail)=>socket.close(e=>e?fail(e):ok()));
  return address.port;
}
function secret(file:string) {
  if(!existsSync(file)) writeFileSync(file,randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'});
  return readFileSync(file,'utf8');
}
async function migrate(url:string) {
  const client=new pg.Client({connectionString:url});
  await client.connect();
  try {
    await client.query('begin');
    await client.query(readFileSync('supabase/local-auth.sql','utf8'));
    await client.query('create table if not exists public.local_migrations(name text primary key, digest text not null)');
    for(const name of readdirSync('supabase/migrations').filter(n=>n.endsWith('.sql')).sort()) {
      const sql=readFileSync(join('supabase/migrations',name),'utf8');
      const hash=createHash('sha256').update(sql).digest('hex');
      const existing=await client.query('select digest from public.local_migrations where name=$1',[name]);
      if(existing.rowCount) {
        if(existing.rows[0].digest!==hash) throw new Error('Applied migration changed: '+name+'. Use a new migration or a fresh local directory.');
        continue;
      }
      await client.query(sql);
      await client.query('insert into public.local_migrations values ($1,$2)',[name,hash]);
    }
    await client.query('commit');
  } catch(e) { await client.query('rollback'); throw e; }
  finally {await client.end();}
}
function startNode(args:string[],env:NodeJS.ProcessEnv) {
  return spawn(process.execPath,args,{stdio:'inherit',env});
}
function result(child:ChildProcess) {
  return new Promise<number>((ok,fail)=>child.once('error',fail).once('exit',(code,signal)=>ok(code??(signal==='SIGTERM'?0:1))));
}
async function main() {
  const command=process.argv[2]||'dev';
  const testing=['test','browser'].includes(command);
  const dir=testing?mkdtempSync(join(tmpdir(),'potato-s1-')):resolve(process.env.POTATO_LOCAL_DIR||'.local/museum');
  const control=join(dir,'db-state');
  if(command==='pause'||command==='resume'){
    if(!existsSync(join(dir,'runner.pid'))) throw new Error('Start npm run dev or npm run preview first.');
    process.kill(Number(readFileSync(join(dir,'runner.pid'),'utf8')),0);
    writeFileSync(control,command);
    console.log(command==='pause'?'Requested local database pause':'Requested local database restart');
    return;
  }
  if(!['dev','preview','browser','test'].includes(command)) throw new Error('Unknown command');
  mkdirSync(dir,{recursive:true,mode:0o700});
  const lock=join(dir,'runner.pid');
  if(existsSync(lock)){
    const pid=Number(readFileSync(lock,'utf8'));
    try { process.kill(pid,0); throw new Error('This local archive already has an active runner.'); }
    catch(e) { if((e as NodeJS.ErrnoException).code!=='ESRCH') throw e; }
    rmSync(lock);
  }
  writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  const port=await freePort();
  const appPort=testing?await freePort():Number(process.env.PORT||3000);
  writeFileSync(join(dir,'db.port'),String(port),{mode:0o600});
  const password=secret(join(dir,'db.secret'));
  const url='postgresql://museum:'+password+'@127.0.0.1:'+port+'/postgres';
  const origin='http://127.0.0.1:'+appPort;
  const cluster=new EmbeddedPostgres({databaseDir:join(dir,'postgres'),port,user:'museum',password,
    autoRehydrateSymlinks:true,authMethod:'scram-sha-256',persistent:true,initdbFlags:['--encoding=UTF8','--locale=C'],
    postgresFlags:['-h','127.0.0.1','-k',''],onLog:()=>{},onError:()=>{}});
  const env={...process.env,POTATO_MODE:'local',POTATO_SECRET:secret(join(dir,'app.secret')),DATABASE_URL:url,
    APP_ORIGIN:origin,PORT:String(appPort),POTATO_TEST_DB_CONTROL:control,POTATO_MEDIA_DIR:join(dir,'media'),NEXT_TELEMETRY_DISABLED:'1'};
  let running=false;
  let child:ChildProcess|undefined;
  let server:ChildProcess|undefined;
  let stopped=false;
  let stateChange:Promise<void>|null=null;
  let timer:NodeJS.Timeout|undefined;
  const stop=()=>{stopped=true;child?.kill('SIGTERM');server?.kill('SIGTERM');};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
  try {
    if(!existsSync(join(dir,'postgres','PG_VERSION'))) await cluster.initialise();
    await cluster.start();running=true;
    await migrate(url);
    await seed(url,true);
    writeFileSync(control,'resume');
    timer=setInterval(()=>{
      if(stopped||stateChange) return;
      const wanted=readFileSync(control,'utf8').trim();
      if((wanted==='pause'&&running)||(wanted==='resume'&&!running)){
        stateChange=(async()=>{
          if(wanted==='pause') {await cluster.stop(); running=false;}
          else {await cluster.start(); running=true;}
        })().catch(e=>{console.error('Local database control:',e.message);stop();}).finally(()=>{stateChange=null;});
      }
    },200);
    const next='node_modules/next/dist/bin/next';
    if(command==='test') {
      const files=readdirSync('tests').filter(n=>n.endsWith('.test.ts')).map(n=>join('tests',n));
      if(!files.length) throw new Error('No database or auth tests found.');
      // File suites share the archive and its ordered public feed. Concurrency cases issue their own parallel requests.
      child=startNode(['--import','tsx','--test','--test-concurrency=1',...files],env);
    } else if(command==='browser') {
      server=startNode([next,'start','-H','127.0.0.1','-p',String(appPort)],env);
      let ready=false;
      for(let i=0;i<120;i++) {
        if(server.exitCode!==null) throw new Error('Preview exited before the health check.');
        try {if((await fetch(origin+'/api/v1/health')).ok){ready=true;break;}} catch {}
        await wait(250);
      }
      if(!ready) throw new Error('Preview health did not become ready.');
      child=startNode(['node_modules/@playwright/test/cli.js','test'],env);
    } else {
      console.log('Local museum:',origin+'/zh','· persistent archive:',dir);
      child=startNode([next,command==='preview'?'start':'dev','-H','127.0.0.1','-p',String(appPort)],env);
    }
    process.exitCode=await result(child);
  } finally {
    if(timer) clearInterval(timer);
    stopped=true;
    if(server&&server.exitCode===null){const closed=result(server);server.kill('SIGTERM');await closed;}
    if(stateChange) await stateChange;
    if(running) await cluster.stop();
    rmSync(lock,{force:true});
    if(testing) rmSync(dir,{recursive:true,force:true});
    process.off('SIGINT',stop);process.off('SIGTERM',stop);
  }
}
main().catch(e=>{console.error(e instanceof Error?e.message:'Local runtime failed to start; check the PostgreSQL binaries and port.');process.exitCode=1;});
