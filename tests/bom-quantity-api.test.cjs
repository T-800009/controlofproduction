// Synthetic data and normal administrator sign-in; no production changes.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const root=path.resolve(__dirname,'..');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'bom-quantity-tests-'));
let storage,handler,shortages;
before(async()=>{
 await build({entryPoints:[root+'/worker/storage.ts',root+'/worker/index.ts',root+'/lib/shortages.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'}});
 storage=require(temp+'/worker/storage.cjs');handler=require(temp+'/worker/index.cjs').default;shortages=require(temp+'/lib/shortages.cjs');
});
after(()=>fs.rmSync(temp,{recursive:true,force:true}));
const ops=['19000001001','19000001002','19000001003'];
async function fixture(t){
 t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected external request');});
 const db=new MemoryDatabase();t.after(()=>db.close());await storage.ensureSchema(db);
 const line={id:'1',material:'0001-A',description:'Peça sintética',unit:'PCS',classification:'C',required:2,consumption:Object.fromEntries(ops.map(op=>[op,1]))};
 const saved=await storage.save(db,{id:'consumo:quantity-test',name:'Teste',revision:'R1',source:'Synthetic test',ops,version:'new',rows:[line,{...line,id:'2',required:3},{...line,id:'3',material:'OTHER-1',required:4}]});
 const other=await storage.save(db,{...saved,id:'consumo:quantity-other',version:'new'});
 await storage.updateManualChecks(db,saved.id,[ops[0]+'|0001-A|PCS'],true,'admin');
 await storage.updateOpStatus(db,saved.id,ops[0],'complete');
 const env={DB:db,PORTAL_PASSWORD:'synthetic-test-password-only',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('test')}};
 const call=(pathname,init={})=>handler.fetch(new Request('https://portal.test'+pathname,init),env);
 const login=await call('/auth/login',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD})});assert.equal(login.status,303);
 const headers={Origin:'https://portal.test','Content-Type':'application/json',Cookie:login.headers.get('set-cookie').split(';')[0]};
 const url='/api/bom-quantity?id='+encodeURIComponent(saved.id);
 const inspect=async(material='0001-A',op=ops[0],unit='PCS')=>{const response=await call(url+'&'+new URLSearchParams({material,op,unit}),{headers});assert.equal(response.status,200);return (await response.json()).preview;};
 const input=preview=>({id:saved.id,version:preview.version,updatedAt:preview.updatedAt,material:preview.material,unit:preview.unit,op:preview.op,quantity:7,scope:'op',reason:'Quantidade corrigida pela Lídia'});
 const post=(body,override={})=>call(url,{method:'POST',headers:{...headers,...override},body:JSON.stringify(body)});
 const quantities=data=>shortages.shortageReport(data,null,null).allRows.filter(r=>r.material==='0001-A').map(r=>r.required);
 return {db,saved:await storage.read(db,saved.id),other:await storage.read(db,other.id),call,headers,url,inspect,input,post,quantities};
}

test('corrige somente a OP escolhida, conserva a BOM original e guarda antes/depois e motivo',async t=>{
 const f=await fixture(t),preview=await f.inspect('0001a');assert.equal(preview.quantity,5);assert.equal(preview.original,5);
 const stock=await storage.read(f.db,'7000');
 const response=await f.post(f.input(preview));assert.equal(response.status,200);assert.deepEqual((await response.json()).changedOps,[ops[0]]);
 const saved=await storage.read(f.db,f.saved.id);assert.deepEqual(f.quantities(saved),[7,5,5]);
 assert.deepEqual(saved.rows.map(r=>r.required),[2,3,4]);assert.deepEqual(saved.rows.map(r=>r.consumption),f.saved.rows.map(r=>r.consumption));
 assert.deepEqual(saved.rows[2],f.saved.rows[2]);assert.deepEqual(await storage.read(f.db,f.other.id),f.other);assert.deepEqual(await storage.read(f.db,'7000'),stock);
 assert.equal((await storage.listManualChecks(f.db,f.saved.id)).count,1);assert.equal((await storage.listOpStatuses(f.db,f.saved.id)).statuses[ops[0]].status,'complete');
 const reloaded=await f.inspect();assert.equal(reloaded.quantity,7);assert.equal(reloaded.original,5);assert.equal(reloaded.history.length,1);
 assert.deepEqual(reloaded.history[0].previous,[{op:ops[0],quantity:5}]);assert.equal(reloaded.history[0].reason,'Quantidade corrigida pela Lídia');
 const noop=await f.post({...f.input(reloaded),quantity:7});assert.equal(noop.status,200);assert.deepEqual((await noop.json()).changedOps,[]);assert.equal((await f.inspect()).history.length,1);
});

