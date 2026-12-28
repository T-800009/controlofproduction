// Real local Worker and synthetic PDFs only. No production data or external requests.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const {signPdf,syntheticIdentity}=require('./helpers/synthetic-signed-pdf.cjs');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
test('devolução de PDF manual: Scrap e CC reconhecem campo criado no Adobe e continuam conferindo conteúdo e ID',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External requests are disabled');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'manual-return-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/lib/scrap-pdf.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},logLevel:'error'});
  const handler=require(temp+'/worker/index.cjs').default,pdf=require(temp+'/lib/scrap-pdf.cjs');
  const {PDFDocument}=require('pdf-lib'),{signManualPdf}=require('./helpers/synthetic-signed-pdf.cjs');
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const origin='https://portal.test',viewer={Origin:origin,'Content-Type':'application/json'};
  const call=(route,options={})=>handler.fetch(new Request(origin+route,options),env);
  const login=await call('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD}).toString()});
  const admin={...viewer,Cookie:login.headers.get('Set-Cookie').split(';')[0]};
  const post=(body,headers=viewer)=>call('/api/scrap-forms',{method:'POST',headers,body:JSON.stringify(body)});
  const scrap={formDate:'2026-11-17',items:[{date:'2026-11-17',material:'TEST-001',quantity:1,name:'Synthetic material',defect:'Synthetic defect',cause:'F',vin:'1001',op:'19000009999',unitPrice:1,classification:'B'}],approvers:{production:'Manual Test',quality:'Test Quality',logistics:'Test Logistics',finance:'Test Finance'},costCenter:'',sapDocument:'',notes:''};
  const cc={period:'2026-11',items:[{company:'BR00',plant:'BR02',wh:'7000',material:'TEST-001',description:'Synthetic material',quantity:-1,unitCost:1,costCenter:'TESTCC',costCenterDescription:'Synthetic'}],mainReason:'Synthetic reason',reason:'Scrap',action:'Synthetic adjustment',approvers:{requester:'Manual Test',manager:'Test Manager',scm:'Test SCM',finance:'Test Finance'},scrapForms:[],sapDocument:'',notes:''};
  for(const kind of ['scrap','cc']){
   const created=await post({action:'create',doc:kind,data:kind==='cc'?cc:scrap},admin);assert.equal(created.status,200);
   let form=(await created.json()).form;
   const generated=await (kind==='cc'?pdf.buildCcPdf({number:form.number,data:form.data}):pdf.buildScrapPdf({number:form.number,data:form.data}));
   assert.equal((await pdf.readScrapPdf(generated)).fields.length,0);
   const payload=(bytes,type='signed')=>({action:'upload',doc:kind,id:form.id,revision:form.revision,kind:type,name:'manual.pdf',pdf:Buffer.from(bytes).toString('base64'),signatures:[]});
   const issued=await post(payload(generated,'generated'),admin);assert.equal(issued.status,200);form=(await issued.json()).form;
   const repeated=await post(payload(generated));assert.equal(repeated.status,200);assert.deepEqual((await repeated.json()).form,form,'Reenviar o original não aprova nada nem duplica o histórico');
   assert.equal((await post(payload(Buffer.concat([Buffer.from(generated),Buffer.from('\n')])))).status,400,'Outra versão sem assinatura não aprova nada');
   const slot=kind==='cc'?'requester':'production';
   const modified=await PDFDocument.load(generated,{updateMetadata:false});modified.getPage(0).drawText('Changed value',{x:30,y:300});
   const changed=await signManualPdf(await modified.save({useObjectStreams:false,updateFieldAppearances:false}),slot,'Manual Test');
   assert.equal((await post(payload(changed))).status,400,'Conteúdo diferente continua sendo rejeitado');
   const signed=await signManualPdf(generated,slot,'Manual Test');
   const result=await post(payload(signed));assert.equal(result.status,200,await result.clone().text());form=(await result.json()).form;
   assert.equal(form.signatures.length,1);assert.equal(form.signatures[0].slot,slot);assert.equal(form.signatures[0].check,'valid');assert.equal(form.signatures[0].pending,true,'ID novo ainda exige confirmação');
   const original=await call(`/api/scrap-forms?file=${form.id}&version=1`);assert.deepEqual(Buffer.from(await original.arrayBuffer()),Buffer.from(generated));
   const confirmed=await post({action:'confirm',doc:kind,id:form.id,revision:form.revision,field:'Signature1'},admin);assert.equal(confirmed.status,200);form=(await confirmed.json()).form;
   assert.equal(form.signatures[0].pending,undefined);assert.equal(form.status,'signing','As demais aprovações continuam pendentes');
  }
 }finally{db.close();fs.rmSync(temp,{recursive:true,force:true});}
});
test('custo unitário: servidor grava duas casas no que nasce no portal e repete o PDF no importado',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External requests are disabled');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'two-decimals-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/lib/scrap-pdf.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},logLevel:'error'});
  const handler=require(temp+'/worker/index.cjs').default,pdf=require(temp+'/lib/scrap-pdf.cjs');
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const origin='https://portal.test',call=(route,options={})=>handler.fetch(new Request(origin+route,options),env);
  const login=await call('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD}).toString()});
  const headers={Origin:origin,'Content-Type':'application/json',Cookie:login.headers.get('Set-Cookie').split(';')[0]};
  const post=async body=>{const response=await call('/api/scrap-forms',{method:'POST',headers,body:JSON.stringify(body)});assert.equal(response.status,200,await response.clone().text());return (await response.json()).form;};
  const cc=unitCost=>({period:'2026-11',items:[{company:'BR00',plant:'BR02',wh:'7000',material:'TEST-001',description:'Synthetic material',quantity:-356,unitCost,costCenter:'TESTCC',costCenterDescription:'Synthetic'}],mainReason:'Test',reason:'Test',action:'Test',approvers:{requester:'A',manager:'B',scm:'C',finance:'D'},scrapForms:[],sapDocument:'',notes:''});
  const scrap={formDate:'2026-11-17',items:[{date:'2026-11-17',material:'TEST-001',quantity:3,name:'Synthetic material',defect:'Synthetic defect',cause:'F',vin:'1001',op:'19000009999',unitPrice:6.445,classification:'C'}],approvers:{},costCenter:'',sapDocument:'',pr:'',prDate:'',po:'',notes:''};
  assert.equal((await post({action:'create',doc:'scrap',data:scrap})).data.items[0].unitPrice,6.45);
  const draft=await post({action:'create',doc:'cc',data:cc(.1989)});assert.equal(draft.data.items[0].unitCost,.2);
  assert.equal((await post({action:'update',doc:'cc',id:draft.id,revision:draft.revision,data:cc(2373.493)})).data.items[0].unitCost,2373.49);
  // PDF antigo com mais casas: o importado (transcrição) fica igual ao papel, também ao salvar dados.
  const old=await pdf.buildCcPdf({number:'CC-2026-0901',data:cc(.1989)});
  let imported=await post({action:'import',doc:'cc',name:'antigo.pdf',data:cc(.1989),pdf:Buffer.from(old).toString('base64'),signatures:[]});
  assert.equal(imported.data.items[0].unitCost,.1989);
  imported=await post({action:'update',doc:'cc',id:imported.id,revision:imported.revision,data:{...imported.data,notes:'conferido'}});
  assert.deepEqual([imported.data.items[0].unitCost,imported.data.notes],[.1989,'conferido']);
 }finally{db.close();fs.rmSync(temp,{recursive:true,force:true});}
});
test('devolução de PDF: Consulta anexa assinaturas reais sem editar o formulário, perder assinaturas ou substituir o histórico',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External requests are disabled');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'scrap-return-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/lib/scrap-pdf.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},logLevel:'error'});
  const handler=require(temp+'/worker/index.cjs').default,pdf=require(temp+'/lib/scrap-pdf.cjs');
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const origin='https://portal.test',viewer={Origin:origin,'Content-Type':'application/json'};
  const call=(route,options={})=>handler.fetch(new Request(origin+route,options),env);
  const login=await call('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD}).toString()});
  assert.equal(login.status,303);
  const admin={...viewer,Cookie:login.headers.get('Set-Cookie').split(';')[0]};
  const post=(body,headers=viewer)=>call('/api/scrap-forms',{method:'POST',headers,body:JSON.stringify(body)});
  const get=async(kind='scrap')=>(await (await call('/api/scrap-forms?doc='+kind)).json());
  const scrapData={formDate:'2026-10-16',items:[{date:'2026-10-16',material:'TEST-001',quantity:1,name:'Synthetic material',defect:'Synthetic defect',cause:'F',vin:'',op:'19000009999',unitPrice:1,classification:'B'}],approvers:{production:'Synthetic Signer',quality:'Synthetic Quality',logistics:'Synthetic Logistics',finance:'Synthetic Finance'},costCenter:'',sapDocument:'',notes:''};
  const ccData={period:'2026-10',items:[{company:'BR00',plant:'BR02',wh:'7000',material:'TEST-001',description:'Synthetic material',quantity:-1,unitCost:1,costCenter:'TESTCC',costCenterDescription:'Synthetic'}],mainReason:'Synthetic reason',reason:'Scrap',action:'Synthetic write-off',approvers:{requester:'Synthetic Signer',manager:'Synthetic Manager',scm:'Synthetic SCM',finance:'Synthetic Finance'},scrapForms:[],sapDocument:'',notes:''};
  for(const kind of ['scrap','cc']){
   const data=kind==='cc'?ccData:scrapData,field=kind==='cc'?'Assinatura_Solicitante':'Assinatura_Producao';
   const created=await post({action:'create',doc:kind,data},admin);assert.equal(created.status,200);
   let form=(await created.json()).form;
   const make=patch=>kind==='cc'?pdf.buildCcPdf({ signatureFields: true,number:form.number,data:{...data,...patch}}):pdf.buildScrapPdf({ signatureFields: true,number:form.number,data:{...data,...patch}});
   const generated=await make({});
   const payload=(bytes,extra={})=>({action:'upload',doc:kind,id:form.id,revision:form.revision,kind:'signed',name:'synthetic-signed.pdf',pdf:Buffer.from(bytes).toString('base64'),signatures:[],...extra});
   assert.equal((await post(payload(generated))).status,409,'Consulta não emite o rascunho');
   const emitted=await post(payload(generated,{kind:'generated'}),admin);assert.equal(emitted.status,200);form=(await emitted.json()).form;
   const list=await get(kind);assert.equal(list.canEdit,false);assert.equal(list.canUploadSigned,true);assert.equal(list.canDelete,false);
   const initial=structuredClone(form);
   for(const action of ['create','import','update','reopen','posting','sent','delete'])assert.equal((await post({action,doc:kind,id:form.id,revision:form.revision,data})).status,403,action);
   assert.equal((await post(payload(generated,{kind:'generated'}))).status,403);
   assert.equal((await post(payload(generated),{...viewer,Origin:'https://other.test'})).status,403);
   assert.equal((await post(payload(Buffer.from('not a PDF')))).status,400);
   assert.equal((await post(payload(Buffer.from('%PDF-1.7\n%%EOF'),{keepForReview:true}))).status,400,'Um cabeçalho sem um PDF legível não é suficiente');
   assert.equal((await post(payload(Buffer.concat([Buffer.from(generated),Buffer.from('\n% unsigned return\n')]),{signatures:[{field,slot:kind==='cc'?'requester':'production',signer:'Forged',check:'valid'}]}))).status,400,'Assinaturas declaradas no JSON não são aceitas');
   const signed=await signPdf(generated,field);
   const reading=await pdf.readScrapPdf(signed,{legacy:true,kind});assert.equal(reading.signatures[0].check,'valid');
   const edited=await make({items:data.items.map(item=>({...item,quantity:kind==='cc'?-5:5}))});
   const editedSigned=await signPdf(edited,field);
   assert.equal((await post(payload(editedSigned))).status,400,'Consulta não troca os itens ou valores');
   const different=await (kind==='cc'?pdf.buildCcPdf({ signatureFields: true,number:'CC-2026-9999',data}):pdf.buildScrapPdf({ signatureFields: true,number:'SCRAP-2026-9999',data}));
   assert.equal((await post(payload(await signPdf(different,field)))).status,400,'Não anexa PDF de outro formulário');
   assert.deepEqual((await get(kind)).forms.find(f=>f.id===form.id),initial,'Rejeições não gravam alterações parciais');
   const returned=await post(payload(signed,{data:{...data,notes:'forged change'},signatures:[{field:'forged',slot:'finance',signer:'Forged',check:'valid'}]}));
   assert.equal(returned.status,200,await returned.clone().text());form=(await returned.json()).form;
   assert.deepEqual(form.data,initial.data);assert.equal(form.revision,initial.revision+1);assert.equal(form.fileVersion,2);assert.equal(form.files.length,2);
   assert.equal(form.status,'signing');assert.equal(form.signatures.length,1);assert.equal(form.signatures[0].signer,'Synthetic Signer');assert.equal(form.signatures[0].check,'valid');
   // ID digital nunca visto, devolvido sem senha: fica a confirmar e não conta.
   assert.equal(form.signatures[0].pending,true,'Assinatura nova sem senha fica a confirmar');assert.match(form.signatures[0].certificate,/^[a-f0-9]{64}$/);
   assert.equal(form.files[1].createdBy,'viewer');assert.equal(form.sentAt,null);
   const received=await call(`/api/scrap-forms?file=${form.id}&version=2`);assert.deepEqual(Buffer.from(await received.arrayBuffer()),Buffer.from(signed),'PDF guardado sem regravar ou alterar a assinatura');
   const original=await call(`/api/scrap-forms?file=${form.id}&version=1`);assert.deepEqual(Buffer.from(await original.arrayBuffer()),Buffer.from(generated),'Versão anterior preservada');
   assert.equal((await post(payload(signed,{revision:initial.revision}))).status,409);
   const repeated=await post(payload(signed));assert.equal(repeated.status,200);assert.deepEqual((await repeated.json()).form,form,'Reenvio não duplica o histórico');
   const replacement=await signPdf(generated,kind==='cc'?'Assinatura_Gestor':'Assinatura_Qualidade','Synthetic Quality');
   assert.equal((await post(payload(replacement))).status,400,'Não perde uma assinatura anterior');
   assert.deepEqual((await get(kind)).forms.find(f=>f.id===form.id),form);
   const queued=await post(payload(replacement,{keepForReview:true}));
   assert.equal(queued.status,200,await queued.clone().text());
   const receipt=await queued.json();
   assert.deepEqual(receipt.form,form,'Receber um PDF para conferência não muda a versão oficial, o histórico nem as assinaturas');
   assert.match(receipt.pdfReview.reason,/preservar as assinaturas/);
   const reviewList=`/api/scrap-forms?reviews=${form.id}&doc=${kind}`;
   const reviewFile=`/api/scrap-forms?file=${form.id}&review=${receipt.pdfReview.sha256}`;
   assert.equal((await call(reviewList)).status,403);
   assert.equal((await call(reviewFile)).status,403);
   const savedReview=await call(reviewFile,{headers:admin});
   assert.equal(savedReview.status,200);
   assert.match(savedReview.headers.get('Content-Disposition'),/^attachment;/);
   assert.deepEqual(Buffer.from(await savedReview.arrayBuffer()),Buffer.from(replacement),'Anexo para conferência mantém os bytes originais');
   assert.deepEqual((await (await post(payload(replacement,{keepForReview:true}))).json()).pdfReview,receipt.pdfReview);
   assert.deepEqual((await (await call(reviewList,{headers:admin})).json()).reviews,[receipt.pdfReview],'Reenvio do mesmo PDF não duplica o anexo');
   assert.deepEqual((await get(kind)).forms.find(f=>f.id===form.id),form);
   let chain=signed;
   const remaining=kind==='cc'?[['Assinatura_Gestor','Synthetic Manager'],['Assinatura_SCM','Synthetic SCM'],['Assinatura_Financeiro','Synthetic Finance']]:[['Assinatura_Qualidade','Synthetic Quality'],['Assinatura_Logistica','Synthetic Logistics'],['Assinatura_Financeiro','Synthetic Finance'],['Assinatura_PCP','Luis Gomes']];
   for(const [nextField,signer] of remaining){
    chain=await signPdf(chain,nextField,signer);
    const next=await post(payload(chain));assert.equal(next.status,200,await next.clone().text());form=(await next.json()).form;
   }
   // Todas válidas, mas de IDs desconhecidos: o formulário não fecha sozinho.
   assert.equal(form.status,'signing');assert.equal(form.signatures.length,kind==='cc'?4:5);assert.equal(form.files.length,kind==='cc'?5:6);assert.equal(form.signedAt,null);
   assert.ok(form.signatures.every(signature=>signature.check==='valid'&&signature.pending===true));
   // Consulta não confirma; o ADM confere e confirma cada ID uma vez.
   const confirm=(signature,headers=admin)=>post({action:'confirm',doc:kind,id:form.id,revision:form.revision,field:signature.field},headers);
   assert.equal((await confirm(form.signatures[0],viewer)).status,403,'Consulta não confirma ID digital');
   for(const signature of [...form.signatures]){
    const done=await confirm(signature);assert.equal(done.status,200,await done.clone().text());form=(await done.json()).form;
   }
   assert.equal(form.status,'signed');assert.ok(form.signedAt);
   assert.ok(form.signatures.every(signature=>signature.check==='valid'&&!signature.pending));
   const final=await call(`/api/scrap-forms?file=${form.id}&version=${form.fileVersion}`);assert.deepEqual(Buffer.from(await final.arrayBuffer()),Buffer.from(chain));
  }
  // Falsificação: alguém sem senha cria um ID digital com o nome do aprovador e assina o quadro dele.
  // A assinatura é criptograficamente válida, mas o ID nunca foi confirmado: não conta.
  {
   const created=await post({action:'create',doc:'scrap',data:scrapData},admin);let form=(await created.json()).form;
   const generated=await pdf.buildScrapPdf({ signatureFields: true,number:form.number,data:scrapData});
   form=(await (await post({action:'upload',doc:'scrap',id:form.id,revision:form.revision,kind:'generated',name:'g.pdf',pdf:Buffer.from(generated).toString('base64'),signatures:[]},admin)).json()).form;
   const real=syntheticIdentity('Synthetic Signer');
   // O ADM anexa a primeira devolução (assinada pelo aprovador real): o ID dele fica conhecido.
   const first=await signPdf(generated,'Assinatura_Producao','Synthetic Signer',real);
   const firstRead=await pdf.readScrapPdf(first,{legacy:true,kind:'scrap'});
   const byAdmin=await post({action:'upload',doc:'scrap',id:form.id,revision:form.revision,kind:'signed',name:'a.pdf',pdf:Buffer.from(first).toString('base64'),signatures:firstRead.signatures},admin);
   assert.equal(byAdmin.status,200,await byAdmin.clone().text());form=(await byAdmin.json()).form;
   assert.equal(form.signatures[0].pending,undefined,'Quem anexa com senha confirma o ID');
   const forged=await signPdf(first,'Assinatura_Qualidade','Synthetic Quality');
   const attempt=await post({action:'upload',doc:'scrap',id:form.id,revision:form.revision,kind:'signed',name:'f.pdf',pdf:Buffer.from(forged).toString('base64'),signatures:[]});
   assert.equal(attempt.status,200,await attempt.clone().text());form=(await attempt.json()).form;
   const quality=form.signatures.find(signature=>signature.slot==='quality');
   assert.equal(quality.pending,true,'ID falso fica a confirmar');assert.equal(form.status,'signing');
   assert.deepEqual(form.signatures.filter(signature=>!signature.pending).map(signature=>signature.slot),['production']);
   // Outro formulário assinado pelo mesmo ID já confirmado conta direto, sem senha.
   const second=(await (await post({action:'create',doc:'scrap',data:scrapData},admin)).json()).form;
   const secondPdf=await pdf.buildScrapPdf({ signatureFields: true,number:second.number,data:scrapData});
   let next=(await (await post({action:'upload',doc:'scrap',id:second.id,revision:second.revision,kind:'generated',name:'g.pdf',pdf:Buffer.from(secondPdf).toString('base64'),signatures:[]},admin)).json()).form;
   const known=await signPdf(secondPdf,'Assinatura_Producao','Synthetic Signer',real);
   const back=await post({action:'upload',doc:'scrap',id:next.id,revision:next.revision,kind:'signed',name:'k.pdf',pdf:Buffer.from(known).toString('base64'),signatures:[]});
   assert.equal(back.status,200,await back.clone().text());next=(await back.json()).form;
   assert.equal(next.signatures[0].pending,undefined,'ID confirmado conta direto');assert.equal(next.signatures[0].check,'valid');
   // Um ID novo esperando em dois formulários: confirmar num libera o outro.
   const fresh=syntheticIdentity('Synthetic Quality');
   const make=async()=>{const created=(await (await post({action:'create',doc:'scrap',data:scrapData},admin)).json()).form;const g=await pdf.buildScrapPdf({ signatureFields: true,number:created.number,data:scrapData});
    let f=(await (await post({action:'upload',doc:'scrap',id:created.id,revision:created.revision,kind:'generated',name:'g.pdf',pdf:Buffer.from(g).toString('base64'),signatures:[]},admin)).json()).form;
    const signedBack=await signPdf(g,'Assinatura_Qualidade','Synthetic Quality',fresh);
    f=(await (await post({action:'upload',doc:'scrap',id:f.id,revision:f.revision,kind:'signed',name:'q.pdf',pdf:Buffer.from(signedBack).toString('base64'),signatures:[]})).json()).form;
    assert.equal(f.signatures[0].pending,true);return f;};
   const one=await make(),two=await make();
   const confirmed=await post({action:'confirm',doc:'scrap',id:one.id,revision:one.revision,field:one.signatures[0].field},admin);
   assert.equal(confirmed.status,200,await confirmed.clone().text());
   const other=(await get('scrap')).forms.find(entry=>entry.id===two.id);
   assert.equal(other.signatures[0].pending,undefined,'O mesmo ID em outro formulário também passa a contar');
   assert.equal(other.revision,two.revision+1);
  }
  const freshDb=()=>({prepare:sql=>db.prepare(sql),batch:statements=>db.batch(statements)});
  const closed={...env,DB:freshDb(),REQUIRE_PASSWORD:'true'};
  const closedResponse=await handler.fetch(new Request(origin+'/api/scrap-forms',{method:'POST',headers:viewer,body:JSON.stringify({action:'upload',kind:'signed'})}),closed);
  assert.equal(closedResponse.status,401,'Modo fechado exige sessão antes de permitir a devolução');
  const unconfigured={...env,DB:freshDb(),PORTAL_PASSWORD:undefined};
  const unavailable=await handler.fetch(new Request(origin+'/api/scrap-forms'),unconfigured);
  assert.equal((await unavailable.json()).canUploadSigned,false,'Portal sem responsável configurado não abre gravações');
  assert.equal((await handler.fetch(new Request(origin+'/api/scrap-forms',{method:'POST',headers:viewer,body:JSON.stringify({action:'upload',kind:'signed'})}),unconfigured)).status,403);
 }finally{db.close();fs.rmSync(temp,{recursive:true,force:true});}
});
test('devolução de PDF: cópia de continuidade mantém original e três aprovações ao receber o Financeiro',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External requests are disabled');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'scrap-return-history-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/lib/scrap-pdf.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},logLevel:'error'});
  const handler=require(temp+'/worker/index.cjs').default,pdf=require(temp+'/lib/scrap-pdf.cjs');
  const {PDFDocument}=require('pdf-lib');
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const origin='https://portal.test',viewer={Origin:origin,'Content-Type':'application/json'};
  const call=(route,options={})=>handler.fetch(new Request(origin+route,options),env);
  const login=await call('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD}).toString()});
  const admin={...viewer,Cookie:login.headers.get('Set-Cookie').split(';')[0]};
  const post=(body,headers=viewer)=>call('/api/scrap-forms',{method:'POST',headers,body:JSON.stringify(body)});
 const data={formDate:'2026-11-09',items:[{date:'2026-11-09',material:'TEST-001',quantity:1,name:'Synthetic material',defect:'Synthetic defect',cause:'F',vin:'1001',op:'19000009999',unitPrice:1,classification:'B'}],approvers:{production:'Test Production',quality:'Test Quality',logistics:'Test Logistics',finance:'Test Finance'},costCenter:'TESTCC',sapDocument:'',notes:'Keep the history'};
  let source=await pdf.buildScrapPdf({ signatureFields: true,number:'SCRAP-ORIGINAL',data});
  for(const [field,signer] of [['Assinatura_Producao','Test Production'],['Assinatura_Qualidade','Test Quality'],['Assinatura_Logistica','Test Logistics']])source=await signPdf(source,field,signer);
  const doc=await PDFDocument.load(source,{updateMetadata:false});
  source=new Uint8Array(await doc.save({useObjectStreams:false,updateFieldAppearances:false}));
  const initialRead=await pdf.readScrapPdf(source,{legacy:true,kind:'scrap'});
  assert.ok(initialRead.signatures.every(s=>s.check==='invalid'));
  const imported=await post({action:'import',doc:'scrap',data,name:'historico-original.pdf',pdf:Buffer.from(source).toString('base64'),signatures:initialRead.signatures},admin);
  assert.equal(imported.status,200,await imported.clone().text());let form=(await imported.json()).form;
  // Simula registro concluído na versão anterior, ainda sem a aprovação de PCP.
  db.sqlite.prepare("UPDATE scrap_forms SET status='signed' WHERE id=?").run(form.id);
 const listed=(await (await call('/api/scrap-forms')).json()).forms.find(entry=>entry.id===form.id);
 assert.equal(listed.status,'signing');assert.equal(listed.data.approvers.pcp,'Luis Gomes');
 assert.equal(db.sqlite.prepare('SELECT status FROM scrap_forms WHERE id=?').get(form.id).status,'signed','A leitura preserva o registro anterior');
  const corrected=await post({action:'update',doc:'scrap',id:form.id,revision:form.revision,data:form.data},admin);
  assert.equal(corrected.status,200,await corrected.clone().text());form=(await corrected.json()).form;
  assert.equal(form.status,'signing');
  const initial=structuredClone(form);
  assert.equal(form.signatures.length,3);assert.ok(form.signatures.every(s=>s.check==='imported'));
  const payload=bytes=>({action:'upload',doc:'scrap',id:form.id,revision:form.revision,kind:'signed',name:'financeiro.pdf',pdf:Buffer.from(bytes).toString('base64'),signatures:[]});
  const prepared=await pdf.prepareScrapPdfForSigning(source,form.signatures,{number:form.number,kind:'scrap'});
  assert.equal(prepared.continuation,false);
  const unsigned=prepared.bytes;
  assert.equal((await post(payload(unsigned))).status,400,'Uma cópia sem nova assinatura não aprova nada');
  const altered=await PDFDocument.load(unsigned,{updateMetadata:false});altered.getPage(0).drawText('ALTERED ITEM',{x:20,y:300,size:18});
  const alteredSigned=await signPdf(await altered.save({useObjectStreams:false,updateFieldAppearances:false}),'Assinatura_Financeiro','Test Finance');
  assert.equal((await pdf.readScrapPdf(alteredSigned)).signatures[0].check,'valid');
  assert.equal((await post(payload(alteredSigned))).status,400,'Uma assinatura válida não autoriza trocar o conteúdo');
  const unchanged=(await (await call('/api/scrap-forms')).json()).forms.find(f=>f.id===form.id);assert.deepEqual(unchanged,initial,'Rejeições mantêm todo o formulário');
  const signed=await signPdf(prepared.bytes,'Assinatura_Financeiro','Test Finance');
  const response=await post(payload(signed));assert.equal(response.status,200,await response.clone().text());form=(await response.json()).form;
  assert.equal(form.files.length,2);assert.equal(form.fileVersion,2);assert.deepEqual(form.data,initial.data);
  assert.equal(form.signatures.filter(s=>s.check==='imported').length,3);
  const finance=form.signatures.find(s=>s.slot==='finance');assert.equal(finance.check,'valid');assert.equal(finance.pending,true,'Um ID novo continua exigindo confirmação');
  assert.equal(form.status,'signing');
  const original=await call(`/api/scrap-forms?file=${form.id}&version=1`);assert.deepEqual(Buffer.from(await original.arrayBuffer()),Buffer.from(source));
  const next=await call(`/api/scrap-forms?file=${form.id}&version=2`);assert.deepEqual(Buffer.from(await next.arrayBuffer()),Buffer.from(signed));
  const confirmed=await post({action:'confirm',doc:'scrap',id:form.id,revision:form.revision,field:finance.field},admin);
  assert.equal(confirmed.status,200,await confirmed.clone().text());form=(await confirmed.json()).form;
  assert.equal(form.status,'signing','PCP continua pendente depois de confirmar o Financeiro');assert.equal(form.signatures.length,4);assert.equal(form.signatures.filter(s=>s.check==='imported').length,3);
  const signedPcp=await signPdf(signed,'Assinatura_PCP','Luis Gomes');
  const withPcp=await post(payload(signedPcp));assert.equal(withPcp.status,200,await withPcp.clone().text());form=(await withPcp.json()).form;
  const approvedPcp=await post({action:'confirm',doc:'scrap',id:form.id,revision:form.revision,field:'Assinatura_PCP'},admin);
  assert.equal(approvedPcp.status,200,await approvedPcp.clone().text());form=(await approvedPcp.json()).form;assert.equal(form.status,'signed');assert.equal(form.signatures.length,5);
  // Uma nova assinatura com o ID já confirmado entra diretamente; o original e o histórico permanecem.
  assert.equal(form.files[0].sha256,initial.files[0].sha256);
  const beforeTamper=structuredClone(form);
  const changed=signed.slice();changed[10]^=1;
  assert.equal((await post(payload(changed))).status,400,'Os bytes anteriores não podem mudar');
  const afterTamper=await (await call('/api/scrap-forms')).json();assert.deepEqual(afterTamper.forms.find(f=>f.id===form.id),beforeTamper);
 }finally{db.close();fs.rmSync(temp,{recursive:true,force:true});}
});

