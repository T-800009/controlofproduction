// Only synthetic records and direct local handler calls; all external fetches fail.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
test('retorno Warehouse: permissão, evidências, histórico, conflito e isolamento do estoque',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External network disabled');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'returns-local-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/worker/storage.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'}});
  const handler=require(temp+'/index.cjs').default,storage=require(temp+'/storage.cjs');await storage.ensureSchema(db);
  const baseline=await storage.save(db,{id:'consumo:synthetic',name:'Synthetic BOM',revision:'R1',ops:['19000009999'],source:'Synthetic',version:'new',rows:[{id:'1',material:'TEST-001',unit:'PCS',required:1,consumption:{'19000009999':0}}]});const before=await storage.read(db,baseline.id);
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',PORTAL_ANALYST_PASSWORD:'synthetic-analyst-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const call=(route,options={})=>handler.fetch(new Request('https://portal.test'+route,options),env);
  const login=async password=>{const r=await call('/auth/login',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password}).toString()});return {Cookie:r.headers.get('Set-Cookie').split(';')[0],Origin:'https://portal.test','Content-Type':'application/json'};};
  const admin=await login(env.PORTAL_PASSWORD),analyst=await login(env.PORTAL_ANALYST_PASSWORD);
  const data={material:'TEST-001',unit:'PCS',target:10,physical:10,systemic:10,responsible:'Synthetic Warehouse',receivedBy:'Synthetic Receiver',document:'4900000001',physicalDate:'2026-10-28',systemicDate:'2026-10-28',physicalConfirmed:true,systemicConfirmed:true,project:'BC12',op:'19000009999',note:'Synthetic'};
  const post=(version,headers=admin,payload=data)=>call('/api/warehouse-returns',{method:'POST',headers,body:JSON.stringify({version,data:payload})});
  const initial=await (await call('/api/warehouse-returns')).json();assert.deepEqual(initial.records,[]);assert.equal(initial.canEdit,false);
  assert.equal((await post('new',{'Content-Type':'application/json',Origin:'https://portal.test'})).status,403);
  assert.equal((await post('new',analyst)).status,403);assert.equal((await post('new',{...admin,Origin:'https://other.test'})).status,403);
  assert.equal((await post('new',admin,{...data,document:''})).status,400);
  const response=await post('new');assert.equal(response.status,200);const first=(await response.json()).record;assert.ok(first.version);
  const viewer=await (await call('/api/warehouse-returns')).json();assert.equal(viewer.records[0].document,data.document);
  const races=await Promise.all([post(first.version,admin,{...data,note:'A'}),post(first.version,admin,{...data,note:'B'})]);assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);
  const current=(await (await call('/api/warehouse-returns')).json()).records[0];assert.equal(current.history.length,1);assert.equal(current.history[0].data.note,'Synthetic');
  assert.equal((await post(current.version,admin,{...data,target:11})).status,400);
  assert.deepEqual(await storage.read(db,baseline.id),before);assert.ok(!(await storage.list(db)).some(r=>r.id.startsWith('audit:')));
 }finally{db.close();fs.rmSync(temp,{recursive:true,force:true});}
});
