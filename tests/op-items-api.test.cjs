// Synthetic data, in-memory SQLite and direct Worker requests; no production changes.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const root=path.resolve(__dirname,'..');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'op-items-tests-'));
let storage,handler;
before(async()=>{await build({entryPoints:[root+'/worker/storage.ts',root+'/worker/index.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'}});storage=require(temp+'/storage.cjs');handler=require(temp+'/index.cjs').default;});
after(()=>fs.rmSync(temp,{recursive:true,force:true}));
const ops=['19000001001','19000001002','19000001003'];
async function fixture(t){
 t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected external request');});
 const db=new MemoryDatabase();t.after(()=>db.close());await storage.ensureSchema(db);
 const source={id:'consumo:op-items-test',name:'Teste OP',revision:'R1',source:'Synthetic test',ops,version:'new',rows:[{id:'1',material:'0001-A',description:'Peça sintética',unit:'PCS',classification:'C',required:2,applicableOps:[ops[0]],consumption:Object.fromEntries(ops.map(op=>[op,0]))}]};
 const saved=await storage.save(db,source);
 const other=await storage.save(db,{...source,id:'consumo:other-op-test',version:'new'});
 await storage.updateManualChecks(db,saved.id,[ops[0]+'|0001-A|PCS'],true,'admin');
 await storage.updateOpStatus(db,saved.id,ops[0],'complete');
 const env={DB:db,PORTAL_PASSWORD:'synthetic-test-password-only',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('test')}};
 const call=(pathname,init={})=>handler.fetch(new Request('https://portal.test'+pathname,init),env);
 const login=await call('/auth/login',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD})});
 assert.equal(login.status,303);
 const headers={Origin:'https://portal.test','Content-Type':'application/json',Cookie:login.headers.get('set-cookie').split(';')[0]};
 const url='/api/op-items?id='+encodeURIComponent(saved.id);
 const inspect=async(material='0001-A')=>{const response=await call(url+'&material='+encodeURIComponent(material),{headers});assert.equal(response.status,200);return (await response.json()).preview;};
 const post=(body,override={})=>call(url,{method:'POST',headers:{...headers,...override},body:JSON.stringify(body)});
 const input=preview=>({id:saved.id,version:preview.version,updatedAt:preview.updatedAt,material:preview.material,description:'Peça sintética',unit:'PCS',classification:'C',quantity:3,ops:[ops[1]]});
 return {db,saved,other:await storage.read(db,other.id),call,headers,url,inspect,post,input};
}

test('adiciona somente nas OPs ausentes e preserva BOMs, marcações, status e saldos',async t=>{
 const f=await fixture(t);const stock=await storage.read(f.db,'7000');
 const preview=await f.inspect('0001a');assert.deepEqual(preview.presentOps,[ops[0]]);assert.deepEqual(preview.missingOps,[ops[1],ops[2]]);
 const body={...f.input(preview),ops:[ops[0],ops[1],ops[1]]};
 const response=await f.post(body);assert.equal(response.status,200);const result=await response.json();
 assert.deepEqual(result.addedOps,[ops[1]]);assert.deepEqual(result.existingOps,[ops[0]]);
 const saved=await storage.read(f.db,f.saved.id);
 assert.equal(saved.rows.length,2);assert.deepEqual(saved.rows[0],f.saved.rows[0]);assert.deepEqual(saved.rows[1].applicableOps,[ops[1]]);assert.equal(saved.rows[1].required,3);assert.equal(saved.rows[1].material,'0001-A');
 assert.deepEqual(await storage.read(f.db,f.other.id),f.other);assert.deepEqual(await storage.read(f.db,'7000'),stock);
 assert.equal((await storage.listManualChecks(f.db,f.saved.id)).count,1);assert.equal((await storage.listOpStatuses(f.db,f.saved.id)).statuses[ops[0]].status,'complete');
 const reloaded=await f.call('/api/data?id='+encodeURIComponent(f.saved.id),{headers:f.headers});assert.equal((await reloaded.json()).rows.length,2);
 const updated=await f.inspect();assert.deepEqual(updated.presentOps,[ops[0],ops[1]]);assert.deepEqual(updated.missingOps,[ops[2]]);
 const duplicate=await f.post({...f.input(updated),ops:[ops[0],ops[1]]});assert.equal(duplicate.status,200);assert.deepEqual((await duplicate.json()).addedOps,[]);
 assert.equal((await storage.read(f.db,f.saved.id)).version,saved.version);
 assert.equal((await f.post(body)).status,409,'Uma confirmação antiga não grava outra vez');
 assert.deepEqual((await f.inspect('11242550-00')).missingOps,ops,'Um componente ausente não é criado por uma quantidade fixa global');
});