test('devolução de PDF: formulário importado mantém no PDF o número de origem (CC-2026-0003 importado com número novo)',async t=>{
 t.mock.method(globalThis,'fetch',async()=>{throw Error('External requests are disabled');});
 const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'scrap-return-import-')),db=new MemoryDatabase();
 try{
  await build({entryPoints:[root+'/worker/index.ts',root+'/lib/scrap-pdf.ts'],bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},logLevel:'error'});
  const handler=require(temp+'/worker/index.cjs').default,pdf=require(temp+'/lib/scrap-pdf.cjs');
  const env={DB:db,PORTAL_PASSWORD:'synthetic-admin-password',REQUIRE_PASSWORD:'false',ASSETS:{fetch:async()=>new Response('local')}};
  const origin='https://portal.test',viewer={Origin:origin,'Content-Type':'application/json'};
  const call=(route,options={})=>handler.fetch(new Request(origin+route,options),env);
  const login=await call('/auth/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD}).toString()});
  const admin={...viewer,Cookie:login.headers.get('Set-Cookie').split(';')[0]};
  const post=(body,headers=viewer)=>call('/api/scrap-forms',{method:'POST',headers,body:JSON.stringify(body)});
  const data={period:'2026-08',items:[{company:'BR00',plant:'BR02',wh:'7000',material:'TEST-001',description:'Synthetic material',quantity:-1,unitCost:1,costCenter:'TESTCC',costCenterDescription:'Synthetic'}],mainReason:'Synthetic reason',reason:'Scrap',action:'Synthetic write-off',approvers:{requester:'Synthetic Signer',manager:'Synthetic Manager',scm:'Synthetic SCM',finance:'Synthetic Finance'},scrapForms:[],sapDocument:'',notes:''};
  // PDF de outro número, já assinado pelo solicitante, importado: o portal dá um número novo.
  const origem=await signPdf(await pdf.buildCcPdf({ signatureFields: true,number:'CC-2026-0003',data}),'Assinatura_Solicitante','Synthetic Signer');
  const read=await pdf.readScrapPdf(origem,{legacy:true,kind:'cc'});
  const imported=await post({action:'import',doc:'cc',name:'FO.FI.C.007_CC-2026-0003_Agosto-2026.pdf',pdf:Buffer.from(origem).toString('base64'),signatures:read.signatures,data},admin);
  assert.equal(imported.status,200,await imported.clone().text());
  let form=(await imported.json()).form;
  assert.notEqual(form.number,'CC-2026-0003');
  const payload=bytes=>({action:'upload',doc:'cc',id:form.id,revision:form.revision,kind:'signed',name:'retorno.pdf',pdf:Buffer.from(bytes).toString('base64'),signatures:[]});
  // O PDF devolvido continua com CC-2026-0003 impresso: é o PDF que o portal entregou para assinar.
  const scm=await signPdf(origem,'Assinatura_SCM','Synthetic SCM');
  assert.equal((await pdf.readScrapPdf(scm,{legacy:true,kind:'cc'})).formNumber,'CC-2026-0003');
  const returned=await post(payload(scm));
  assert.equal(returned.status,200,await returned.clone().text());
  form=(await returned.json()).form;
  assert.deepEqual(form.signatures.map(signature=>[signature.slot,signature.signer,signature.check,signature.pending===true]),[['requester','Synthetic Signer','valid',false],['scm','Synthetic SCM','valid',true]]);
  assert.equal(form.status,'signing');assert.equal(form.fileVersion,2);
  // PDF de outro formulário continua recusado.
  const other=await signPdf(await pdf.buildCcPdf({ signatureFields: true,number:'CC-2026-9999',data}),'Assinatura_Solicitante','Synthetic Signer');
  const refused=await post(payload(other));
  assert.equal(refused.status,400);
  assert.match((await refused.json()).error,new RegExp(`Envie o PDF assinado do formulário ${form.number}`));
 }finally{db.close();fs.rmSync(temp,{recursive:true,force:true});}
});