test('correção para toda a BOM respeita vínculos de inclusões manuais e permite zero',async t=>{
 const f=await fixture(t),preview=await f.inspect();
 assert.equal((await f.post({...f.input(preview),scope:'bom',quantity:0})).status,200);
 assert.deepEqual(f.quantities(await storage.read(f.db,f.saved.id)),[0,0,0]);
 const current=await storage.read(f.db,f.saved.id);
 await storage.save(f.db,{...current,rows:[...current.rows,{...current.rows[2],id:'manual',material:'MANUAL',required:2,applicableOps:[ops[1]]}]});
 const scoped=await f.inspect('MANUAL',ops[1]);assert.deepEqual(scoped.ops,[ops[1]]);
 const result=await f.post({...f.input(scoped),scope:'bom'});assert.equal(result.status,200);assert.deepEqual((await result.json()).changedOps,[ops[1]]);
 const latest=await storage.read(f.db,f.saved.id);assert.equal(shortages.shortageReport(latest,null,null).allRows.filter(r=>r.material==='MANUAL').length,1);
 const absent=await f.call(f.url+'&'+new URLSearchParams({material:'11242550-00',op:ops[0],unit:'KG'}),{headers:f.headers});assert.equal(absent.status,400);
 await storage.save(f.db,{...latest,rows:[...latest.rows,{id:'tirreno',material:'11242550-00',description:'TIRRENO ADITECH ORGANIC OTC+.',unit:'KG',classification:'C',required:15,consumption:Object.fromEntries(ops.map(op=>[op,null]))}]});
 const fixed=await f.inspect('11242550-00',ops[0],'KG');assert.equal(fixed.quantity,15);
 assert.equal((await f.post({...f.input(fixed),quantity:12})).status,200);
 const afterFixed=await storage.read(f.db,f.saved.id),fixedRows=shortages.shortageReport(afterFixed,null,null).allRows.filter(r=>r.material==='11242550-00');
 assert.deepEqual(fixedRows.map(r=>r.required),[12,15,15]);assert.equal(afterFixed.rows.filter(r=>r.material==='11242550-00').length,1);
});

test('corrige só a descrição de uma OP, mantém o texto original e registra antes/depois',async t=>{
 const f=await fixture(t),preview=await f.inspect(),body=f.input(preview);delete body.quantity;
 const response=await f.post({...body,description:'  Adesivo de refrigeração das baterias  '});assert.equal(response.status,200);
 assert.deepEqual((await response.json()).changedOps,[ops[0]]);
 const saved=await storage.read(f.db,f.saved.id),rows=shortages.shortageReport(saved,null,null).allRows.filter(r=>r.material==='0001-A');
 assert.deepEqual(rows.map(r=>r.description),['Adesivo de refrigeração das baterias','Peça sintética','Peça sintética']);
 assert.deepEqual(f.quantities(saved),[5,5,5]);assert.deepEqual(saved.rows.map(r=>r.required),[2,3,4]);
 assert.deepEqual(saved.rows.map(r=>r.description),f.saved.rows.map(r=>r.description));
 assert.deepEqual(saved.rows.map(r=>r.consumption),f.saved.rows.map(r=>r.consumption));
 assert.deepEqual(await storage.read(f.db,f.other.id),f.other);assert.equal((await storage.listManualChecks(f.db,f.saved.id)).count,1);
 const current=await f.inspect();assert.equal(current.description,'Adesivo de refrigeração das baterias');assert.equal(current.originalDescription,'Peça sintética');
 assert.equal(current.history[0].quantity,undefined);assert.equal(current.history[0].description,current.description);
 assert.deepEqual(current.history[0].previous,[{op:ops[0],quantity:5,description:'Peça sintética'}]);
 const noop=await f.post({...body,version:current.version,updatedAt:current.updatedAt,description:current.description});
 assert.equal(noop.status,200);assert.deepEqual((await noop.json()).changedOps,[]);assert.equal((await f.inspect()).history.length,1);
});

