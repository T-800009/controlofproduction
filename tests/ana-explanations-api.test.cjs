// Actual Worker routes with an in-memory DB and a stubbed AI binding. No live writes.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'ana-explanations-'));let handler;
before(async()=>{await build({entryPoints:[root+'/worker/index.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp});handler=require(temp+'/index.js').default;});
after(()=>fs.rmSync(temp,{recursive:true,force:true}));

async function fixture(t,AI){
 const db=new MemoryDatabase();t.after(()=>db.close());
 const env={DB:db,PORTAL_PASSWORD:'synthetic-explanations-test-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('test')},AI};
 const ip='synthetic-'+crypto.randomUUID();
 const call=(route,init={})=>handler.fetch(new Request('https://portal.test'+route,{...init,headers:{'CF-Connecting-IP':ip,...init.headers}}),env);
 const login=await call('/auth/login',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD})});assert.equal(login.status,303);
 const headers={Origin:'https://portal.test','Content-Type':'application/json',Cookie:login.headers.get('set-cookie').split(';')[0]};
 const add=async(op,material,text)=>{const response=await call('/api/ana-notes',{method:'POST',headers,body:JSON.stringify({id:crypto.randomUUID(),op,material,text})});assert.equal(response.status,200);return (await response.json()).note;};
 const revise=(ids,overrides={})=>call('/api/ana-explanations',{method:'POST',headers:{...headers,...overrides},body:JSON.stringify({ids})});
 return {db,call,headers,add,revise};
}

test('exporta todas as notas das OPs selecionadas, com snapshot estável e sem gravações na leitura',async t=>{
 const f=await fixture(t),op='19000003533';await f.add(op,'001-A','Primeiro esclarecimento.');
 await f.db.batch(Array.from({length:204},(_,i)=>f.db.prepare('INSERT INTO ana_notes(id,op,material,text,author_role,created_at) VALUES(?,?,?,?,?,?)').bind(crypto.randomUUID(),op,'001-A','Nota '+i,'admin','2026-10-26')));
 await f.add('19000009999','001-A','Nota de outra OP.');
 const url='/api/ana-notes?'+new URLSearchParams({ops:JSON.stringify([op])});
 const first=await (await f.call(url)).json();assert.equal(first.notes.length,200);assert.equal(first.revision,205);assert.equal(first.nextAfter,200);
 await f.add(op,'001-A','Nota posterior ao snapshot.');
 const second=await (await f.call(url+'&after='+first.nextAfter+'&snapshot='+first.revision)).json();
 assert.equal(second.notes.length,5);assert.equal(second.nextAfter,null);assert.ok(second.notes.every(note=>note.op===op&&note.seq<=205));
 assert.equal((await (await f.call(url)).json()).notes.length,200);
 for(const params of [{ops:'[]'},{ops:'not-json'},{ops:JSON.stringify([op,op])},{ops:JSON.stringify([op]),after:'-1'},{ops:JSON.stringify([op]),snapshot:'99999'}])assert.equal((await f.call('/api/ana-notes?'+new URLSearchParams(params))).status,400);
});

test('revisa textos salvos por id, mantém a associação e preserva integralmente o histórico',async t=>{
 const calls=[];
 const f=await fixture(t,{run:async(model,input)=>{calls.push({model,input});const data=JSON.parse(input.messages[1].content);return {response:Object.fromEntries(Object.entries(data).reverse().map(([key,text])=>[key,text==='Corrigido'?'Correção informada.':'O material utiliza 2 unidades no kit.']))};}});
 const first=await f.add('19000003533','001-A','Usa 2 no kit'),second=await f.add('19000003534','001-A','Corrigido');
 const before=f.db.sqlite.prepare('SELECT * FROM ana_notes ORDER BY seq').all();
 const response=await f.revise([second.id,first.id]);assert.equal(response.status,200);const result=await response.json();
 assert.equal(result.revisions[first.id],'O material utiliza 2 unidades no kit.');assert.equal(result.revisions[second.id],'Correção informada.');assert.deepEqual(result.unchanged,[]);
 assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM ana_notes ORDER BY seq').all(),before);
 assert.equal(calls.length,1);assert.match(calls[0].input.messages[0].content,/Não invente causas/);assert.equal(calls[0].input.response_format.type,'json_schema');
 // A revisão é uma leitura: consulta pode gerar o rascunho e continua sem alterar as notas.
 const viewer=await f.call('/api/ana-explanations',{method:'POST',headers:{Origin:'https://portal.test','Content-Type':'application/json'},body:JSON.stringify({ids:[first.id]})});assert.equal(viewer.status,200);
 assert.deepEqual(f.db.sqlite.prepare('SELECT * FROM ana_notes ORDER BY seq').all(),before);
});

test('resposta que altera quantidades ou negativas usa o original e erro não elimina esclarecimentos',async t=>{
 let wrong=false;
 const f=await fixture(t,{run:async(_model,input)=>{const data=JSON.parse(input.messages[1].content);return {response:JSON.stringify(Object.fromEntries(Object.keys(data).map(key=>[wrong?'wrong':key,'O material usa 3 no kit e está na OP.'])))};}});
 const note=await f.add('19000003533','001-A','Usa 2 no kit e não está na OP');
 const result=await (await f.revise([note.id])).json();assert.deepEqual(result.unchanged,[note.id]);assert.equal(result.revisions[note.id],'Usa 2 no kit e não está na OP.');
 wrong=true;assert.equal((await f.revise([note.id])).status,502);
 assert.equal(f.db.sqlite.prepare('SELECT text FROM ana_notes WHERE id=?').get(note.id).text,note.text);
});

test('valida método, origem, ids e disponibilidade da revisão antes de executar IA',async t=>{
 const f=await fixture(t),note=await f.add('19000003533','','Corrigido');
 assert.equal((await f.call('/api/ana-explanations')).status,405);
 assert.equal((await f.revise([note.id],{Origin:'https://other.test'})).status,403);
 assert.equal((await f.revise([note.id],{'Content-Type':'text/plain'})).status,415);
 for(const ids of [[],['invalid'],[note.id,note.id],Array.from({length:9},()=>crypto.randomUUID())])assert.equal((await f.revise(ids)).status,400);
 assert.equal((await f.revise([crypto.randomUUID()])).status,404);
 const unavailable=await f.revise([note.id]);assert.equal(unavailable.status,503);assert.equal((await unavailable.json()).code,'AI_UNAVAILABLE');
 assert.equal(f.db.sqlite.prepare('SELECT text FROM ana_notes WHERE id=?').get(note.id).text,'Corrigido');
});
