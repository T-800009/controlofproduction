// Isolated regression: in-memory SQLite, local handler calls, synthetic records.
// No PDF fixtures are read; external network requests are rejected.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {DatabaseSync}=require('node:sqlite');
const root=path.resolve(__dirname,'..');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));

class MemoryDatabase{
 constructor(){this.sqlite=new DatabaseSync(':memory:');this.queue=Promise.resolve();}
 prepare(sql){
  const db=this;
  const statement=(values=[])=>({
   bind(...bound){return statement(bound);},
   async all(){return {results:db.sqlite.prepare(sql).all(...values),success:true,meta:{changes:0}};},
   async first(column){const row=db.sqlite.prepare(sql).get(...values);return row?(column?row[column]:row):null;},
   async run(){if(/^\s*SELECT\b/i.test(sql))return this.all();const result=db.sqlite.prepare(sql).run(...values);return {results:[],success:true,meta:{changes:Number(result.changes)}};},
  });
  return statement();
 }
 batch(statements){
  const result=this.queue.then(async()=>{
   this.sqlite.exec('BEGIN IMMEDIATE');
   try{const results=[];for(const statement of statements)results.push(await statement.run());this.sqlite.exec('COMMIT');return results;}
   catch(error){this.sqlite.exec('ROLLBACK');throw error;}
  });
  this.queue=result.catch(()=>{});return result;
 }
 close(){this.sqlite.close();}
}

test('BOM inicial: exclusão local, persistência, concorrência, autorização e isolamento',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External network is disabled in this test');});
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'bom-removal-local-'));
 const db=new MemoryDatabase(),fresh=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/storage.ts',root+'/worker/index.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'}});
  const storage=require(temp+'/storage.cjs'),handler=require(temp+'/index.cjs').default;
  await storage.ensureSchema(db);await storage.ensureSchema(fresh);
  const id='consumo:bc22x-1268',op='19000009998';
  const synthetic={id,name:'BOM de teste',revision:'Local',source:'Synthetic test',version:'seed',ops:[op],rows:[{id:'1',material:'TEST-001',description:'Synthetic material',unit:'PCS',required:1,consumption:{[op]:0}}]};
  const saved=await storage.save(db,synthetic);
  const other=await storage.save(db,{...synthetic,id:'consumo:other-test',version:'new'});
  await storage.updateOpStatus(db,other.id,op,'waiting');
  await storage.updateOpStatus(db,id,op,'complete');
  await storage.updateManualChecks(db,id,[op+'|TEST-001|PCS'],true,'admin');
  const stockBefore=await storage.read(db,'7000');
  const env={DB:db,PORTAL_PASSWORD:'synthetic-local-test-password',REQUIRE_PASSWORD:'true',ASSETS:{fetch:async()=>new Response('local test')}};
  // These Request URLs identify the local handler's origin; no HTTP is sent.
  const call=(url,options={},environment=env)=>handler.fetch(new Request('https://portal.test'+url,options),environment);
  const login=await call('/auth/login',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD}).toString()});
  assert.equal(login.status,303);
  const headers={Cookie:login.headers.get('Set-Cookie').split(';')[0],Origin:'https://portal.test'};
  const del=(version,h=headers,environment=env)=>call('/api/data?'+new URLSearchParams({id,version}),{method:'DELETE',headers:h},environment);
  assert.equal((await del(saved.version,{}, {...env,REQUIRE_PASSWORD:'false'})).status,403,'consulta não exclui');
  assert.equal((await del(saved.version,{...headers,Origin:'https://attacker.test'})).status,403,'origem diferente não exclui');
  assert.equal((await del('seed')).status,409,'uma aba antiga não exclui a versão importada');
  assert.equal((await storage.read(db,id)).version,saved.version);
  assert.equal((await del(saved.version)).status,200);
  assert.equal(await storage.read(db,id),null);
  assert.ok(!(await storage.list(db)).some(row=>row.id===id));
  assert.equal((await call('/api/data?id='+encodeURIComponent(id),{headers})).status,404);
  assert.equal((await del(saved.version)).status,404);
  await assert.rejects(()=>storage.save(db,saved),/Outra atualização/,'gravação antiga não restaura a BOM');
  assert.equal((await storage.read(db,other.id)).version,other.version);
  assert.equal((await storage.listOpStatuses(db,other.id)).statuses[op].status,'waiting');
  assert.deepEqual(await storage.read(db,'7000'),stockBefore);
  for(const table of ['entries','manual_checks','manual_check_pages','manual_check_state','op_statuses','op_status_state'])
   assert.equal((await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE dataset=?`).bind(id).first()).n,0,table);
  const lookup=await (await call('/api/dossies?lookup=TEST-001',{headers})).json();
  assert.equal(lookup.checked,1,'BOM apagada não conta na consulta de materiais');
  assert.ok((lookup.materials['TEST-001']||[]).every(row=>row.id!==id));
  // The package-only BOM has no stored dataset row yet.
  assert.equal((await storage.read(fresh,id)).version,'seed');
  const attempts=await Promise.allSettled([storage.removeDataset(fresh,id,'seed'),storage.removeDataset(fresh,id,'seed')]);
  assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(await storage.read(fresh,id),null);assert.deepEqual(await storage.list(fresh),[]);
  assert.equal((await storage.read(fresh,'7000')).rows.length,stockBefore.rows.length);
 }finally{db.close();fresh.close();fs.rmSync(temp,{recursive:true,force:true});}
});
