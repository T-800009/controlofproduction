// Recriar Scrap Forms pelo Excel "Baixar Excel": Worker local e dados fictícios.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));

test('Importar Excel: recria Scrap Forms com o mesmo número, como rascunho, sem tocar nos que já existem',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External requests are disabled');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'scrap-sheet-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/lib/scrap-sheet-import.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},logLevel:'error'});
  const handler=require(temp+'/worker/index.cjs').default,{readScrapSheet,sheetDate,sheetNumber}=require(temp+'/lib/scrap-sheet-import.cjs');
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const origin='https://portal.test',viewer={Origin:origin,'Content-Type':'application/json'};
  const call=(route,options={})=>handler.fetch(new Request(origin+route,options),env);
  const login=await call('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD}).toString()});
  const admin={...viewer,Cookie:login.headers.get('Set-Cookie').split(';')[0]};
  const post=(body,headers=admin)=>call('/api/scrap-forms',{method:'POST',headers,body:JSON.stringify(body)});

  assert.equal(sheetDate(46350),'2026-11-24');assert.equal(sheetDate('24/11/2026'),'2026-11-24');
  assert.equal(sheetNumber('R$ 1.436,22'),1436.22);assert.equal(sheetNumber(1436.219),1436.219);

  const formRows=[
   {'Nº Scrap Form':'SCRAP-2026-0042','Data do formulário':46350,'Situação':'Falta Logística, Financeiro','Assinaturas pendentes':'Logística (Pessoa Teste), Financeiro (Outra Pessoa)','Centro de custo':'CC-TESTE','Observações':null},
   {'Nº Scrap Form':'SCRAP-2026-0040','Data do formulário':46340,'Situação':'Assinado','Assinado em':46345},
   {'Nº Scrap Form':'SCRAP-2026-0001','Data do formulário':46340,'Situação':'Assinado'},
   {'Nº Scrap Form':'LIXO','Data do formulário':46340},
  ];
  const item=(number,material,qty,price,cause)=>({'Nº Scrap Form':number,'Item':1,'Data do item':46340,'P/N':material,'Descrição':'PECA FICTICIA','Classe':'B','Quantidade':qty,'Valor unitário (R$)':price,'OP':'19000009001','VIN':'9001','Defeito':'Defeito fictício','Causa':cause});
  const itemRows=[item('SCRAP-2026-0042','TEST-001',1,2789.01,'Manuseio inadequado'),item('SCRAP-2026-0042','TEST-002',2,10.5,'Mau funcionamento'),item('SCRAP-2026-0040','TEST-003',1,99,'Quebrado'),item('SCRAP-2026-0001','TEST-004',1,5,'Deteriorado')];
  const parsed=readScrapSheet(formRows,itemRows,'04/12/2026');
  assert.deepEqual(parsed.forms.map(f=>f.number),['SCRAP-2026-0042','SCRAP-2026-0040','SCRAP-2026-0001']);
  assert.match(parsed.warnings.join(' '),/LIXO/);
  const first=parsed.forms[0].data;
  assert.equal(first.formDate,'2026-11-24');assert.equal(first.items.length,2);
  assert.deepEqual(first.items.map(i=>i.cause),['B','C']);
  assert.equal(first.approvers.logistics,'Pessoa Teste');assert.equal(first.approvers.finance,'Outra Pessoa');
  assert.match(first.notes,/situação na planilha: Falta Logística, Financeiro/);
  assert.match(parsed.forms[1].data.notes,/Assinado; assinado em 2026-11-/);

  // SCRAP-2026-0001 já existe no portal: não é tocado.
  const existing=(await (await post({action:'create',data:{...parsed.forms[2].data,notes:'original'}})).json()).form;
  assert.equal(existing.number,'SCRAP-2026-0001');

  assert.equal((await post({action:'importSheet',forms:parsed.forms},viewer)).status,403,'Consulta não recria formulários');
  const response=await post({action:'importSheet',forms:parsed.forms});assert.equal(response.status,200,await response.clone().text());
  const result=await response.json();
  assert.deepEqual(result.created,['SCRAP-2026-0042','SCRAP-2026-0040']);assert.deepEqual(result.existing,['SCRAP-2026-0001']);assert.deepEqual(result.failed,[]);

  const list=(await (await call('/api/scrap-forms',{headers:admin})).json()).forms;
  const byNumber=Object.fromEntries(list.map(f=>[f.number,f]));
  assert.equal(byNumber['SCRAP-2026-0042'].status,'draft');assert.equal(byNumber['SCRAP-2026-0042'].data.items[0].unitPrice,2789.01);
  assert.equal(byNumber['SCRAP-2026-0042'].data.costCenter,'CC-TESTE');
  assert.equal(byNumber['SCRAP-2026-0001'].data.notes,'original','O que já existia continua igual');

  // Repetir a importação não duplica nada.
  const again=await (await post({action:'importSheet',forms:parsed.forms})).json();
  assert.deepEqual(again.created,[]);assert.equal(again.existing.length,3);

  // O próximo formulário novo continua depois do maior número recriado.
  const next=(await (await post({action:'create',data:{...first,formDate:'2026-12-04'}})).json()).form;
  assert.equal(next.number,'SCRAP-2026-0043');
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