test('valida permissão, origem, versão, material, destino e quantidades antes de gravar',async t=>{
 const f=await fixture(t),preview=await f.inspect(),body=f.input(preview);
 assert.equal((await f.call(f.url,{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/json'},body:JSON.stringify(body)})).status,403);
 assert.equal((await f.post(body,{Origin:'https://other.test'})).status,403);
 assert.equal((await f.post(body,{'Content-Type':'text/plain'})).status,415);
 assert.equal((await f.post({...body,version:'stale'})).status,409);
 assert.equal((await f.post({...body,ops:['19000009999']})).status,400);
 assert.equal((await f.post({...body,ops:[]})).status,400);
 assert.equal((await f.post({...body,material:'<bad>'})).status,400);
 assert.equal((await f.post({...body,unit:'KG'})).status,400);
 for(const quantity of [0,-1,null,'3',Infinity])assert.equal((await f.post({...body,quantity})).status,400);
 assert.equal((await f.post({...body,description:''})).status,400);
 const oversize=await f.post({...body,description:'x'.repeat(70_000)});assert.equal(oversize.status,413);
 assert.equal((await storage.read(f.db,f.saved.id)).rows.length,1);
});

test('edição simultânea da BOM exige nova verificação sem perder alterações',async t=>{
 const f=await fixture(t),preview=await f.inspect('NEW-001');
 const changed=await storage.updateDatasetMeta(f.db,f.saved.id,f.saved.version,{name:'Nome atualizado',revision:'R2'});
 // Força um instante distinto no teste sem depender da velocidade do relógio.
 await f.db.prepare('UPDATE datasets SET updated_at=? WHERE id=?').bind('2026-10-26T23:59:59.000Z',f.saved.id).run();
 const response=await f.post(f.input(preview));assert.equal(response.status,409);
 const latest=await storage.read(f.db,f.saved.id);assert.equal(latest.name,changed.name);assert.equal(latest.rows.length,1);
 const p1=await f.inspect('NEW-001'),p2=await f.inspect('NEW-002');
 const results=await Promise.all([f.post(f.input(p1)),f.post(f.input(p2))]);
 assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal((await storage.read(f.db,f.saved.id)).rows.length,2,'Uma inclusão vence; a outra precisa confirmar a nova versão');
});

test('mudança de metadados durante a gravação preserva a revisão e descarta somente a inclusão não confirmada',async t=>{
 const f=await fixture(t),preview=await f.inspect('NEW-003');
 const originalBatch=f.db.batch.bind(f.db);let changed=false;
 t.mock.method(f.db,'batch',async statements=>{
  const result=await originalBatch(statements);
  const generations=await f.db.prepare('SELECT COUNT(DISTINCT generation) AS n FROM entries WHERE dataset=?').bind(f.saved.id).first();
  if(!changed&&generations.n>1){
   changed=true;
   await f.db.prepare("UPDATE datasets SET metadata=json_set(metadata,'$.name',?),updated_at=? WHERE id=?").bind('Nome salvo por outra edição','2026-10-26T23:59:59.000Z',f.saved.id).run();
  }
  return result;
 });
 const response=await f.post(f.input(preview));assert.equal(response.status,409);assert.equal(changed,true);
 const latest=await storage.read(f.db,f.saved.id);
 assert.equal(latest.name,'Nome salvo por outra edição');assert.equal(latest.version,f.saved.version);assert.equal(latest.rows.length,1);
 assert.equal((await f.db.prepare('SELECT COUNT(DISTINCT generation) AS n FROM entries WHERE dataset=?').bind(f.saved.id).first()).n,1);
});