test('descrição em toda a BOM preserva quantidades diferentes e uma correção posterior mantém os dois campos',async t=>{
 const f=await fixture(t);assert.equal((await f.post(f.input(await f.inspect()))).status,200);
 const input=f.input(await f.inspect());delete input.quantity;
 assert.equal((await f.post({...input,description:'Descrição revisada',scope:'bom'})).status,200);
 let saved=await storage.read(f.db,f.saved.id);assert.deepEqual(f.quantities(saved),[7,5,5]);
 assert.deepEqual(shortages.shortageReport(saved,null,null).allRows.filter(r=>r.material==='0001-A').map(r=>r.description),Array(3).fill('Descrição revisada'));
 assert.equal((await f.post({...f.input(await f.inspect()),quantity:9,description:'Descrição final',scope:'bom'})).status,200);
 saved=await storage.read(f.db,f.saved.id);assert.deepEqual(f.quantities(saved),[9,9,9]);
 assert.deepEqual(shortages.shortageReport(saved,null,null).allRows.filter(r=>r.material==='0001-A').map(r=>r.description),Array(3).fill('Descrição final'));
 assert.equal((await f.post({...f.input(await f.inspect()),quantity:10})).status,200);assert.equal((await f.inspect()).description,'Descrição final');
 const registered=await storage.read(f.db,f.saved.id);
 await storage.save(f.db,{...registered,rows:[...registered.rows,{...registered.rows[2],id:'tirreno',material:'11242550-00',description:'TIRRENO ADITECH ORGANIC OTC+.',unit:'KG',required:15}]});
 const fixed=await f.inspect('11242550-00',ops[1],'KG'),fixedInput=f.input(fixed);delete fixedInput.quantity;
 assert.equal((await f.post({...fixedInput,description:'Fluido de arrefecimento'})).status,200);
 assert.equal((await f.inspect('11242550-00',ops[1],'KG')).quantity,15);
 assert.equal((await f.inspect('11242550-00',ops[0],'KG')).description,'TIRRENO ADITECH ORGANIC OTC+.');
});

test('descrição pode ser corrigida quando a quantidade original não está preenchida',async t=>{
 const f=await fixture(t),current=await storage.read(f.db,f.saved.id);
 await storage.save(f.db,{...current,rows:current.rows.map(row=>row.material==='0001-A'?{...row,required:null}:row)});
 const preview=await f.inspect();assert.equal(preview.quantity,null);
 const body=f.input(preview);delete body.quantity;
 assert.equal((await f.post({...body,description:'Descrição conferida'})).status,200);
 const reloaded=await f.inspect();assert.equal(reloaded.quantity,null);assert.equal(reloaded.description,'Descrição conferida');
});

test('valida administrador, origem, material/unidade/OP, escopo e quantidade antes de escrever',async t=>{
 const f=await fixture(t),body=f.input(await f.inspect());
 assert.equal((await f.call(f.url,{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/json'},body:JSON.stringify(body)})).status,403);
 assert.equal((await f.post(body,{Origin:'https://other.test'})).status,403);assert.equal((await f.post(body,{'Content-Type':'text/plain'})).status,415);
 for(const changes of [{op:'19000009999'},{material:'OTHER-BOM'},{unit:'KG'},{scope:'all'},{reason:'x'.repeat(501)},{description:''},{description:'   '},{description:null},{description:123},{description:'x'.repeat(241)}])assert.equal((await f.post({...body,...changes})).status,400);
 const noFields={...body};delete noFields.quantity;assert.equal((await f.post(noFields)).status,400);
 for(const quantity of [-1,null,'3',Infinity,1_000_000_001])assert.equal((await f.post({...body,quantity})).status,400);
 assert.equal((await f.post({...body,reason:'x'.repeat(9000)})).status,413);
 assert.deepEqual(await storage.read(f.db,f.saved.id),f.saved);
});

test('versão ou metadados alterados exigem conferir novamente e duas gravações não se sobrepõem',async t=>{
 const f=await fixture(t),body=f.input(await f.inspect());
 assert.equal((await f.post({...body,version:'stale'})).status,409);
 await f.db.prepare('UPDATE datasets SET updated_at=? WHERE id=?').bind('2026-10-26T23:59:59.000Z',f.saved.id).run();
 const stale=await f.post(body);assert.equal(stale.status,409);assert.equal((await stale.json()).code,'BOM_QUANTITY_STALE');
 const fresh=f.input(await f.inspect());
 const results=await Promise.all([f.post(fresh),f.post({...fresh,quantity:8})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
 assert.equal((await f.inspect()).history.length,1);
});

test('mudança simultânea durante a gravação preserva os dados confirmados e descarta a correção',async t=>{
 const f=await fixture(t),body=f.input(await f.inspect()),originalBatch=f.db.batch.bind(f.db);let changed=false;
 t.mock.method(f.db,'batch',async statements=>{
  const result=await originalBatch(statements);
  const generations=await f.db.prepare('SELECT COUNT(DISTINCT generation) AS n FROM entries WHERE dataset=?').bind(f.saved.id).first();
  if(!changed&&generations.n>1){changed=true;await f.db.prepare("UPDATE datasets SET metadata=json_set(metadata,'$.name',?),updated_at=? WHERE id=?").bind('Nome salvo por outra edição','2026-10-26T23:59:59.000Z',f.saved.id).run();}
  return result;
 });
 assert.equal((await f.post(body)).status,409);assert.equal(changed,true);
 const latest=await storage.read(f.db,f.saved.id);assert.equal(latest.name,'Nome salvo por outra edição');assert.deepEqual(f.quantities(latest),[5,5,5]);
 assert.equal((await f.db.prepare('SELECT COUNT(DISTINCT generation) AS n FROM entries WHERE dataset=?').bind(f.saved.id).first()).n,1);
});

