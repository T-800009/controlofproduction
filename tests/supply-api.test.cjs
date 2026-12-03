// Only synthetic records and direct local handler calls; all external fetches fail.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
test('conferência compartilhada: autorização, validação, gravação em blocos e conflito preservam a versão e as outras bases',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External network is disabled in this test');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'supply-local-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/worker/storage.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'}});
  const handler=require(temp+'/index.cjs').default,storage=require(temp+'/storage.cjs');
  await storage.ensureSchema(db);
  const baseline=await storage.save(db,{id:'consumo:synthetic',name:'Synthetic BOM',revision:'R1',ops:['19000009999'],source:'Synthetic',version:'new',rows:[{id:'1',material:'TEST-001',unit:'PCS',required:1,consumption:{'19000009999':0}}]});
  const baselineRead=await storage.read(db,baseline.id);
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',PORTAL_ANALYST_PASSWORD:'synthetic-analyst-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const call=(route,options={})=>handler.fetch(new Request('https://portal.test'+route,options),env);
  const login=async password=>{const response=await call('/auth/login',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password}).toString()});assert.equal(response.status,303);return {Cookie:response.headers.get('Set-Cookie').split(';')[0],Origin:'https://portal.test','Content-Type':'application/json'};};
  const admin=await login(env.PORTAL_PASSWORD),analyst=await login(env.PORTAL_ANALYST_PASSWORD);
  const initial=await (await call('/api/supply-audit')).json();assert.equal(initial.audit,null);assert.equal(initial.canEdit,false);
  const requests=Array.from({length:1200},(_,i)=>({material:'TEST-001',unit:'PCS',origin:'2000',quantity:1,reference:'SOL-'+i,description:'Synthetic '.repeat(10),date:'2026-10-01'}));
  const movement=(depot,quantity,item)=>({material:'TEST-001',description:'Synthetic',document:'4900000001',year:'2026',item,postingDate:'2026-10-05',depot,counterDepot:'',plant:'BR02',type:'311',quantity,unit:'PCS'});
  const data={from:'2026-10-01',to:'2026-10-10',requestSource:'synthetic-requests.xlsx',movementSource:'synthetic-mb51.xlsx',requests,movements:[movement('2000',-1500,'1'),movement('7000',1500,'2')],confirmed:true};
  const post=(version,headers=admin,payload=data)=>call('/api/supply-audit',{method:'POST',headers,body:JSON.stringify({version,data:payload})});
  assert.equal((await post('new',{'Content-Type':'application/json',Origin:'https://portal.test'})).status,403);
  assert.equal((await post('new',analyst)).status,403);
  assert.equal((await post('new',{...admin,Origin:'https://other.test'})).status,403);
  assert.equal((await post('new',admin,{...data,confirmed:false})).status,400);
  assert.equal((await post('new',admin,{...data,from:'2026-11-01'})).status,400);
  const response=await post('new');assert.equal(response.status,200);const first=(await response.json()).audit;
  assert.equal(first.requests.length,1200);assert.ok(first.version);
  const chunks=await db.prepare("SELECT COUNT(*) AS n FROM entries WHERE dataset='audit:supply-7000'").first();assert.ok(chunks.n>1,'payload armazenado em blocos');
  const viewer=(await (await call('/api/supply-audit')).json()).audit;assert.equal(viewer.version,first.version);assert.equal(viewer.movements.length,2);
  const races=await Promise.all([post(first.version,admin,{...data,requestSource:'A.xlsx'}),post(first.version,admin,{...data,requestSource:'B.xlsx'})]);
  assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);
  assert.equal((await post(first.version)).status,409);
  const current=(await (await call('/api/supply-audit')).json()).audit;assert.notEqual(current.version,first.version);
  assert.equal((await db.prepare("SELECT COUNT(DISTINCT generation) AS n FROM entries WHERE dataset='audit:supply-7000'").first()).n,1,'gravação perdedora não remove a versão atual nem deixa blocos órfãos');
  assert.deepEqual(await storage.read(db,baseline.id),baselineRead,'BOM permanece intacta');
  assert.ok(!(await storage.list(db)).some(row=>row.id.startsWith('audit:')),'conferência não aparece como BOM');
 }finally{db.close();fs.rmSync(temp,{recursive:true,force:true});}
});
