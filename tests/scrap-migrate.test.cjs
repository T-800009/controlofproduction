// Trazer do site antigo: dois Workers locais (antigo e novo), bancos em memória e dados fictícios.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));

test('Trazer do site antigo: mesmo número, assinaturas e todas as versões; substitui só as cópias importadas',async t=>{
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'scrap-migrate-'));
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/lib/scrap-pdf.ts',root+'/lib/scrap-sheet-import.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},logLevel:'error'});
  const handler=require(temp+'/worker/index.cjs').default,pdf=require(temp+'/lib/scrap-pdf.cjs'),{readScrapSheet}=require(temp+'/lib/scrap-sheet-import.cjs');
  const oldOrigin='https://controlofproduction.antigo-teste.workers.dev',newOrigin='https://portal.test';
  const oldEnv={DB:new MemoryDatabase(),PORTAL_PASSWORD:'old-synthetic-password',REQUIRE_PASSWORD:'true',ASSETS:{fetch:async()=>new Response('local')}};
  const newEnv={DB:new MemoryDatabase(),PORTAL_PASSWORD:'new-synthetic-password',PORTAL_ANALYST_PASSWORD:'analyst-synthetic-pw',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const realFetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',async(input,init)=>{
   const request=input instanceof Request?input:new Request(input,init);
   if(new URL(request.url).origin===oldOrigin)return handler.fetch(request,oldEnv);
   throw Error('External requests are disabled');
  });
  const call=(env,origin,route,options={})=>handler.fetch(new Request(origin+route,options),env);
  async function session(env,origin,password){
   const login=await call(env,origin,'/auth/login',{method:'POST',redirect:'manual',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password}).toString()});
   return {Origin:origin,'Content-Type':'application/json',Cookie:login.headers.get('Set-Cookie').split(';')[0]};
  }
  const oldAdmin=await session(oldEnv,oldOrigin,oldEnv.PORTAL_PASSWORD),admin=await session(newEnv,newOrigin,newEnv.PORTAL_PASSWORD),analyst=await session(newEnv,newOrigin,newEnv.PORTAL_ANALYST_PASSWORD);
  const oldPost=body=>call(oldEnv,oldOrigin,'/api/scrap-forms',{method:'POST',headers:oldAdmin,body:JSON.stringify(body)}).then(r=>r.json());
  const post=(body,headers=admin)=>call(newEnv,newOrigin,'/api/scrap-forms',{method:'POST',headers,body:JSON.stringify(body)});
  const item={date:'2026-11-17',material:'TEST-001',quantity:1,name:'Peça fictícia',defect:'Defeito fictício',cause:'F',vin:'9001',op:'19000009001',unitPrice:10,classification:'B'};
  const data=(n)=>({formDate:'2026-11-17',items:[{...item,material:'TEST-00'+n}],approvers:{},costCenter:'',sapDocument:'',pr:'',prDate:'',po:'',notes:''});

  // Site antigo: um rascunho e um emitido para assinatura com duas versões de PDF.
  const draft=(await oldPost({action:'create',data:data(1)})).form;
  let issued=(await oldPost({action:'create',data:data(2)})).form;
  const v1=await pdf.buildScrapPdf({number:issued.number,data:issued.data});
  issued=(await oldPost({action:'upload',id:issued.id,revision:issued.revision,kind:'generated',name:'v1.pdf',pdf:Buffer.from(v1).toString('base64')})).form;
  assert.equal(issued.status,'signing');assert.equal(issued.files.length,1);

  // Site novo: o rascunho veio antes pelo Excel, e o emitido entrou por "Adicionar PDFs" com número novo.
  const sheet=readScrapSheet([{'Nº Scrap Form':draft.number,'Data do formulário':'17/11/2026','Situação':'Rascunho'}],[{'Nº Scrap Form':draft.number,'P/N':'TEST-001','Quantidade':1,'Classe':'B'}],'04/12/2026');
  assert.deepEqual((await (await post({action:'importSheet',forms:sheet.forms})).json()).created,[draft.number]);
  // Como no site novo de verdade, os números dados aqui já estão à frente dos do antigo.
  const ahead=readScrapSheet([{'Nº Scrap Form':'SCRAP-2026-0010','Data do formulário':'17/11/2026'}],[{'Nº Scrap Form':'SCRAP-2026-0010','P/N':'TEST-010','Quantidade':1}],'04/12/2026');
  await post({action:'importSheet',forms:ahead.forms});
  const copy=(await (await post({action:'import',data:issued.data,name:'copia.pdf',pdf:Buffer.from(v1).toString('base64'),signatures:[]})).json()).form;
  assert.notEqual(copy.number,issued.number,'a importação de PDF dá número novo');
  const unrelated=(await (await post({action:'create',data:data(7)})).json()).form;

  const migrate={origin:oldOrigin,password:oldEnv.PORTAL_PASSWORD};
  assert.equal((await post({action:'migrateList',...migrate},analyst)).status,403,'Somente o ADM');
  assert.equal((await post({action:'migrateList',origin:'https://example.com',password:oldEnv.PORTAL_PASSWORD})).status,400,'Só endereços workers.dev');
  assert.equal((await post({action:'migrateList',...migrate,password:'senha-errada-qualquer'})).status,400);
  const listed=await (await post({action:'migrateList',...migrate})).json();
  const plan=Object.fromEntries(listed.forms.filter(f=>f.kind==='scrap').map(f=>[f.number,f.state]));
  assert.equal(plan[draft.number],'replace');assert.equal(plan[issued.number],'replace');

  for(const number of [draft.number,issued.number]){
   const result=await (await post({action:'migrateForm',...migrate,number})).json();
   assert.equal(result.state,'replaced',JSON.stringify(result));
  }
  const forms=(await (await call(newEnv,newOrigin,'/api/scrap-forms',{headers:admin})).json()).forms;
  const by=Object.fromEntries(forms.map(f=>[f.number,f]));
  assert.equal(by[issued.number].id,issued.id);assert.equal(by[issued.number].status,'signing');
  assert.deepEqual(by[issued.number].files.map(f=>f.sha256),issued.files.map(f=>f.sha256));
  const file=await call(newEnv,newOrigin,`/api/scrap-forms?file=${issued.id}&version=1`,{headers:admin});
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),Buffer.from(v1),'o PDF chega idêntico');
  assert.equal(by[draft.number].id,draft.id);assert.doesNotMatch(by[draft.number].data.notes,/Recriado/);
  assert.equal(by[copy.number],undefined,'a cópia importada sai');
  assert.ok(by[unrelated.number],'o que foi feito no site novo fica');
  assert.equal(by['SCRAP-2026-0010'].status,'draft','número que o antigo não tem continua aqui');


  // Repetir não duplica.
  assert.equal((await (await post({action:'migrateForm',...migrate,number:issued.number})).json()).state,'same');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
