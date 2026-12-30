const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {MemoryDatabase}=require('./helpers/memory-database.cjs');
const root=path.resolve(__dirname,'..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'stock-updater-'));
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
let stockUpdaterRoute,stockUpdaterAgentRoute,storage,handler,connectorZip,CONNECTOR_FILES,readAutomatic,readConsumptionMany,readPcpMigos,pcpOperation,scrapSchema,runScrapReminders,scrapReminderPreview;
before(async()=>{
 await build({entryPoints:['worker/stock-updater.ts','worker/storage.ts','worker/index.ts','lib/connector-zip.ts','worker/stock-connector-source.ts','lib/automatic-client.ts','lib/pcp-operations.ts','worker/scrap-forms.ts','worker/pcp-reminders.ts','lib/email-recipients.ts','worker/chassis.ts','worker/part-flags.ts','worker/op-auto.ts','worker/migo-open.ts'].map(p=>path.join(root,p)),outdir:temp,outbase:root,bundle:true,platform:'node',format:'cjs',outExtension:{'.js':'.cjs'},logLevel:'error'});
 ({stockUpdaterRoute,stockUpdaterAgentRoute,activeMb51Orders,migoOrders,migoResults}=require(temp+'/worker/stock-updater.cjs'));storage=require(temp+'/worker/storage.cjs');handler=require(temp+'/worker/index.cjs').default;
 ({connectorZip}=require(temp+'/lib/connector-zip.cjs'));({CONNECTOR_FILES}=require(temp+'/worker/stock-connector-source.cjs'));({readAutomatic,readConsumptionMany,readPcpMigos}=require(temp+'/lib/automatic-client.cjs'));
 ({pcpOperation}=require(temp+'/lib/pcp-operations.cjs'));({scrapSchema}=require(temp+'/worker/scrap-forms.cjs'));
 ({runScrapReminders,scrapReminderPreview}=require(temp+'/worker/pcp-reminders.cjs'));
});
after(()=>fs.rmSync(temp,{recursive:true,force:true}));
const origin='https://portal.test';let sequence=0;let activeMb51Orders,migoOrders,migoResults;
const admin={role:'admin',via:'password',mode:'open',adminConfigured:true,linkCreatedAt:null};
const matrix=(depot='7001',quantity=2)=>[['Material','Texto breve material','Centro','Depósito','UM básica','Utilização livre','Val.utiliz.livre'],['001-A','Peça comum','BR02',depot,'PCS',quantity,20]];
async function fixture(t){
 const db=new MemoryDatabase();t.after(()=>db.close());await storage.ensureSchema(db);const ip='test-'+(++sequence);
 const req=(url,data,extra={})=>new Request(origin+url,{method:data===undefined?'GET':'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':ip,...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});
 const api=(data,access=admin)=>stockUpdaterRoute(req('/api/stock-updater',data),db,access);
 const native=(name,data,token)=>stockUpdaterAgentRoute(req('/api/stock-updater/agent/'+name,data,token?{Authorization:'Bearer '+token}:{}),db);
 async function pair(protocol){const code=await (await api({action:'pair-code'})).json(),response=await native('pair',{code:code.code,protocol});assert.equal(response.status,200);return {code:code.code,...await response.json()};}
 async function start(depot='7001'){const pairInfo=await pair();const response=await api({action:'start',depot});assert.equal(response.status,202);const queued=await response.json();return {...pairInfo,queued};}
 return {db,req,api,native,pair,start};
}

test('only a password-authenticated administrator can configure or start a stock refresh',async t=>{
 const f=await fixture(t);
 for(const access of [{...admin,role:'viewer'},{...admin,role:'analyst'},{...admin,via:'link'}]){
  assert.equal((await f.api(undefined,access)).status,403);assert.equal((await f.api({action:'pair-code'},access)).status,403);
 }
 const foreign=f.req('/api/stock-updater',{action:'pair-code'},{Origin:'https://foreign.test'});
 assert.equal((await stockUpdaterRoute(foreign,f.db,admin)).status,403);
 assert.equal((await f.api({action:'start',depot:'7001'})).status,409);
});

test('pairing code is single use; browser status never exposes the native credential or its hash',async t=>{
 const f=await fixture(t),paired=await f.pair();
 assert.equal((await f.native('pair',{code:paired.code})).status,401);
 const status=await (await f.api()).text();assert.equal(JSON.parse(status).connected,true);
 assert.equal(status.includes(paired.token),false);assert.equal(status.includes(paired.code),false);assert.doesNotMatch(status,/hash|"pair"/);
 assert.equal((await f.native('poll',{},'0'.repeat(64))).status,401);
});

test('queue runs exactly one MB52 request and rejects a second simultaneous refresh',async t=>{
 const f=await fixture(t),{token,queued}=await f.start();
 assert.equal((await f.api({action:'start',depot:'7000'})).status,409);
 const claimed=await (await f.native('poll',{},token)).json();assert.deepEqual(claimed.job,{id:queued.job.id,depot:'7001',plant:'BR02'});
 assert.equal((await (await f.native('poll',{},token)).json()).job,null);
 assert.equal((await f.native('complete',{id:queued.job.id,rows:matrix()},'1'.repeat(64))).status,401);
});

test('a completed MB52 updates only the requested depot; duplicate delivery is idempotent',async t=>{
 const f=await fixture(t);const before7000=await storage.read(f.db,'7000');
 const {token,queued}=await f.start();await f.native('poll',{},token);
 const body={id:queued.job.id,rows:matrix()};assert.equal((await f.native('complete',body,token)).status,200);
 const saved=await storage.read(f.db,'7001');assert.equal(saved.stockOrigin,'sap-agent');assert.equal(saved.stockJobId,queued.job.id);assert.equal(saved.rows[0].quantity,2);assert.equal(saved.rows[0].material,'001-A');
 assert.deepEqual(await storage.read(f.db,'7000'),before7000);
 assert.equal((await f.native('complete',body,token)).status,200);assert.equal((await storage.read(f.db,'7001')).version,saved.version);
 const status=await (await f.api()).json();assert.equal(status.job.status,'complete');assert.equal(status.job.rows,1);
});

test('wrong depot, center, missing unit or malformed quantities never replace the previous stock',async t=>{
 const f=await fixture(t),{token,queued}=await f.start();await f.native('poll',{},token);
 const invalid=[matrix('7000'),matrix('7001','2,5'),matrix()];invalid[2][1][2]='BR05';const noUnit=matrix();noUnit[1][4]='';invalid.push(noUnit);
 for(const rows of invalid){const result=await f.native('complete',{id:queued.job.id,rows},token);assert.equal(result.status,400);assert.equal((await storage.read(f.db,'7001')).rows.length,0);}
 assert.equal((await f.native('complete',{id:queued.job.id,rows:matrix()},token)).status,200);
});

test('a manual import made during SAP reading is preserved instead of being overwritten',async t=>{
 const f=await fixture(t),{token,queued}=await f.start();await f.native('poll',{},token);
 await storage.save(f.db,{...(await storage.read(f.db,'7001')),rows:[{material:'MANUAL',unit:'PCS',quantity:8,value:null,center:'BR02',depot:'7001'}],source:'Importação manual'});
 const result=await f.native('complete',{id:queued.job.id,rows:matrix()},token);assert.equal(result.status,400);assert.equal((await storage.read(f.db,'7001')).rows[0].material,'MANUAL');
 assert.equal((await (await f.api()).json()).job.status,'failed');
});

test('disconnect revokes the native credential and prevents late uploads',async t=>{
 const f=await fixture(t),{token,queued}=await f.start();await f.native('poll',{},token);
 assert.equal((await f.api({action:'disconnect'})).status,200);
 assert.equal((await f.native('complete',{id:queued.job.id,rows:matrix()},token)).status,401);
 assert.equal((await storage.read(f.db,'7001')).rows.length,0);
});

test('the automatic stock source reads the fresh native snapshot for all portal consumers',async t=>{
 const f=await fixture(t),{token,queued}=await f.start();await f.native('poll',{},token);await f.native('complete',{id:queued.job.id,rows:matrix()},token);
 const env={DB:f.db,ASSETS:{fetch:async()=>new Response('asset')},PORTAL_PASSWORD:'a-valid-test-password',REQUIRE_PASSWORD:'false'};
 const response=await handler.fetch(f.req('/api/automatic?id=7001'),env);assert.equal(response.status,200);assert.equal(response.headers.get('X-Source-Format'),'portal-stock');
 const previous=global.fetch;global.fetch=async()=>response.clone();try{const read=await readAutomatic({id:'7001',name:'7001',revision:'',source:'Google Sheets',rows:[]});assert.equal(read.rows[0].quantity,2);assert.equal(read.stockOrigin,'sap-agent');}finally{global.fetch=previous;}
});

test('Windows connector bundle matches its reviewed sources and retains the T800 MB52 validation',()=>{
 for(const [name,text] of Object.entries(CONNECTOR_FILES))assert.equal(text,fs.readFileSync(path.join(root,'stock-connector',name==='Apoio-SAP.exe'?name+'.b64':name),'utf8'),name+' differs from generated bundle');
 const sandbox={module:{exports:{}}};vm.runInNewContext(CONNECTOR_FILES['core.js'],sandbox);const core=sandbox.module.exports;
 const rows=core.stockExport(matrix('7001',2),'7001','BR02');assert.equal(rows[1][0],'001-A');assert.equal(rows[1][5],2);
 assert.throws(()=>core.stockExport(matrix('7000',2),'7001','BR02'),/depósito diferente/);
 assert.doesNotMatch(CONNECTOR_FILES['Conectar.cmd'],/bypass|ExecutionPolicy|powershell/i);
 assert.match(CONNECTOR_FILES['connector.js'],/action:"mb52"/);assert.match(CONNECTOR_FILES['worker.vbs'],/depot <> "7001"/);
 const zip=connectorZip(CONNECTOR_FILES);assert.equal(new DataView(zip.buffer).getUint32(0,true),0x04034b50);assert.equal(new DataView(zip.buffer).getUint16(zip.length-12,true),Object.keys(CONNECTOR_FILES).length);
});

test('expired pairing codes and expired native credentials cannot be reused',async t=>{
 const f=await fixture(t);const code=await (await f.api({action:'pair-code'})).json();
 async function expire(field){const row=await f.db.prepare('SELECT payload FROM stock_updater_state WHERE id=1').first();const state=JSON.parse(row.payload);state[field].expires=0;await f.db.prepare('UPDATE stock_updater_state SET payload=? WHERE id=1').bind(JSON.stringify(state)).run();}
 await expire('pair');assert.equal((await f.native('pair',{code:code.code})).status,401);
 const paired=await f.pair();await expire('agent');assert.equal((await f.native('poll',{},paired.token)).status,401);assert.equal((await (await f.api()).json()).connected,false);
});

test('upload requires a claimed job and the connector download stays administrator-only',async t=>{
 const f=await fixture(t),{token,queued}=await f.start();
 assert.equal((await f.native('complete',{id:queued.job.id,rows:matrix()},token)).status,409);
 assert.equal((await f.api({action:'start',depot:'1600'})).status,400);
 const viewer=await stockUpdaterRoute(f.req('/api/stock-updater/connector'),f.db,{...admin,role:'viewer'});assert.equal(viewer.status,403);
 const download=await stockUpdaterRoute(f.req('/api/stock-updater/connector'),f.db,admin);assert.equal(download.status,200);assert.equal(download.headers.get('Content-Type'),'application/zip');assert.ok((await download.arrayBuffer()).byteLength>100_000);
});

const op='19000003648';
const mb51=[['Ordem','Material','Quantidade','Tipo de movimento','Centro','UM básica','Depósito','Doc.material','Ano doc.material','Item doc.material'],
 [op,'001-A',4,'261','BR02','PCS','7001','4900000001','2026','0001'],
 [op,'001-A',-1,'262','BR02','PCS','7000','4900000002','2026','0001']];

/** BOM cadastrada no BOM × OP: é dela que saem as OPs da MB51. */
const bomWith=(f,ops,id='consumo:mb51-teste')=>storage.save(f.db,{id,name:'BC22 teste',revision:'1',source:'Teste',ops,version:'new',rows:[{id:'1',material:'0001-A',description:'Peça sintética',unit:'PCS',classification:'C',required:1,consumption:Object.fromEntries(ops.map(value=>[value,0]))}]});

test('the paired connector runs one due schedule without any browser request',async t=>{
 const f=await fixture(t),{token}=await f.pair(2);
 assert.equal((await f.api({action:'schedule',enabled:true,hours:2},{...admin,role:'viewer'})).status,403);
 await bomWith(f,[op]);
 assert.equal((await f.api({action:'schedule',enabled:true,hours:0})).status,400);
 assert.equal((await f.api({action:'schedule',enabled:true,hours:2})).status,200);
 assert.equal((await f.native('poll',{},'0'.repeat(64))).status,401);
 const results=await Promise.all([f.native('poll',{},token),f.native('poll',{},token)]);
 const jobs=(await Promise.all(results.map(result=>result.json()))).flatMap(result=>result.job?[result.job]:[]);
 assert.equal(jobs.length,1);assert.equal(jobs[0].depot,'MB51');assert.deepEqual(jobs[0].orders,[op]);
 const state=await (await f.api()).json();
 assert.deepEqual(state.remaining,['7000','7001','2000','1500']);
 assert.ok(Date.parse(state.schedule.nextAt)>Date.now());
 await f.api({action:'schedule',enabled:false});
 assert.equal((await (await f.api()).json()).schedule,undefined);
 assert.equal((await f.native('complete',{id:jobs[0].id,rows:mb51},token)).status,200);
 assert.equal((await (await f.native('poll',{},token)).json()).job.depot,'7000');
});

test('assistant returns the real MB51 documents of the exact OP without duplicate items',async t=>{
 assert.deepEqual(pcpOperation('Quais as MIGOs desta OP?',op),{kind:'migos',op});
 assert.deepEqual(pcpOperation('Quais as MIGOs da OP 3648?'),{kind:'migos',op:undefined});
 assert.equal(pcpOperation('Atualizar saldos, como faço?'),null);
 assert.equal(pcpOperation('Atualize tudo')?.kind,'atualizar');
 const rows=mb51.slice(1).map(row=>Object.fromEntries(row.map((value,index)=>[mb51[0][index],value])));
 const other={...rows[0],Ordem:'19010003648','Doc.material':'4900000999'};
 const previous=global.fetch;t.after(()=>{global.fetch=previous;});
 global.fetch=async url=>{
  assert.equal(url,'/api/automatic?id=consumo:pcp-migos');
  return Response.json({rows:[...rows,rows[0],other],orders:[op,other.Ordem]},{
   headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':'2026-11-10T10:00:00.000Z'}
  });
 };
 const answer=await readPcpMigos(op);
 assert.equal(answer.source,'MB51 SAP · 261/262');
 assert.equal(answer.covered,true);
 assert.deepEqual(answer.documents.map(doc=>[doc.number,doc.items]),[['4900000001',1],['4900000002',1]]);
});

test('scrap mail waits for configuration and claims the exact next signer once',async t=>{
 const f=await fixture(t);await scrapSchema(f.db);
 const id='92c43c96-d1c9-4896-9b30-4d38bb37bc81',issued='2026-11-09T10:00:00.000Z',now=Date.parse('2026-11-10T14:00:00Z');
 await f.db.prepare("INSERT INTO scrap_forms (id,number,year,seq,status,data,file_version,created_by,created_at,updated_at) VALUES (?,'SCRAP-2026-9999',2026,9999,'signing',?,1,'Teste',?,?)")
  .bind(id,JSON.stringify({formDate:'2026-11-09',items:[],approvers:{production:'Responsável de Teste'}}),issued,issued).run();
 await f.db.prepare("INSERT INTO scrap_files (form_id,version,part,kind,name,size,sha256,data,created_at,created_by) VALUES (?,1,0,'generated','teste.pdf',1,'teste','',?,'Teste')")
  .bind(id,issued).run();
 const blank=await scrapReminderPreview(f.db,{});
 assert.equal(blank.configured,false);assert.equal(blank.items[0].name,'Responsável de Teste');
 const env={PCP_EMAIL_TOKEN:'token-ficticio',PCP_REMINDER_CRON:'0 12 * * MON-FRI',PCP_SCRAP_EMAIL:JSON.stringify({
  accountId:'a'.repeat(32),sender:'controle@empresa.test',fromDate:'2026-11-09',delayHours:24,
  contacts:[{slot:'production',name:'Responsável de Teste',email:'responsavel@empresa.test'}]
 })};
 let sent=0;
 const deliver=async(url,options)=>{
  sent++;
  const payload=JSON.parse(options.body);
  assert.match(url,/\/email\/sending\/send$/);assert.equal(payload.to,'responsavel@empresa.test');
  assert.match(payload.text,/modulo=baixas&scrap=/);assert.equal(payload.attachments,undefined);
  return Response.json({success:true,result:{queued:[payload.to]}});
 };
 await runScrapReminders(f.db,{},now,deliver);
 assert.equal(sent,0);
 await Promise.all([runScrapReminders(f.db,env,now,deliver),runScrapReminders(f.db,env,now,deliver)]);
 assert.equal(sent,1);
 assert.equal((await scrapReminderPreview(f.db,env)).items[0].delivery,'accepted');
 assert.equal((await f.db.prepare('SELECT status FROM scrap_forms WHERE id=?').bind(id).first()).status,'signing');
});

test('Atualizar tudo reads only the BOM × OP orders, queues MB51 then each MB52, and acknowledges retries',async t=>{
 const f=await fixture(t),{token}=await f.pair(2);
 assert.equal((await f.api({action:'start',depot:'MB51'})).status,409,'sem OP no BOM × OP não há o que consultar');
 await bomWith(f,[op]);
 const start=await f.api({action:'start-all'});assert.equal(start.status,202);
 const status=await start.json();assert.deepEqual(status.remaining,['7000','7001','2000','1500']);assert.equal(status.job.depot,'MB51');assert.equal(status.job.orders,undefined);
 const {job}=await (await f.native('poll',{},token)).json();assert.deepEqual(job.orders,[op]);
 const wrong=structuredClone(mb51);wrong[1][0]='19000003649';
 assert.equal((await f.native('complete',{id:job.id,rows:wrong},token)).status,400);
 assert.equal(await storage.read(f.db,'sap:mb51'),null);
 const send={id:job.id,rows:mb51};assert.equal((await f.native('complete',send,token)).status,200);
 assert.equal((await f.native('complete',send,token)).status,200);
 const saved=await storage.read(f.db,'sap:mb51');assert.deepEqual(saved.ops,[op]);assert.equal(saved.rows[1].Quantidade,-1);assert.equal(saved.rows[1]['Doc.material'],'4900000002');
 for(const depot of status.remaining){
  const {job:next}=await (await f.native('poll',{},token)).json();assert.equal(next.depot,depot);
  assert.equal((await f.native('complete',{id:next.id,rows:matrix(depot)},token)).status,200);
 }
 const final=await (await f.api()).json();assert.deepEqual(final.activity.map(job=>job.depot),['1500','2000','7001','7000','MB51']);
 assert.equal((await (await f.native('poll',{},token)).json()).job,null);
 assert.equal(final.reports.MB51.rows,2);
});

test('the native MB51 reaches covered BOMs and uncovered BOMs keep the Sheets source',async t=>{
 const f=await fixture(t),{token}=await f.pair(2);
 await bomWith(f,[op]);
 await f.api({action:'start',depot:'MB51'});
 const {job}=await (await f.native('poll',{},token)).json();
 await f.native('complete',{id:job.id,rows:mb51},token);
 const env={DB:f.db,ASSETS:{fetch:async()=>new Response('asset')},PORTAL_PASSWORD:'a-valid-test-password',REQUIRE_PASSWORD:'false'};
 const nativeSource=await handler.fetch(f.req('/api/automatic?id=consumo:covered'),env);
 assert.equal(nativeSource.headers.get('X-Source-Format'),'portal-mb51');
 const other='19000003649',previous=global.fetch;
 global.fetch=async url=>{
  if(String(url).includes('id=scrap'))return Response.json({error:'Aba SCRAP não disponível'},{status:422});
  if(String(url).includes('source=google'))return Response.json({valueRanges:[['Ordem',other],['Material','001-A'],['Quantidade',9],['Tipo de movimento','261']].map(column=>({values:column.map(value=>[value])}))},{headers:{'X-Source-Format':'sheets-api'}});
  return nativeSource.clone();
 };
 try{
  const base={id:'consumo:covered',name:'BC22',revision:'1363',source:'BOM',rows:[{material:'001-A',unit:'PCS',required:5}],ops:[op]};
  const [covered,uncovered]=await readConsumptionMany([base,{...base,id:'consumo:uncovered',ops:[other]}]);
  assert.equal(covered.data.rows[0].consumption[op],3);assert.match(covered.data.source,/^SAP · MB51/);
  assert.equal(uncovered.data.rows[0].consumption[other],9);assert.match(uncovered.data.source,/^Google Sheets · MB51/);
 }finally{global.fetch=previous;}
});

test('an MB51 snapshot older than 12 hours gives way to the Google sheet, and is still the fallback when Google fails',async t=>{
 const f=await fixture(t),{token}=await f.pair(2);
 await bomWith(f,[op]);
 await f.api({action:'start',depot:'MB51'});
 const {job}=await (await f.native('poll',{},token)).json();
 await f.native('complete',{id:job.id,rows:mb51},token);
 const env={DB:f.db,ASSETS:{fetch:async()=>new Response('asset')},PORTAL_PASSWORD:'a-valid-test-password',REQUIRE_PASSWORD:'false'};
 const read=()=>handler.fetch(f.req('/api/automatic?id=consumo:covered'),env);
 assert.equal((await read()).headers.get('X-Source-Format'),'portal-mb51','fresh snapshot wins');
 const now=Date.now();t.mock.method(Date,'now',()=>now+13*60*60*1000);
 const previous=global.fetch;t.after(()=>{global.fetch=previous;});
 const header=['Ordem','Material','Texto breve material','Quantidade','Tipo de movimento','Centro','Doc.material','Item doc.material'].map(v=>({v}));
 global.fetch=async()=>new Response('/*O_o*/\ngoogle.visualization.Query.setResponse('+JSON.stringify({status:'ok',table:{cols:header.map(()=>({label:''})),rows:[{c:header}]}})+');',{headers:{'content-type':'text/javascript'}});
 assert.equal((await read()).headers.get('X-Source-Format'),'gviz','stale snapshot gives way to the sheet');
 global.fetch=async()=>new Response('down',{status:503});
 const fallback=await read();
 assert.equal(fallback.status,200);assert.equal(fallback.headers.get('X-Source-Format'),'portal-mb51','Google down: the old snapshot is still better than nothing');
});

test('saldo recebido pelo site substitui o anterior e não volta para a planilha depois de 12 horas',async t=>{
 const f=await fixture(t),env={DB:f.db,ASSETS:{fetch:async()=>new Response('asset')},PORTAL_PASSWORD:'a-valid-test-password',REQUIRE_PASSWORD:'false'},google=[],real=global.fetch;
 global.fetch=async url=>{google.push(String(url));return new Response('down',{status:503});};t.after(()=>{global.fetch=real;});
 const now=Date.now();let clock=now;t.mock.method(Date,'now',()=>clock);
 const read=async depot=>{const response=await handler.fetch(f.req('/api/automatic?id='+depot),env);return response.ok?(await response.json()).dataset:null;},many=(depot,count,quantity)=>[matrix(depot)[0],...Array.from({length:count},(_,i)=>['M'+i,'Peça','BR02',depot,'PCS',quantity,1])];
 const send=(balances,extra={},access)=>f.api({action:'mb52-file',at:new Date(clock).toISOString(),balances,...extra},access);
 // Retrato antigo, de antes desta regra: continua cedendo a vez para a planilha.
 await storage.save(f.db,{id:'2000',name:'Depósito 2000',revision:'',source:'SAP',version:(await storage.read(f.db,'2000')).version,stockOrigin:'sap-agent',stockJobId:'x',rows:[{id:'1',material:'A',description:'',center:'BR02',depot:'2000',unit:'PCS',quantity:1,value:null,location:''}]});
 clock=now+13*3600e3;await read('2000');assert.equal(google.length>0,true);google.length=0;clock=now;
 assert.equal((await send([{depot:'7000',rows:many('7000',10,4)}],{},{role:'viewer',via:'password'})).status,403);
 for(const bad of [[],[{depot:'1600',rows:many('1600',1,1)}],[{depot:'7000',rows:many('7001',1,1)}],[{depot:'7000',rows:many('7000',1,1)},{depot:'7000',rows:many('7000',1,1)}],[{depot:'7000',rows:many('7000',1,1)},{depot:'1500',rows:many('1500',1,'x')}]])assert.equal((await send(bad)).status,400);
 assert.notEqual((await storage.read(f.db,'7000')).received,true,'com erro em um depósito, nenhum é gravado');
 let answer=await (await send([{depot:'7000',rows:many('7000',10,4)},{depot:'1500',rows:many('1500',3,8)}])).json();assert.deepEqual(answer.saved.map(({depot,rows})=>[depot,rows]),[['7000',10],['1500',3]]);
 clock=now+5*24*3600e3;assert.equal((await read('7000')).rows[0].quantity,4);assert.equal((await read('1500')).rows.length,3);assert.equal(google.length,0,'cinco dias depois ainda vale o recebido');
 // Filtrada ou mais velha: pergunta antes. Confirmada, troca por inteiro.
 answer=await (await send([{depot:'7000',rows:many('7000',2,9)}],{at:new Date(now-3600e3).toISOString()})).json();assert.equal(answer.confirm.length,2);assert.equal((await read('7000')).rows.length,10);
 answer=await (await send([{depot:'7000',rows:many('7000',9,9)}])).json();assert.deepEqual(answer.saved,[{depot:'7000',rows:9,before:10}]);const saved=await read('7000');assert.deepEqual([saved.rows.length,saved.rows[0].quantity],[9,9]);
 // O robô também substitui e também fica valendo.
 clock=now;const {token}=await f.start('7000');const {job}=await (await f.native('poll',{},token)).json();assert.equal((await send([{depot:'7000',rows:many('7000',9,1)}])).status,409);
 assert.equal((await f.native('complete',{id:job.id,rows:many('7000',6,2)},token)).status,200);clock+=3*24*3600e3;assert.deepEqual([(await read('7000')).rows.length,google.length],[6,0]);
});

test('MB51 enviada em arquivo vale também no Saldo × Projetos, na consulta da OP e no CHECK BOMS, sem contar documento repetido',async t=>{
 const {packMovements}=await import('../lib/mb51-file.ts'),{readAnaMigos}=require(temp+'/lib/automatic-client.cjs'),real=global.fetch;t.after(()=>{global.fetch=real;});
 const row=(document,quantity,date)=>({Ordem:op,Material:'001-A',Quantidade:quantity,'Tipo de movimento':'261',Centro:'BR02','UM básica':'PCS','Data de lançamento':date,'Doc.material':document,'Item doc.material':1});
 const parts=await packMovements([row('4900000001',-2,'2026-12-10'),row('4900000002',-3,'2026-12-29')]);let numbered=true;
 // A planilha tem o documento 1 e um mais antigo; o arquivo repete o 1 e traz o 2.
 const sheet=()=>[['Ordem',op,op],['Material','001-A','001-A'],['Quantidade',-2,-1],['Tipo de movimento','261','261'],['Centro','BR02','BR02'],['UM básica','PCS','PCS'],['Data de lançamento','10/12/2026','05/12/2026'],['Doc.material',numbered?'4900000001':'','4900000000'],['Item doc.material','1','1']];
 let file=true;
 global.fetch=async url=>{url=String(url);
  if(url.includes('source=arquivo'))return file==='erro'?Response.json({error:'Fora do ar.'},{status:502}):Response.json({parts:file?parts:[],version:'1'},{headers:{'X-Source-Format':'portal-mb51-gz','X-Source-Read-At':'2026-12-30T10:00:00Z'}});
  if(url.includes('source=sap'))return Response.json({error:'nada'},{status:404});
  if(url.includes('id=scrap')||url.includes('ana-source'))return Response.json({error:'Aba SCRAP não disponível'},{status:422});
  return Response.json({valueRanges:sheet().map(column=>({values:column.map(value=>[value])}))},{headers:{'X-Source-Format':'sheets-api'}});};
 const {clearAutomaticCache}=require(temp+'/lib/automatic-client.cjs'),base={id:'consumo:x',name:'BC22',revision:'1',source:'BOM',rows:[{material:'001-A',unit:'PCS',required:9}],ops:[op]};
 const total=async()=>{clearAutomaticCache();const [{data,error}]=await readConsumptionMany([base]);assert.equal(error,undefined);return [data.rows[0].consumption[op],data.source];};
 let [sum,source]=await total();assert.equal(sum,6,'1 antigo + 2 repetido uma vez + 3 novo');assert.match(source,/mais Arquivo enviado/);
 const pcp=await readPcpMigos(op);assert.equal(pcp.documents.length,3);assert.match(pcp.source,/Arquivo enviado/);
 const ana=await readAnaMigos([{op,material:'001-A',unit:'PCS'}]);assert.deepEqual(Object.values(ana.evidence).map(entry=>[entry.count,entry.net,entry.issues]),[[3,6,[]]]);
 file=false;assert.equal((await total())[0],3,'sem arquivo, igual a antes');
 file='erro';[sum,source]=await total();assert.equal(sum,3);assert.match(source,/Arquivo enviado: Fora do ar/,'não esconde que ficou de fora');
 file=true;numbered=false;assert.equal((await total())[0],3,'planilha sem documento: não arrisca contar duas vezes');
});

test('MB51 do robô: aceita o layout sem UM básica, diz a coluna que falta e grava no site',async t=>{
 const box={exports:{}};new Function('module',CONNECTOR_FILES['core.js'])(box);const core=box.exports;
 // Layout do SAP com a primeira coluna sem título e UM pedido no lugar da UM básica.
 const head=['','Empresa','Centro','Ordem','Material','Texto breve material','Depósito','Tipo de movimento','UM pedido','Quantidade','Montante em MI','Doc.material','Item doc.material','Data de lançamento','Linha original'],line=(material,quantity,item)=>['','BR00','BR02',op,material,'Peça comum','7001','261','',quantity,'-106,41','4900000009',item,'30/12/2026','0'];
 const rows=core.mb51Export([head,line('001-A','-2',1),line('001-B','-1',2)],[op],'BR02','auto');assert.equal(rows.length,3);
 const f=await fixture(t),{token}=await f.pair(2);await bomWith(f,[op]);await f.api({action:'start',depot:'MB51'});const {job}=await (await f.native('poll',{},token)).json(),answer=await f.native('complete',{id:job.id,rows},token);
 assert.equal(answer.status,200,JSON.stringify(await answer.clone().json()));const saved=await storage.read(f.db,'sap:mb51');assert.deepEqual(saved.rows.map(row=>[row.Material,row.Quantidade]),[['001-A',-2],['001-B',-1]]);
 const without=name=>[head,line('001-A','-2',1)].map(row=>row.filter((_,index)=>head[index]!==name));
 assert.throws(()=>core.mb51Export(without('Depósito'),[op],'BR02','auto'),/não tem a coluna Depósito\. Inclua no layout/);
 assert.throws(()=>core.mb51Export([['Lista'],['x']],[op],'BR02','auto'),/sem o cabeçalho/);
 assert.throws(()=>core.mb51Export([[...head,'UM básica'],[...line('001-A','-2',1),'']],[op],'BR02','auto'),/Unidade incompatível/,'com a coluna, vazio continua sendo erro');
 const {movementDay}=await import('../lib/mb51-evidence.ts');assert.deepEqual(['29/12/2026','2026-12-29','Date(2026,11,29)',46385,'29.12.2026','',null].map(movementDay),['2026-12-29','2026-12-29','2026-12-29','2026-12-29','2026-12-29','','']);
});

test('conector baixado aponta para o site atual e traz o modo automático',async t=>{
 const f=await fixture(t);
 const download=await stockUpdaterRoute(f.req('/api/stock-updater/connector'),f.db,admin);
 const bytes=Buffer.from(await download.arrayBuffer()),text=bytes.toString('latin1');
 assert.ok(text.includes('var PORTAL='+JSON.stringify(origin)),'PORTAL trocado pela origem');
 assert.ok(!text.includes('wesleyoriginal31'));
 for(const name of ['Configurar-Automatico.cmd','Configurar-Automatico.ps1','Testar-SAP.cmd','Testar-SAP.vbs','sap-login.vbs','sap-queda.ps1'])assert.ok(text.includes(name),name);
 // O aviso de queda é o único que o robô fecha sozinho, e só pelo texto dele.
 const drop=text.slice(text.indexOf('sap-queda.ps1'));assert.ok(drop.includes("if ($text -notmatch 'connection to partner|partner .+ (broken|not reached)|WSAECONN|WSAETIMEDOUT') { continue }"));
 assert.ok(text.includes('\xef\xbb\xbf# WBYD'),'ps1 com BOM UTF-8');
 assert.ok(!/sap-login\.xml"?\s*,\s*"[^"]/.test(text)&&!text.includes('sap-login.xml":'),'o pacote não leva login salvo');
});

test('a conexão do Windows se renova enquanto o conector consulta, até 30 dias',async t=>{
 const f=await fixture(t);const {token}=await f.pair(2);
 const load=async()=>JSON.parse((await f.db.prepare('SELECT payload FROM stock_updater_state WHERE id=1').first()).payload);
 const save=async state=>f.db.prepare('UPDATE stock_updater_state SET payload=? WHERE id=1').bind(JSON.stringify(state)).run();
 let state=await load();const now=Date.now();
 state.agent.paired=now-10*3600_000;state.agent.expires=now+60_000;state.agent.seen=now-60_000;await save(state);
 assert.equal((await f.native('poll',{},token)).status,200);
 state=await load();assert.ok(state.agent.expires>now+7*3600_000,'renovou 8 h');
 state.agent.paired=now-30*24*3600_000+60_000;state.agent.expires=now+30_000;state.agent.seen=now-60_000;await save(state);
 await f.native('poll',{},token);
 state=await load();assert.ok(state.agent.expires<=now+90_000,'não passa de 30 dias do pareamento');
});

test('MB51 do robô consulta só as OPs do BOM × OP, sem as Concluídas e sem depender da COOIS',async t=>{
 const f=await fixture(t);
 assert.deepEqual(await activeMb51Orders(f.db),{orders:[],boms:[],complete:0});
 await bomWith(f,['19000009002','19000009001','19000009099'],'consumo:teste-a');await bomWith(f,['19000009099','19000009100'],'consumo:teste-b');
 await storage.updateOpStatus(f.db,'consumo:teste-a','19000009002','complete');
 const plan=await activeMb51Orders(f.db);
 assert.deepEqual(plan.orders,['19000009001','19000009099','19000009100'],'cada OP uma vez');
 assert.deepEqual(plan.boms.map(bom=>[bom.name,bom.orders.length]),[['BC22 teste 1',2],['BC22 teste 1',2]]);assert.equal(plan.complete,1);
 const shown=await (await stockUpdaterRoute(f.req('/api/stock-updater?report=OPS'),f.db,admin)).json();
 assert.deepEqual(shown,{...plan,recheck:[]},'a tela mostra as mesmas OPs');
 const {token}=await f.pair(2);await f.native('poll',{},token);
 assert.equal((await f.api({action:'coois',name:'COOIS',orders:['19000008888']})).status,400,'a COOIS não entra mais aqui');
 assert.equal((await f.api({action:'start',depot:'MB51'})).status,202);
 const {job}=await (await f.native('poll',{},token)).json();
 assert.deepEqual(job.orders,plan.orders);
});

test('MIGO em simulação: OP em andamento com depósito pelo modelo, agenda de 1 hora e resultado gravado sem registrar',async t=>{
 const f=await fixture(t);
 const bom=(id,name,ops)=>storage.save(f.db,{id,name,revision:'9000',source:'Teste',ops,version:'new',rows:[{id:'1',material:'0001-A',description:'Peça sintética',unit:'PCS',classification:'C',required:1,consumption:Object.fromEntries(ops.map(op=>[op,0]))}]});
 await bom('consumo:bc12-teste','BC12S01 teste',['19000009001','19000009002']);
 await bom('consumo:bc10-teste','BC10S01 teste',['19000009101']);
 await bom('consumo:bc22-teste','BC22S02 teste',['19000009201']);
 assert.equal((await migoOrders(f.db)).orders.length,0,'sem Aguardando Warehouse não entra nada');
 await storage.updateOpStatus(f.db,'consumo:bc12-teste','19000009002','complete');
 for(const [id,op] of [['bc12','19000009001'],['bc10','19000009101'],['bc22','19000009201']])await storage.updateOpStatus(f.db,`consumo:${id}-teste`,op,'waiting');
 const plan=await migoOrders(f.db);
 assert.deepEqual(plan.orders.map(o=>[o.op,o.depot]),[['19000009001','7000'],['19000009101','7001']]);
 assert.equal(plan.skipped,1,'BC22 fica de fora (sem depósito definido)');

 const {token}=await f.pair(2);
 assert.equal((await f.api({action:'start',depot:'MIGO'})).status,409,'conector antigo não recebe MIGO');
 await f.native('poll',{features:['migo-sim','migo-post']},token);
 assert.equal((await (await f.api({action:'migo-schedule',enabled:true})).json()).migo.enabled,true);
 const polled=await (await f.native('poll',{features:['migo-sim','migo-post']},token)).json();
 assert.equal(polled.job.depot,'MIGO');
 assert.deepEqual(polled.job.migo.map(o=>o.op),['19000009001','19000009101']);
 const ops=[{op:'19000009001',status:'checked',message:'Verificar: déficit 18144330-00',lines:[{line:1,material:'18144330-00',description:'PARAFUSO',proposed:'4',unit:'PCS',state:'deficit',message:''},{line:2,material:'18144331-00',description:'PORCA',proposed:'1.234,5',unit:'PCS',state:'ok'}]},{op:'19000009101',status:'empty',message:'Sem itens',lines:[]}];
 assert.equal((await f.native('complete',{id:polled.job.id,rows:[{op:'19000009999',lines:[]}]},token)).status,400,'OP não pedida é recusada');
 const done=await f.native('complete',{id:polled.job.id,rows:ops},token);
 assert.equal(done.status,200);
 const latest=await (await f.api(undefined)).json();
 assert.match(latest.activity[0].message,/Nada foi registrado/);
 const sim=await (await stockUpdaterRoute(f.req('/api/stock-updater?report=MIGO'),f.db,admin)).json();
 assert.equal(sim.simulation.results.length,2);
 assert.equal(sim.simulation.results[0].lines[1].proposed,1234.5);
 assert.equal(sim.simulation.results[0].lines[0].state,'deficit');
 assert.equal(sim.simulation.results[0].depot,'7000');
 const next=await (await f.native('poll',{features:['migo-sim','migo-post']},token)).json();
 assert.equal(next.job.depot,'MB51','depois da MIGO vem a MB51 das OPs do BOM × OP');assert.deepEqual((await (await f.api(undefined)).json()).remaining.slice(0,4),['7000','7001','2000','1500']);
 const after=await (await f.api(undefined)).json();
 assert.ok(Date.parse(after.migo.nextAt)>Date.now()+50*60_000,'a próxima rodada só depois de 1 hora');
});

test('MIGO registrando: falta e OK vão para o BOM × OP antes da MB51, segue a fila e trava sem confirmação',async t=>{
 const f=await fixture(t),features=['migo-sim','migo-post'];
 const ops=['19000009001','19000009002'];
 const row=(id,material)=>({id,material,description:'Peça sintética',unit:'PCS',classification:'C',required:4,consumption:Object.fromEntries(ops.map(op=>[op,0]))});
 await storage.save(f.db,{id:'consumo:bc12-reg',name:'BC12S01 teste',revision:'9000',source:'Teste',ops,version:'new',rows:[row('1','10000001-00'),row('2','10000002-00'),row('3','10000003-00'),row('4','10000004-00')]});
 for(const op of ops)await storage.updateOpStatus(f.db,'consumo:bc12-reg',op,'waiting');
 const {token}=await f.pair(2);
 await f.native('poll',{features:['migo-sim']},token);
 assert.equal((await f.api({action:'start',depot:'MIGO',post:true,op:ops[0]})).status,409,'conector anterior não registra');
 await f.native('poll',{features},token);
 assert.equal((await f.api({action:'migo-schedule',enabled:true,post:true})).status,409,'automático só depois do primeiro documento');
 assert.equal((await f.api({action:'start',depot:'MIGO',post:true,op:'19000007777'})).status,409,'OP fora de Aguardando Warehouse');
 // OK manual antigo num item que a MIGO ainda pede: precisa voltar a ficar em falta.
 await storage.updateManualChecks(f.db,'consumo:bc12-reg',[ops[0]+'|10000003-00|PCS'],true);
 assert.equal((await f.api({action:'start',depot:'MIGO',post:true,op:ops[0]})).status,202);
 const job=(await (await f.native('poll',{features},token)).json()).job;
 assert.equal(job.post,true);assert.deepEqual(job.migo,[{op:ops[0],depot:'7000'}]);
 const line=(n,material,state,consumed)=>({line:n,material,description:'X',proposed:'4',consumed,unit:'PCS',state});
 const done=await f.native('complete',{id:job.id,rows:[{op:ops[0],status:'posted',document:'4900000001',message:'Documento',lines:[line(1,'10000001-00','ok',4),line(2,'10000002-00','partial',1),line(3,'10000003-00','deficit',0),line(5,'10000099-00','deficit',0)]}]},token);
 assert.equal(done.status,200);
 let state=await (await f.api(undefined)).json();
 assert.match(state.activity[0].message,/1 de 1 OPs registradas, 3 itens com falta\. BOM × OP atualizado: 3 em falta, 2 com OK/);
 assert.ok(state.migoProvenAt);
 assert.equal((await storage.listOpStatuses(f.db,'consumo:bc12-reg')).statuses[ops[0]].status,'waiting','com falta continua amarela');
 const marks=await storage.listManualChecks(f.db,'consumo:bc12-reg');
 assert.ok(JSON.stringify(marks).includes(ops[0]+'|10000001-00|PCS'));
 assert.ok(JSON.stringify(marks).includes(ops[0]+'|10000004-00|PCS'),'o que a MIGO não pede mais ganha OK');
 assert.ok(!JSON.stringify(marks).includes(ops[1]),'só a OP em questão');
 const open=await (await handler.fetch(f.req('/api/migo-open?id=consumo:bc12-reg'),{DB:f.db,ASSETS:{fetch:async()=>new Response('')}})).json();
 assert.deepEqual(open.orders[ops[0]].items.map(i=>[i.material,i.missing,i.inBom]),[['10000002-00',3,true],['10000003-00',4,true],['10000099-00',4,false]]);
 assert.equal(open.orders[ops[0]].document,'4900000001');
 assert.ok(!JSON.stringify(marks).includes('10000002-00')&&!JSON.stringify(marks).includes('10000003-00'),'parcial e sem saldo ficam como estão');
 const after=(await (await f.native('poll',{features},token)).json()).job;
 assert.equal(after.depot,'MB51','depois do registro lê a MB51');assert.deepEqual([...after.orders].sort(),ops,'só as OPs do BOM × OP');
 await f.api({action:'cancel'});

 assert.equal((await f.api({action:'start',depot:'MIGO',post:true})).status,202,'agora pode registrar todas');
 // Rodada cortada pelo tempo: a OP que sobrou entra antes da MB51 e dos depósitos.
 const cut=(await (await f.native('poll',{features},token)).json()).job;
 assert.equal(cut.migo.length,2);
 await f.native('complete',{id:cut.id,rows:[{op:ops[0],status:'empty',lines:[]}]},token);
 const cont=(await (await f.native('poll',{features},token)).json()).job;
 assert.equal((await storage.listOpStatuses(f.db,'consumo:bc12-reg')).statuses[ops[0]].status,'complete','a MIGO não pede mais nada: verde');
 assert.equal(cont.depot,'MIGO');assert.equal(cont.post,true);assert.deepEqual(cont.migo.map(o=>o.op),[ops[1]]);
 await f.native('complete',{id:cont.id,rows:[{op:ops[1],status:'error',halted:true,message:'x',lines:[]}]},token);
 assert.equal((await (await f.native('poll',{features},token)).json()).job.depot,'MB51');
 await f.api({action:'cancel'});
 assert.equal((await f.api({action:'start',depot:'MIGO',post:true})).status,202);
 const second=(await (await f.native('poll',{features},token)).json()).job;
 await f.native('complete',{id:second.id,rows:[{op:ops[1],status:'posted',document:'',lines:[line(1,'10000001-00','ok',4)]}]},token);
 state=await (await f.api(undefined)).json();
 assert.match(state.migoHold.message,/19000009002/,'registro sem documento não conta como registrado');
 await f.api({action:'cancel'});
 assert.equal((await f.api({action:'start',depot:'MIGO',post:true,op:ops[1]})).status,409,'travado até conferir');
 await f.api({action:'migo-release'});
 assert.equal((await f.api({action:'start',depot:'MIGO',post:true,op:ops[1]})).status,202);
 const third=(await (await f.native('poll',{features},token)).json()).job;
 await f.native('fail',{id:third.id,error:'A janela foi fechada',started:true},token);
 assert.ok((await (await f.api(undefined)).json()).migoHold,'queda no meio do registro também trava');
});

test('MIGO com mais de 400 linhas: tudo entra no BOM × OP; lista cortada do conector antigo não fecha a OP',async t=>{
 const f=await fixture(t),features=['migo-sim','migo-post'],ops=['19000009001','19000009002'],code=n=>String(20000000+n)+'-00';
 const rows=Array.from({length:812},(_,i)=>({id:String(i+1),material:code(i+1),description:'Peça sintética',unit:'PCS',classification:'C',required:1,consumption:Object.fromEntries(ops.map(op=>[op,0]))}));
 await storage.save(f.db,{id:'consumo:bc12-longa',name:'BC12S01 teste',revision:'9000',source:'Teste',ops,version:'new',rows});
 for(const op of ops)await storage.updateOpStatus(f.db,'consumo:bc12-longa',op,'waiting');
 const {token}=await f.pair(2);await f.native('poll',{features},token);
 const lines=n=>Array.from({length:n},(_,i)=>({line:i+1,material:code(i+1),description:'X',proposed:1,consumed:1,unit:'PCS',state:'ok',message:''}));
 const run=async(op,result)=>{
  await f.api({action:'cancel'});assert.equal((await f.api({action:'start',depot:'MIGO',post:true,op})).status,202);
  const {job}=await (await f.native('poll',{features},token)).json();
  assert.equal((await f.native('complete',{id:job.id,rows:[{op,status:'posted',document:'4900000001',message:'',...result}]},token)).status,200);
  return (await (await stockUpdaterRoute(f.req('/api/stock-updater?report=MIGO'),f.db,admin)).json()).simulation.results[0];
 };
 const full=await run(ops[0],{complete:true,lines:lines(812)});
 assert.equal(full.lines.length,812);assert.equal(full.cut,undefined);
 const old=await run(ops[1],{lines:lines(400)});
 assert.equal(old.cut,true);
 const {statuses}=await storage.listOpStatuses(f.db,'consumo:bc12-longa');
 assert.equal(statuses[ops[0]].status,'complete');assert.equal(statuses[ops[1]].status,'waiting','400 linhas do conector antigo: ainda falta ler o resto');
});

test('queda do SAP: entra de novo e segue a fila; a OP que derrubou volta uma vez; no Registrar trava para conferir',async t=>{
 const f=await fixture(t),ops=['19000009001','19000009002','19000009003'],features=['migo-sim','migo-post','auto-login'];
 await storage.save(f.db,{id:'consumo:bc12-queda',name:'BC12S01 teste',revision:'9000',source:'Teste',ops,version:'new',rows:[{id:'1',material:'10000001-00',description:'Peça sintética',unit:'PCS',classification:'C',required:1,consumption:Object.fromEntries(ops.map(op=>[op,0]))}]});
 for(const op of ops)await storage.updateOpStatus(f.db,'consumo:bc12-queda',op,'waiting');
 const {token}=await f.pair(2);let known=features;
 const poll=async()=>(await (await f.native('poll',{features:known},token)).json()).job,state=async()=>(await f.api()).json();
 const lost=(op,status='error',step='Enter depois de preencher (1 linhas)')=>({lost:true,halted:true,step,op,status,message:'caiu',lines:[]});
 const posted=(op,n)=>({op,status:'posted',complete:true,document:'490000000'+n,message:'',lines:[{line:1,material:'10000001-00',description:'X',proposed:1,consumed:1,unit:'PCS',state:'ok'}]});
 const finish=async(job,rows)=>assert.equal((await f.native('complete',{id:job.id,rows},token)).status,200);
 const start=async()=>{await f.api({action:'cancel'});await poll();assert.equal((await f.api({action:'start',depot:'MIGO',post:true})).status,202);return poll();};
 let job=await start();const first=job.migo.map(order=>order.op);assert.equal(first.length,3);
 await finish(job,[posted(first[0],1),lost(first[1])]);
 let now=await state();
 assert.match(now.activity[0].message,/caiu na OP \d+, no passo "Enter depois de preencher \(1 linhas\)"; nada foi registrado nela\. O robô entra de novo e continua: faltam 2 OPs/);
 assert.deepEqual(now.drops.map(drop=>[drop.op,drop.uncertain]),[[first[1],undefined]]);assert.equal(now.migoHold,undefined);
 job=await poll();assert.equal(job.depot,'MIGO');assert.equal(job.post,true);
 assert.deepEqual(job.migo.map(order=>order.op),[first[2],first[1]],'a que já saiu não volta; a que derrubou vai para o fim');
 await finish(job,[posted(first[2],2),lost(first[1])]);
 now=await state();assert.match(now.activity[0].message,/Caiu duas vezes nela, então o robô não tenta de novo/);assert.equal(now.drops.length,2);
 assert.equal((await poll()).depot,'MB51','segue para a MB51 sem insistir na mesma OP');
 // Sem o login salvo não adianta insistir: para e diz o que fazer.
 known=features.slice(0,2);job=await start();
 await finish(job,[lost(job.migo[0].op)]);
 now=await state();assert.match(now.activity[0].message,/Abra o SAP e mande registrar de novo.*Configurar-Automatico\.cmd/);
 assert.equal((await poll()).depot,'MB51');
 // Caiu com o Registrar enviado: ninguém sabe se gravou. Trava, mesmo com login salvo.
 known=features;job=await start();
 await finish(job,[lost(job.migo[0].op,'uncertain','Registrar')]);
 now=await state();assert.ok(now.migoHold);assert.equal(now.drops[0].uncertain,true);
 assert.equal((await poll()).depot,'MB51');await f.api({action:'cancel'});
 assert.equal((await f.api({action:'start',depot:'MIGO',post:true})).status,409);
});

test('pacote do conector: Registrar só existe em MigoPost, no modo de registro e depois do Verificar',()=>{
 const vbs=CONNECTOR_FILES['worker.vbs'],reversal=vbs.slice(vbs.indexOf('MIGO · ESTORNO DE CONSUMO EXTRA')),migo=vbs.slice(vbs.indexOf('MIGO · CONSUMO'),vbs.indexOf('MIGO · ESTORNO DE CONSUMO EXTRA'));
 assert.ok(reversal&&!reversal.includes('Array("registrar"'),'o estorno também grava só pelo MigoPost');
 assert.equal((migo.match(/Array\("registrar"/g)||[]).length,1);
 assert.ok(!/btn\[11\]|sendVKey 11/.test(vbs),'sem Ctrl+S');
 const post=migo.slice(migo.indexOf('Function MigoPost'),migo.indexOf('Sub Journal'));
 assert.ok(post.includes('Array("registrar"')&&post.includes('If migoMode <> "migo-post"'));
 const flow=migo.slice(migo.indexOf('Function ConsumeMigo'),migo.indexOf('Function SafeConsumeMigo'));
 assert.ok(flow.lastIndexOf('MigoVerify(session')<flow.indexOf('MigoPost(session'));
 assert.ok(flow.indexOf('If MigoAudit(session, op, depot) = 0 Then steady = True')>flow.indexOf('verified = MigoFilter(session, op, text)')&&flow.indexOf('MigoAudit(session')<flow.indexOf('MigoPost(session'),'Recebedor conferido antes de registrar');
 assert.ok(post.indexOf('If Not migoChecked Then MigoStop')>0&&post.indexOf('If Not migoChecked Then MigoStop')<post.indexOf('button.press'),'mexeu numa linha depois da conferência: não registra');
 for(const name of ['Sub MigoTick(','Sub MigoFill('])assert.ok(migo.slice(migo.indexOf(name)).split('End Sub')[0].includes('migoChecked = False'),name);
 assert.equal((migo.match(/Transaction session, "MIGO"/g)||[]).length,1,'a MIGO abre num lugar só');
 // Verde consome, vermelho só desmarca: o robô nunca digita quantidade.
 assert.ok(!/MigoCol\(table, "qty"\)\)\)\.Text = /.test(migo),'não altera a quantidade proposta pela MIGO');
 assert.ok(migo.includes('light = "red" Or light = "yellow"'));
 // A lista vai até a última linha: nada de parar num número fixo.
 const load=migo.slice(migo.indexOf('Sub MigoLoad('),migo.indexOf('Sub MigoAgain('));
 assert.ok(load.includes('Loop Until ended')&&!/\b400\b/.test(load)&&/MIGO_ROWS = 5000/.test(vbs)&&/Dim migoL\(5000, /.test(vbs));
 assert.ok(load.lastIndexOf('MigoEnter session')>load.indexOf('MigoFillPage session'));
 // Status decrescente (Ctrl+Shift+F4) e crescente (Ctrl+F4), como no menu da lista.
 assert.ok(migo.includes('order = Array(28, 40) Else order = Array(40, 28)'));
 assert.ok(!/sendVKey (8|11|23)\b/.test(migo),'nenhum atalho de Registrar');
 assert.ok(migo.includes('MigoPut(table, row, "receiver", op)'));
 assert.deepEqual([...migo.matchAll(/MigoPut\(table, \w+, "receiver", (\w+)\)/g)].map(found=>found[1]),['op']);
 assert.deepEqual([...migo.matchAll(/migoAt\("receiver"\)\)\)\.Text = (\w+)/g)].map(found=>found[1]),['op'],'o Recebedor só recebe a OP');
 assert.ok(flow.includes('verified = MigoFilter(session, op, text)'));
});

const mb51Head=['Data de lançamento','Documento material','Item doc.material','Centro','Depósito','Ordem','Material','Texto breve material','Quantidade em UM básica','UM básica','Tipo de movimento'];
test('conector: o e-mail não passa pelo login do SAP e só aceita destinatários válidos',()=>{
 const js=CONNECTOR_FILES['connector.js'],vbs=CONNECTOR_FILES['worker.vbs'];
 assert.match(js,/if\(email\|\|inbox\)start\(""\);else autoLogin\(request\.id,start\);/);assert.match(js,/"email","email-files","co11n","inbox","estorno"\]/);assert.match(js,/result\.openPortal===true\)openPortal\(\)/);assert.match(js,/shell\.Run\(PORTAL\+"\/\?modulo=atualizar-saldos",1,false\)/);
 const check=vm.runInNewContext('('+js.slice(js.indexOf('function checkEmail'),js.indexOf(' function jobLabel'))+')');
 const mail=over=>({subject:'a',html:'<p>',to:['a@byd.com'],cc:[],...over});
 assert.equal(check(mail({})),'');assert.equal(check(mail({self:true,to:[]})),'');
 for(const over of [{to:[]},{to:['a@byd.com;b@x.com']},{html:''},{subject:''},{self:true},{to:Array(21).fill('a@byd.com')}])assert.notEqual(check(mail(over)),'',JSON.stringify(over));
 assert.equal((vbs.match(/mail\.Send\b/g)||[]).length,1);
});

test('conector: guarda a última MB51 e os depósitos em Downloads, sem tocar em arquivo de outra pessoa',()=>{
 const js=CONNECTOR_FILES['connector.js'],source='('+js.slice(js.indexOf('function saveCopy'),js.lastIndexOf(' function openPortal'))+')';
 const base='C:\\Dados\\WBYD',down='C:\\Users\\teste\\Downloads',exports=base+'\\exportacoes\\';
 function desk(files,{locked=[],folder=true,full=false}={}){
  const disk=new Map(Object.entries(files)),fs={FileExists:p=>disk.has(p),FolderExists:p=>folder&&p===down,GetExtensionName:p=>p.split('.').pop(),GetFileName:p=>p.split('\\').pop(),
   CopyFile(from,to){if(full)throw Error('Disco cheio');disk.set(to,disk.get(from));},DeleteFile(p){if(locked.includes(p))throw Error('Permissão negada');disk.delete(p);},MoveFile(from,to){if(disk.has(to))throw Error('Arquivo já existe');disk.set(to,disk.get(from));disk.delete(from);}};
  const save=vm.runInNewContext(source,{fs,shell:{ExpandEnvironmentStrings:()=>'C:\\Users\\teste'},dataDir:base,remove:p=>disk.delete(p),Date,String});
  return {disk,save,down:()=>[...disk.keys()].filter(p=>p.startsWith(down)).map(p=>p.slice(down.length+1)).sort()};
 }
 const mine=down+'\\MB51.xlsx',first=desk({[exports+'MB51_1.xlsx']:'nova',[mine]:'minha',[down+'\\WBYD_MB51.xlsx']:'velha'});
 assert.equal(first.save('MB51',exports+'MB51_1.xlsx'),' Copia em Downloads: WBYD_MB51.xlsx.');
 assert.deepEqual(first.down(),['MB51.xlsx','WBYD_MB51.xlsx']);assert.equal(first.disk.get(down+'\\WBYD_MB51.xlsx'),'nova');assert.equal(first.disk.get(mine),'minha');
 // A MB52 é lida em .xls; a cópia é o .xlsx original. Sem ele, vai o .xls.
 const stock=desk({[exports+'MB52_7000_1.xls']:'xls',[exports+'MB52_7000_1.xlsx']:'original',[exports+'MB52_2000_1.xls']:'xls'});
 stock.save('7000',exports+'MB52_7000_1.xls');stock.save('2000',exports+'MB52_2000_1.xls');
 assert.deepEqual(stock.down(),['WBYD_MB52_2000.xls','WBYD_MB52_7000.xlsx']);assert.equal(stock.disk.get(down+'\\WBYD_MB52_7000.xlsx'),'original');
 // Aberto no Excel: a nova leitura sai com a hora e a aberta fica como está.
 const open=desk({[exports+'MB51_2.xlsx']:'nova',[down+'\\WBYD_MB51.xlsx']:'aberta'},{locked:[down+'\\WBYD_MB51.xlsx']});
 assert.match(open.save('MB51',exports+'MB51_2.xlsx'),/WBYD_MB51_\d\dh\d\d\.xlsx\.$/);assert.equal(open.down().length,2);assert.equal(open.disk.get(down+'\\WBYD_MB51.xlsx'),'aberta');
 // Nada disso para a rodada, nem deixa arquivo pela metade.
 const broken=desk({[exports+'MB51_3.xlsx']:'nova'},{full:true});assert.match(broken.save('MB51',exports+'MB51_3.xlsx'),/nao foi salva: Disco cheio/);assert.deepEqual(broken.down(),[]);
 assert.match(desk({[exports+'MB51_4.xlsx']:'x'},{folder:false}).save('MB51',exports+'MB51_4.xlsx'),/Nao achei a pasta Downloads/);
 for(const path of [undefined,'C:\\Outra\\MB51.xlsx',exports+'..\\segredo.xlsx',exports+'falta.xlsx'])assert.equal(desk({'C:\\Outra\\MB51.xlsx':'x',[exports+'..\\segredo.xlsx']:'x'}).save('MB51',path),'');
 assert.match(js,/job\.saved=job\.file\?" Arquivo: "\+job\.file\.name\+"\.":saveCopy\(job\.depot,result\.exportFile\);/);
});

// Linha com quatro chassis: dois saíram, um entrou e um ainda não. OP explícita no controle (dados fictícios).
const lineOps=['19000009001','19000009002','19000009003','19000009004'];
async function lineFixture(f){
 const row=(id,material)=>({id,material,description:'Peça '+id,unit:'PCS',classification:'C',required:4,consumption:Object.fromEntries(lineOps.map(op=>[op,0]))});
 await storage.save(f.db,{id:'consumo:bc12-line',name:'BC12S01',revision:'1447',source:'Teste',ops:lineOps,version:'new',rows:[row('1','10000001-00'),row('2','10000002-00')]});
 const packed=(seq,entry,exit,op)=>[seq,'TESTECHASSI'+seq,'BC12LE','DWB1447','1',entry,exit,op];
 const env={DB:f.db,PORTAL_MODE:'open',ASSETS:{fetch:async()=>new Response('')}};
 const {chassisRoute}=require(temp+'/worker/chassis.cjs');
 const saved=await chassisRoute(f.req('/api/chassis',{fileName:'controle.xlsx',rows:[packed(1,'2026-12-14T08:00','2026-12-16',lineOps[0]),packed(2,'2026-12-15T08:00','2026-12-17',lineOps[1]),packed(3,'2026-12-16T08:00','',lineOps[2]),packed(4,'','',lineOps[3])]}),f.db,'admin');
 assert.equal(saved.status,200,await saved.clone().text());
 let reads=0;const coois=async()=>{reads++;return Response.json({valueRanges:[{values:[['Ordem','Texto breve material','Versão de produção'],...lineOps.map(op=>[op,'CHASSIS ELECTRIC BUS BC12S01','1447'])]}]},{headers:{'X-Source-Format':'sheets-api'}});};
 const get=async query=>(await stockUpdaterRoute(f.req('/api/stock-updater?report='+query),f.db,admin,coois)).json();
 const post=data=>stockUpdaterRoute(f.req('/api/stock-updater',data),f.db,admin,coois);
 return {env,get,post,coois,reads:()=>reads};
}
test('seguir a linha: a MIGO pega as OPs até o último chassi, pinta amarelo ou verde e começa desligado',async t=>{
 const f=await fixture(t),line=await lineFixture(f),features=['migo-sim','migo-post'];
 const {token}=await f.pair(2),poll=async()=>(await (await stockUpdaterAgentRoute(f.req('/api/stock-updater/agent/poll',{features},{Authorization:'Bearer '+token}),f.db,line.coois)).json()).job;
 await poll();
 assert.equal((await line.post({action:'line',enabled:true})).status,409,'não liga antes de ler a linha');
 assert.deepEqual((await line.get('MIGO')).orders,[],'desligado, só entra OP amarela');
 const seen=await line.get('LINE&fresh=1');
 assert.equal(seen.snapshot.boms[0].last.op,lineOps[2],'último chassi que entrou');
 assert.deepEqual(seen.orders.map(order=>[order.op,order.depot]),[[lineOps[0],'7000'],[lineOps[1],'7000'],[lineOps[2],'7000']]);
 assert.equal((await line.post({action:'start',depot:'MIGO',post:true})).status,409,'ler a linha não põe nada na fila');
 assert.equal((await line.post({action:'line',enabled:true})).status,200);
 await storage.updateOpStatus(f.db,'consumo:bc12-line',lineOps[0],'complete');
 assert.deepEqual((await line.get('MIGO')).orders.map(order=>[order.op,order.line]),[[lineOps[1],true],[lineOps[2],true]],'concluída sai da fila');

 assert.equal((await line.post({action:'start',depot:'MIGO',post:true})).status,202);
 const job=await poll(),item=(n,material,state,consumed)=>({line:n,material,description:'X',proposed:4,consumed,unit:'PCS',state});
 assert.deepEqual(job.migo,[{op:lineOps[1],depot:'7000'},{op:lineOps[2],depot:'7000'}]);
 await f.native('complete',{id:job.id,rows:[{op:lineOps[1],status:'posted',document:'4900000001',lines:[item(1,'10000001-00','ok',4),item(2,'10000002-00','ok',4)]},{op:lineOps[2],status:'posted',document:'4900000002',lines:[item(1,'10000001-00','ok',4),item(2,'10000002-00','deficit',0)]}]},token);
 const {statuses}=await storage.listOpStatuses(f.db,'consumo:bc12-line');
 assert.equal(statuses[lineOps[1]].status,'complete','nada em falta: verde');
 assert.equal(statuses[lineOps[2]].status,'waiting','faltou material: amarela');
 assert.equal(statuses[lineOps[3]],undefined,'chassi que não entrou fica como está');
 await line.post({action:'cancel'});
 assert.deepEqual((await line.get('MIGO')).orders.map(order=>[order.op,!!order.line]),[[lineOps[2],false]],'volta pela marca amarela até completar');
 assert.equal((await line.post({action:'line',enabled:false})).status,200);
 assert.equal((await (await line.post({action:'cancel'})).json()).line.enabled,false);
});

test('situação automática: segue os dados, respeita o que a equipe decidiu e não lança nada na MIGO sozinha',async t=>{
 const f=await fixture(t),line=await lineFixture(f),id='consumo:bc12-line',{applyOpAuto,withAuto}=require(temp+'/worker/op-auto.cjs'),{saveMigoOpen}=require(temp+'/worker/migo-open.cjs');
 const [first,second,third]=lineOps,go=(op,status,reason='MB51: 9 materiais já consumidos')=>({op,status,reason}),apply=async(...changes)=>(await applyOpAuto(f.db,id,changes)).applied.map(change=>change.op);
 const listed=async()=>(await withAuto(f.db,id,await storage.listOpStatuses(f.db,id))).statuses,queue=async()=>{const {orders,held}=await line.get('MIGO');return [orders.map(order=>order.op),held.map(order=>order.op)];};
 assert.deepEqual(await apply(go(first,'waiting'),go(second,'waiting'),go('19000000000','waiting'),go(first,'complete')),[first,second],'OP de outra BOM e repetida ficam de fora');
 assert.deepEqual([(await listed())[first].status,(await listed())[first].auto],['waiting','MB51: 9 materiais já consumidos']);
 assert.deepEqual(await queue(),[[],[first,second]],'amarela só do robô não vai para o registro no SAP');
 // A pedido, uma OP dessas pode ser registrada; e a marca da equipe põe na fila.
 assert.deepEqual((await migoOrders(f.db,{only:first})).orders.map(order=>order.op),[first]);
 await storage.updateOpStatus(f.db,id,second,'waiting');assert.equal((await listed())[second].auto,undefined);assert.deepEqual(await queue(),[[second],[first]]);
 // Com "seguir a linha" ligado, vale o chassi na linha.
 await line.get('LINE&fresh=1');await line.post({action:'line',enabled:true});assert.deepEqual(await queue(),[[first,second,third],[]]);await line.post({action:'line',enabled:false});
 // Reabriu para Não iniciada: os dados pintam de novo. Só o lançamento solto, que a equipe já desfez, não volta.
 await storage.updateOpStatus(f.db,id,first,'not_started');assert.deepEqual(await apply({...go(first,'waiting'),weak:true}),[]);assert.deepEqual(await apply(go(first,'waiting')),[first]);
 const done=go(first,'complete','MB51: os 2 materiais da BOM foram consumidos');
 assert.deepEqual(await apply(done),[first]);assert.deepEqual(await apply(go(first,'waiting')),[],'sem uma leitura nova do SAP, o verde fica');
 await storage.updateOpStatus(f.db,id,first,'waiting');assert.deepEqual(await apply(done),[],'verde que a equipe desfez não volta');
 // A MIGO ainda pede uma peça que não está na BOM do site: não conclui.
 await saveMigoOpen(f.db,id,{[second]:{items:[{material:'10000099-00',description:'',unit:'PCS',depot:'7000',missing:1,reason:'Sem saldo',inBom:false}]}},'2026-12-23T10:00:00Z');
 assert.deepEqual(await apply(go(second,'complete')),[]);
 await storage.updateOpStatus(f.db,id,second,'not_started');assert.deepEqual((await applyOpAuto(f.db,id,[go(second,'complete')])).applied,[{op:second,status:'waiting',reason:'A MIGO ainda pede 1 peça fora da BOM do site'}],'falta peça: amarela');
 await saveMigoOpen(f.db,id,{[second]:{items:[{material:'10000001-00',description:'',unit:'PCS',depot:'7000',missing:1,reason:'Sem saldo',inBom:true}]}},'2026-12-23T10:00:00Z');
 assert.deepEqual(await apply(go(second,'complete')),[second],'item da BOM quem decide é a MB51, mais nova');
 for(const bad of [[],[{op:'1',status:'waiting',reason:''}],[go(third,'not_started')],'x'])await assert.rejects(applyOpAuto(f.db,id,bad),/inválida/);
 // Pela rota: só ADM, e a resposta já traz o motivo.
 const call=(body,extra={})=>handler.fetch(f.req('/api/op-status?id='+encodeURIComponent(id),body,extra),line.env);
 assert.equal((await call({id,auto:[go(third,'waiting')]})).status,403,'consulta não muda a situação');
});

test('quais OPs consumir: normal, 10, 20, 30 ou todas de BC12 e BC10, sem gastar a vez com OP que só espera saldo',async t=>{
 const f=await fixture(t),line=await lineFixture(f),{saveMigoOpen}=require(temp+'/worker/migo-open.cjs'),features=['migo-sim','migo-post'];
 const many=(from,count)=>Array.from({length:count},(_,i)=>String(from+i)),bc12=many(19000005001,120),bc10=many(19000006001,15);
 const add=(id,name,ops)=>storage.save(f.db,{id,name,revision:'9000',source:'Teste',ops,version:'new',rows:[{id:'1',material:'10000001-00',description:'Peça',unit:'PCS',classification:'C',required:1,consumption:Object.fromEntries(ops.map(op=>[op,0]))}]});
 await add('consumo:x12','BC12S02',bc12);await add('consumo:x10','BC10S01',bc10);await add('consumo:x22','BC22S02',['19000007001']);
 const {token}=await f.pair(2),poll=async()=>(await (await stockUpdaterAgentRoute(f.req('/api/stock-updater/agent/poll',{features},{Authorization:'Bearer '+token}),f.db,line.coois)).json()).job;await poll();
 const choose=async scope=>{const response=await line.post({action:'migo-scope',scope});assert.equal(response.status,200,await response.clone().text());return (await response.json()).migoScope;},plan=()=>line.get('MIGO');
 assert.equal((await (await f.api()).json()).migoScope,'yellow');assert.equal((await plan()).orders.length,0,'nada muda sem escolher');
 for(const bad of ['tudo',15,undefined])assert.equal((await line.post({action:'migo-scope',scope:bad})).status,400);

 // Normal: lê o BOM × VIN sozinho e vai só até o último chassi.
 assert.equal(await choose('line'),'line');assert.deepEqual((await plan()).orders.map(order=>order.op),lineOps.slice(0,3));
 // 10: a linha primeiro, depois as próximas pelo número, alternando os depósitos. Concluída e BC22 não entram.
 await storage.updateOpStatus(f.db,'consumo:x12',bc12[0],'complete');assert.equal(await choose(10),10);
 let next=await plan();assert.equal(next.open,lineOps.length+119+15);
 assert.deepEqual(next.orders.map(order=>order.op),[lineOps[0],bc10[0],lineOps[1],bc10[1],lineOps[2],bc10[2],bc12[1],bc10[3],bc12[2],bc10[4]]);
 assert.deepEqual(next.orders.filter(order=>!order.extra).map(order=>order.op),lineOps.slice(0,3),'só as três estão na linha');
 for(const size of [20,30]){await choose(size);assert.equal((await plan()).orders.length,size);}

 // Só falta peça e o depósito, lido depois, continua sem ela: a vez passa para a próxima.
 const stock=(quantity,job)=>storage.save(f.db,{id:'7001',name:'7001',revision:'',source:'SAP',stockOrigin:'sap-agent',stockJobId:job,version:quantity===1?'seed':undefined,rows:[{id:'2',material:'10000001-00',description:'Peça',center:'BR02',depot:'7001',unit:'PCS',quantity,value:0}]});
 const waiting=(op,missing,at='2026-01-01T00:00:00.000Z')=>saveMigoOpen(f.db,'consumo:x10',{[op]:{items:[{material:'10000001-00',description:'',unit:'PCS',depot:'7001',missing,reason:'Sem saldo',inBom:true}]}},at);
 await choose(10);await stock(1,'j1');await waiting(bc10[0],2);await waiting(bc10[1],1);await waiting(bc10[2],2,'2999-01-01T00:00:00.000Z');
 next=await plan();assert.equal(next.idle,1);assert.ok(!next.orders.some(order=>order.op===bc10[0]),'faltam 2 e há 1');
 assert.ok([bc10[1],bc10[2]].every(op=>next.orders.some(order=>order.op===op)),'com saldo, ou sem leitura mais nova, tenta de novo');assert.equal(next.orders.length,10);

 // Todas: em partes de até 100 (limite do conector), com registro; MB51 inclui todas.
 assert.equal(await choose('all'),'all');next=await plan();assert.equal(next.orders.length,next.open-1);
 assert.equal((await line.post({action:'start',depot:'MIGO',post:true})).status,202);
 const first=await poll();assert.equal(first.migo.length,100);assert.equal(first.post,true);
 const item=state=>({line:1,material:'10000001-00',description:'X',proposed:1,consumed:state==='ok'?1:0,unit:'PCS',state}),byOp=op=>op===bc10[1]?{op,status:'error',message:'Ordem encerrada',lines:[]}:op===bc10[2]?{op,status:'empty',lines:[]}:{op,status:'posted',document:'4900000001',lines:[item(op===bc12[1]?'deficit':'ok')]};
 await f.native('complete',{id:first.id,rows:first.migo.map(order=>byOp(order.op))},token);
 const second=await poll();assert.equal(second.depot,'MIGO');assert.equal(first.migo.length+second.migo.length,next.orders.length);
 assert.ok(!JSON.stringify(await (await f.api()).json()).includes('"dataset"'),'a tela não recebe a lista interna');
 // Sem confirmação do SAP na segunda parte: nada mais é registrado.
 await f.native('complete',{id:second.id,rows:[{op:second.migo[0].op,status:'uncertain',message:'?',lines:[]}]},token);
 assert.notEqual((await poll())?.depot,'MIGO');assert.ok((await (await f.api()).json()).migoHold);
 const {statuses}=await storage.listOpStatuses(f.db,'consumo:x12');assert.deepEqual([statuses[bc12[1]].status,statuses[bc12[2]].status],['waiting','complete']);
 const after=(await plan()).orders.map(order=>order.op);assert.ok(!after.includes(bc10[1])&&!after.includes(bc10[2]),'com erro ou vazia: tenta de novo só amanhã');
 assert.equal(await choose('yellow'),'yellow');assert.deepEqual((await plan()).orders.map(order=>order.op),[bc12[1]],'de volta às amarelas');
});

test('CO11N: confere antes de registrar, uma vez por OP, só OP da BOM, e trava sem confirmação',async t=>{
 const f=await fixture(t),line=await lineFixture(f),{token}=await f.pair(2);
 const poll=async(features=['migo-sim','migo-post','co11n'])=>(await (await f.native('poll',{features},token)).json()).job;
 const start=(op,post)=>line.post({action:'start',depot:'CO11N',op,post}),finish=(id,row)=>f.native('complete',{id,rows:[row]},token);
 await poll(['migo-sim','migo-post']);
 assert.equal((await start(lineOps[0],false)).status,409,'conector antigo');
 await poll();
 assert.equal((await start('19000007777',false)).status,400,'OP fora das BOMs');
 assert.equal((await start(lineOps[0],true)).status,409,'registrar sem conferir');
 await line.get('LINE&fresh=1');
 assert.deepEqual((await line.get('CO11N')).orders.map(order=>order.op),[lineOps[1],lineOps[0]],'só chassi que saiu da linha');

 assert.equal((await start(lineOps[0],false)).status,202);
 const check=await poll();
 assert.deepEqual([check.depot,check.post,check.co11n],['CO11N',false,{op:lineOps[0]}]);
 assert.equal((await finish(check.id,{op:lineOps[1],status:'ready'})).status,400,'resultado de outra OP');
 assert.equal((await finish(check.id,{op:lineOps[0],status:'ready',message:'Quantidade boa 1.',fields:[{name:'AFRUD-LMNGA',label:'Qtd.',value:'1'}]})).status,200);
 assert.equal((await start(lineOps[1],true)).status,409,'a conferência vale só para a mesma OP');
 assert.equal((await start(lineOps[0],true)).status,202);
 const save=await poll();assert.equal(save.post,true);
 await finish(save.id,{op:lineOps[0],status:'posted',message:'Confirmação gravada',fields:[]});
 assert.equal((await start(lineOps[0],true)).status,409,'nunca aponta duas vezes');assert.equal((await start(lineOps[0],false)).status,409);
 let state=await line.get('CO11N');
 assert.deepEqual([state.log[0].status,state.orders.map(order=>order.op)],['posted',[lineOps[1]]]);

 await start(lineOps[1],false);await finish((await poll()).id,{op:lineOps[1],status:'ready'});
 await start(lineOps[1],true);await finish((await poll()).id,{op:lineOps[1],status:'uncertain',message:'Sem resposta'});
 const status=await (await f.api()).json();
 assert.match(status.migoHold.message,/CO11N da OP 19000009002/);assert.equal(status.job.status,'complete');
 await start(lineOps[1],false);await finish((await poll()).id,{op:lineOps[1],status:'ready'});
 assert.equal((await start(lineOps[1],true)).status,409,'travado até liberar');
 await line.post({action:'migo-release'});
 assert.equal((await start(lineOps[1],true)).status,202);
 await f.native('fail',{id:(await poll()).id,error:'A janela foi fechada',started:true},token);
 assert.ok((await (await f.api()).json()).migoHold,'queda no meio do apontamento também trava');
});

test('CO11N no conector: só grava em co11n-post, com OP na tela, quantidade 1 e a mensagem do SAP',()=>{
 const js=CONNECTOR_FILES['connector.js'],vbs=CONNECTOR_FILES['worker.vbs'];
 assert.match(js,/request\.post===true\?"co11n-post":"co11n-sim"/);assert.match(js,/if\(co11n&&\(!request\.co11n\|\|!\/\^\\d\{8,16\}\$\/\.test/);
 const part=vbs.slice(vbs.indexOf('Sub RunCo11n'),vbs.indexOf('MIGO · CONSUMO'));
 assert.equal((part.match(/button\.press/g)||[]).length,1);
 const press=part.indexOf('button.press');
 for(const guard of ['If shown <> op Then','If Not re.Test(shown) Then','If Not post Then Exit Sub','CheckCancel'])assert.ok(part.indexOf(guard)>0&&part.indexOf(guard)<press,guard);
 assert.ok(!/AFRUD-LMNGA"\)\.Text = /.test(part)&&(part.match(/\.Text = /g)||[]).length===1,'só digita a OP');
});

test('MB51 depois da MIGO: lê as OPs do BOM × OP e guarda a leitura das que já foram concluídas',async t=>{
 const f=await fixture(t),line=await lineFixture(f),{token}=await f.pair(2),poll=async()=>(await (await f.native('poll',{features:['migo-sim','migo-post']},token)).json()).job;
 const id='consumo:bc12-line',move=(op,doc)=>['2026-12-22',doc,1,'BR02','7000',op,'10000001-00','Peça',-4,'PCS','261'];
 const until=async depot=>{let job=await poll();while(job&&job.depot!==depot){await f.native('complete',{id:job.id,rows:matrix(job.depot)},token);job=await poll();}return job;};
 await poll();
 await storage.updateOpStatus(f.db,id,lineOps[0],'waiting');
 await line.post({action:'start',depot:'MIGO',post:true});
 const migo=await until('MIGO');
 await f.native('complete',{id:migo.id,rows:[{op:lineOps[0],status:'posted',document:'4900000001',lines:[{line:1,material:'10000001-00',description:'X',proposed:4,consumed:4,unit:'PCS',state:'ok'}]}]},token);
 const first=await until('MB51');
 assert.deepEqual([...first.orders].sort(),lineOps,'todas as OPs do BOM × OP, sem depender de lista importada');
 assert.equal((await f.native('complete',{id:first.id,rows:[mb51Head,move(lineOps[0],'4900000001')]},token)).status,200);
 assert.equal(await until('nada'),null);
 // Agora a OP 1 está concluída e fica fora da consulta seguinte.
 await line.post({action:'start',depot:'MB51'});
 const second=await until('MB51');assert.deepEqual(second.orders,lineOps.slice(1));
 assert.equal((await f.native('complete',{id:second.id,rows:[mb51Head,move(lineOps[3],'4900000009')]},token)).status,200);
 const saved=await storage.read(f.db,'sap:mb51');
 assert.deepEqual([...saved.ops].sort(),lineOps);
 assert.deepEqual(saved.rows.map(row=>row.Ordem).sort(),[lineOps[0],lineOps[3]],'o consumo da concluída não some do BOM × OP');
});

test('respostas para o Windows só têm ASCII e dizem o charset: o WinHTTP não quebra os acentos',async t=>{
 const f=await fixture(t),{token}=await f.pair(2);
 await f.native('poll',{features:['email']},token);
 await f.api({action:'start',depot:'7000'});
 const bad=await f.native('fail',{id:'outro',error:'Não é a sessão'},token);
 for(const res of [bad,await f.native('nada',{},token)]){
  assert.equal(res.headers.get('content-type'),'application/json; charset=utf-8');
  const text=await res.text();assert.ok(/\\u00[c-f]/.test(text),text);
  // Lido como Windows-1252, como fazia o WinHTTP, o texto continua certo.
  assert.match(JSON.parse(Buffer.from(text,'utf8').toString('latin1')).error,/[ãçéíó]/);
 }
});

const PNG='iVBORw0KGgo=',XLSX='UEsDBAo=',emailTab=n=>`00000000-0000-4000-8000-00000000000${n}`;
/** Duas BOMs com OP amarela, robô conectado e e-mail ligado: devolve os atalhos do fluxo. */
async function emailFixture(t){
 t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-23T09:00:00-03:00')});
 const f=await fixture(t),boms=[['consumo:a-bc12','BC12S01','1447','19000009011'],['consumo:b-bc10','BC10S01','9100','19000009021'],['consumo:c-verde','BC22S02','1363','19000009031']];
 for(const [id,name,revision,op] of boms){
  await storage.save(f.db,{id,name,revision,source:'Teste',ops:[op],version:'new',rows:[{id:'1',material:'10000001-00',description:'Peça',unit:'PCS',classification:'C',required:4,consumption:{[op]:0}}]});
  await storage.updateOpStatus(f.db,id,op,name==='BC22S02'?'complete':'waiting');
 }
 const {token}=await f.pair(2),full=['migo-sim','migo-post','email','email-files','inbox','estorno'];
 const raw=async(features=full)=>(await f.native('poll',{features},token)).json(),poll=async features=>(await raw(features)).job,status=async()=>(await f.api()).json();
 const request=async()=>(await stockUpdaterRoute(f.req('/api/stock-updater?report=ROUND'),f.db,admin)).json();
 // "Atualizar tudo": MB51 e depósitos; a rodada termina com o pedido para o portal.
 async function round(broken=[]){
  await poll();
  assert.equal((await f.api({action:'start-all'})).status,202);const seen=[];
  for(let job=await poll();job;job=await poll()){seen.push(job.depot);
   if(broken.includes(job.depot))await f.native('fail',{id:job.id,error:'SAP não respondeu'},token);
   else await f.native('complete',{id:job.id,rows:job.depot==='MB51'?[mb51Head,['2026-12-22','4900000001',1,'BR02','7000',boms[0][3],'10000001-00','Peça',-4,'PCS','261']]:matrix(job.depot)},token);}
  return seen;
 }
 const mail=(id,dataset,data={})=>f.api({action:'email-queue',id,tab:emailTab(1),dataset,subject:'Acompanhamento das OPs · 1447',html:'<p>Peça em falta</p><img src="cid:grafico-status@wbyd">',files:[{name:'status.png',cid:'grafico-status@wbyd',data:PNG},{name:'Materiais a enviar BC12S01 1447.xlsx',data:XLSX}],to:'warehouse@byd.com; pcp@byd.com',cc:'chefe@byd.com',...data});
 const done=(id,data={})=>f.api({action:'round-done',id,tab:emailTab(1),failed:[],unread:[],recheck:[],waiting:0,complete:0,...data}),claim=(id,n=1)=>f.api({action:'round-claim',id,tab:emailTab(n)});
 // Relógio do teste: a rotina do dia depende da hora de Brasília (UTC−3).
 const at=iso=>t.mock.timers.setTime(Date.parse(iso));
 async function sendAll(){const sent=[];for(let job=await poll();job;job=await poll()){assert.equal(job.depot,'EMAIL');sent.push(job.email);await f.native('complete',{id:job.id,rows:[{note:''}]},token);}return sent;}
 await poll();
 return {...f,boms,token,raw,poll,status,request,round,mail,done,claim,sendAll,at};
}
test('e-mail do BOM × OP: uma vez por dia, no fim da rodada, com as pessoas do BOM × OP e anexos',async t=>{
 const f=await emailFixture(t);
 assert.equal((await f.api({action:'email',enabled:true,to:'',cc:''})).status,400,'ligar sem destinatário');
 assert.equal((await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:'fora@exemplo.com'})).status,422,'endereço de fora pede confirmação');
 assert.equal((await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:'',hour:24})).status,400);
 // Desligado: a rodada ainda pede a situação das OPs, sem e-mail.
 await f.round();let {request}=await f.request();assert.equal(request.claimed,false);
 let taken=await (await f.claim(request.id)).json();assert.equal(taken.mail,false);assert.deepEqual(taken.boms.map(bom=>bom.name),['BC10S01 9100','BC12S01 1447'],'BOM toda concluída não é relida');
 assert.equal((await f.done(request.id,{waiting:3,complete:1})).status,200);
 let now=await f.status();assert.deepEqual([now.statusRound.waiting,now.statusRound.complete,now.email],[3,1,undefined]);assert.equal((await f.request()).request,null);

 assert.equal((await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:'',hour:10})).status,200);
 await f.round();({request}=await f.request());assert.equal((await (await f.claim(request.id)).json()).mail,false,'antes da hora escolhida');await f.done(request.id);
 f.at('2026-12-23T10:05:00-03:00');assert.deepEqual(await f.round(),['MB51','7000','7001','2000','1500']);
 ({request}=await f.request());assert.equal((await f.status()).email.waiting,true);
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,409,'precisa reservar a rodada');
 taken=await (await f.claim(request.id)).json();assert.deepEqual([taken.mail,taken.boms.map(bom=>bom.sent)],[true,[false,false]]);
 assert.equal((await f.claim(request.id,2)).status,409,'a segunda aba não repete');
 for(const bad of [{to:''},{to:'fora@exemplo.com'},{files:[{name:'x.exe',data:PNG}]},{files:[{name:'../x.png',data:PNG}]},{files:[{name:'x.png',data:XLSX}]},{html:''},{dataset:'consumo:nenhuma'}])
  assert.ok([400,409,422].includes((await f.mail(request.id,'consumo:a-bc12',bad)).status),JSON.stringify(bad));
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,202);
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,409,'uma vez por BOM');
 assert.equal((await f.mail(request.id,'consumo:b-bc10')).status,202);
 assert.equal((await f.done(request.id,{recheck:['19000009031','19000000000']})).status,200);
 const sent=await f.sendAll();
 assert.equal(sent.length,2);assert.deepEqual([sent[0].self,sent[0].to,sent[0].cc],[false,['warehouse@byd.com','pcp@byd.com'],['chefe@byd.com']]);
 assert.match(sent[0].html,/Peça em falta/);assert.deepEqual(sent[0].files,[{name:'status.png',cid:'grafico-status@wbyd',data:PNG},{name:'Materiais a enviar BC12S01 1447.xlsx',data:XLSX}]);
 now=await f.status();
 assert.deepEqual(now.email.to,['warehouse@byd.com','pcp@byd.com'],'a lista do BOM × OP passa a ser a do automático');assert.equal(now.email.sentToday,true);
 assert.match(now.email.last.message,/^2 e-mails enviados \(BC12S01 1447, BC10S01 9100\)\.$/);assert.ok(!/"days"|"tab"|warehouse@byd.com.*warehouse@byd.com/.test(JSON.stringify(now)));
 assert.equal((await f.db.prepare('SELECT COUNT(*) total FROM email_parcels').first()).total,0,'nada fica guardado depois do envio');

 // Outra rodada no mesmo dia: a situação das OPs roda, o e-mail não.
 f.at('2026-12-23T16:00:00-03:00');await f.round();({request}=await f.request());taken=await (await f.claim(request.id)).json();
 assert.deepEqual(taken.boms.map(bom=>bom.sent),[true,true]);assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,409,'já saiu hoje');
 await f.done(request.id);assert.equal(await f.poll(),null);assert.match((await f.status()).email.last.message,/^2 e-mails enviados/,'o resultado do dia continua na tela');
 // No dia seguinte sai de novo, mesmo sem mudança. O conector fica ligado durante a noite.
 for(const at of ['2026-12-23T23:00:00-03:00','2026-12-24T06:00:00-03:00']){f.at(at);await f.raw();}
 f.at('2026-12-24T09:59:00-03:00');await f.round();({request}=await f.request());assert.equal((await (await f.claim(request.id)).json()).mail,false);await f.done(request.id,{recheck:['19000009031','19000000000']});
 f.at('2026-12-24T10:30:00-03:00');await f.round();({request}=await f.request());assert.deepEqual((await (await f.claim(request.id)).json()).boms.map(bom=>bom.sent),[false,false]);
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,202);await f.done(request.id,{recheck:['19000009031','19000000000']});assert.equal((await f.sendAll()).length,1);
 await f.api({action:'start-all'});assert.deepEqual([...(await f.poll()).orders].sort(),['19000009011','19000009021','19000009031'],'a concluída com item em aberto volta para a MB51; OP desconhecida não entra');
});

test('verde com falta: o robô relê a OP no SAP, volta para amarela só em BOM em produção, a MIGO espera a equipe e a equipe pode fechar de novo',async t=>{
 const f=await emailFixture(t),id='consumo:a-bc12',op='19000009011',other='consumo:c-verde',{REOPENED}=await import('../lib/op-auto-status.ts');
 const reason=REOPENED+', mas faltam 3 materiais na MB51',{withAuto,applyOpAuto}=require(temp+'/worker/op-auto.cjs'),{askRecheck,reopenRule}=require(temp+'/worker/stock-updater.cjs');
 const post=async(dataset,order,readAt,check=[],auto=[{op:order,status:'waiting',reason}])=>{const result=await applyOpAuto(f.db,dataset,auto,{check,readAt,rule:()=>reopenRule(f.db,dataset)});if(result.recheck.length)await askRecheck(f.db,result.recheck);return [result.applied.map(change=>change.status),result.recheck];};
 const status=async(dataset,order)=>(await withAuto(f.db,dataset,await storage.listOpStatuses(f.db,dataset))).statuses[order],readAt=async()=>(await f.db.prepare('SELECT payload FROM stock_updater_state').first().then(row=>JSON.parse(row.payload))).mb51Read?.at;
 await f.api({action:'email-bom',dataset:id,on:true});await storage.updateOpStatus(f.db,id,op,'complete');
 // A leitura que está na tela pode ser velha: primeiro pede a OP na próxima MB51.
 assert.deepEqual(await post(id,op,''),[[],[op]]);assert.equal((await status(id,op)).status,'complete');
 f.at('2026-12-23T09:05:00-03:00');await f.poll();await f.api({action:'start-all'});const job=await f.poll();assert.ok(job.orders.includes(op),'a concluída entra na MB51');
 await f.native('complete',{id:job.id,rows:[mb51Head,['2026-12-22','4900000001',1,'BR02','7000',op,'10000001-00','Peça',-1,'PCS','261']]},f.token);
 for(let next=await f.poll();next;next=await f.poll())await f.native('complete',{id:next.id,rows:matrix(next.depot)},f.token);
 const at=await readAt();assert.deepEqual(await post(id,op,'2026-12-01T00:00:00Z'),[[],[]],'aba com a MB51 antiga não decide');
 assert.deepEqual(await post(id,op,at),[['waiting'],[]]);assert.deepEqual([(await status(id,op)).status,(await status(id,op)).auto],['waiting',reason]);
 // Nem "Todas" lança nela: espera a marca da equipe, ou o pedido daquela OP.
 for(const scope of [undefined,'all',10]){const plan=await migoOrders(f.db,{scope});assert.ok(!plan.orders.some(order=>order.op===op),String(scope));assert.deepEqual(plan.held.filter(order=>order.reopened).map(order=>order.op),[op]);}
 assert.deepEqual((await migoOrders(f.db,{only:op})).orders.map(order=>order.op),[op]);
 f.at('2026-12-23T09:05:30-03:00');await storage.updateOpStatus(f.db,id,op,'waiting');assert.ok((await migoOrders(f.db)).orders.some(order=>order.op===op),'a equipe marcou: entra');
 // O robô reabriu e a equipe fechou de novo: fica verde, sem pedir outra leitura.
 await storage.updateOpStatus(f.db,id,op,'complete');f.at('2026-12-23T09:06:00-03:00');assert.deepEqual(await post(id,op,at,[op]),[[],[]]);
 // BOM fora de produção: o robô não tira o verde nem pede para reler.
 assert.deepEqual(await post(other,'19000009031',at),[[],[]]);assert.deepEqual(await post(other,'19000009031',at,['19000009031'],[]),[[],[]]);
 await f.api({action:'email-bom',dataset:other,on:true});assert.deepEqual(await post(other,'19000009031',at,['19000009031'],[]),[[],['19000009031']],'verde sem prova vai para a leitura');
 // Pela rota do ADM, com a mesma regra, e a OP pedida entra na próxima MB51.
 const env={DB:f.db,PORTAL_PASSWORD:'senha-de-teste-longa',SESSION_SECRET:'x'.repeat(40),ASSETS:{fetch:async()=>new Response('')}};
 const login=await handler.fetch(new Request(origin+'/auth/login',{method:'POST',redirect:'manual',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD})}),env),Cookie=login.headers.get('set-cookie').split(';')[0];
 const call=body=>handler.fetch(f.req('/api/op-status?id='+encodeURIComponent(other),{id:other,...body},{Cookie}),env);
 const answer=await call({auto:[],check:['19000009031'],readAt:at});assert.equal(answer.status,200,await answer.clone().text());assert.deepEqual([(await answer.json()).recheck,(await call({auto:[]})).status],[1,400]);
 await f.poll();await f.api({action:'start-all'});assert.ok((await f.poll()).orders.includes('19000009031'));
});

test('conferência das OPs: compara a COOIS com cada BOM e diz por que cada OP fica fora da MIGO; a reaberta só entra com a liberação do ADM',async t=>{
 const f=await emailFixture(t),id='consumo:a-bc12',open='19000009011',{applyOpAuto}=require(temp+'/worker/op-auto.cjs'),{REOPENED}=await import('../lib/op-auto-status.ts'),{migoOrders:plan}=require(temp+'/worker/stock-updater.cjs');
 const head=['Ordem','Texto breve material','Status do usuário','Status do sistema','Versão de produção'],line=(op,version,user='REL',system='LIB CONF')=>[op,'CHASSIS ELECTRIC BUS BC12S01',user,system,version];
 let fail=false;const coois=async()=>fail?new Response(JSON.stringify({error:'Sem acesso à planilha.'}),{status:502}):new Response(JSON.stringify({valueRanges:[{values:[head,line(open,1447),line(open,1447),line('19000009019',1447),line('19000009018',1447,'LOCK','ENTE CONF')]}]}),{headers:{'X-Source-Format':'sheets-api'}});
 const get=async()=>(await stockUpdaterRoute(f.req('/api/stock-updater?report=AUDIT'),f.db,admin,coois)).json(),why=async()=>Object.fromEntries((await get()).orders.map(order=>[order.op,order.reason]));
 assert.equal((await stockUpdaterRoute(f.req('/api/stock-updater?report=AUDIT'),f.db,{role:'viewer',via:'password'},coois)).status,403);
 let audit=await get(),bom=audit.boms.find(entry=>entry.dataset===id);assert.deepEqual([audit.coois,bom.coois,bom.missing,bom.missingClosed,bom.equal],[{error:'',lines:4,orders:3},3,['19000009019'],['19000009018'],false]);
 // Cada modo explica a fila que ele mesmo monta.
 await storage.updateOpStatus(f.db,id,open,'waiting');assert.equal((await why())[open],'next');
 await storage.updateOpStatus(f.db,id,open,'not_started');assert.equal((await why())[open],'not-marked');
 await f.api({action:'migo-scope',scope:'all'});assert.equal((await why())[open],'next');
 await storage.updateOpStatus(f.db,id,open,'complete');assert.equal((await why())[open],'complete');
 // Reaberta pela conferência: fica de fora até o ADM liberar, e a liberação vale só nos modos por quantidade.
 f.at('2026-12-23T09:10:00-03:00');const at=new Date().toISOString();await applyOpAuto(f.db,id,[{op:open,status:'waiting',reason:REOPENED+', mas falta 1 material na MB51'}],{readAt:at,rule:async()=>({production:true,read:{at,orders:[open]}})});
 assert.equal((await why())[open],'reopened');assert.equal((await f.api({action:'migo-reopened',on:'sim'})).status,400);
 assert.equal((await f.api({action:'migo-reopened',on:true})).status,200);assert.equal((await f.status()).migoReopened,true);assert.equal((await why())[open],'next');
 const queue=async()=>(await (await stockUpdaterRoute(f.req('/api/stock-updater?report=MIGO'),f.db,admin)).json()).orders.map(order=>order.op);assert.ok((await queue()).includes(open),'a fila é a mesma da conferência');
 await f.api({action:'migo-scope',scope:'yellow'});assert.equal((await why())[open],'robot-only');assert.ok(!(await queue()).includes(open));
 await f.api({action:'migo-reopened',on:false});assert.equal((await f.status()).migoReopened,undefined);
 // Sem itens na MIGO há pouco: diz quando tenta de novo. Sem planilha, o motivo continua aparecendo.
 const trace=new Map(),skip={[open]:new Date().toISOString()};await storage.updateOpStatus(f.db,id,open,'not_started');await plan(f.db,{scope:'all',skip,trace});assert.equal(trace.get(open).reason,'recent');assert.ok(Date.parse(trace.get(open).until)>Date.now());
 // Último resultado de cada OP, só das rodadas que registraram.
 const save=(name,when,post,status,message)=>f.db.prepare('INSERT INTO migo_simulations(id,created_at,payload) VALUES(?,?,?)').bind(name,when,JSON.stringify({id:name,createdAt:when,post,results:[{op:open,status,message,lines:[]}]})).run();
 await save('r1','2026-12-23T10:00:00.000Z',true,'posted','ok');await save('r2','2026-12-23T11:00:00.000Z',true,'empty','Sem itens.');await save('r3','2026-12-23T11:30:00.000Z',false,'checked','Simulação');
 assert.deepEqual((await get()).orders.find(order=>order.op===open).last,{at:'2026-12-23T11:00:00.000Z',status:'empty',message:'Sem itens.'});
 fail=true;audit=await get();assert.deepEqual([audit.coois.error,audit.boms],['Sem acesso à planilha.',[]]);assert.ok(audit.orders.length>2);
});

test('MB51 enviada em arquivo: guarda separada da do robô, entra no BOM × OP e só tira o verde da OP que veio inteira',async t=>{
 const f=await emailFixture(t),id='consumo:a-bc12',op='19000009011',other='19000009021',{packMovements,unpackMovements}=await import('../lib/mb51-file.ts'),{REOPENED}=await import('../lib/op-auto-status.ts');
 const {withAuto,applyOpAuto}=require(temp+'/worker/op-auto.cjs'),{askRecheck,reopenRule}=require(temp+'/worker/stock-updater.cjs');
 const state=async()=>JSON.parse((await f.db.prepare('SELECT payload FROM stock_updater_state').first()).payload);
 const move=(order,item,quantity)=>({Ordem:order,Material:'10000001-00',Quantidade:quantity,'Tipo de movimento':'261',Centro:'BR02','Data de lançamento':'2026-12-23','Doc.material':'4900000009','Item doc.material':item}),parts=await packMovements([move(op,1,-1),move(other,2,-4)]);
 const send=data=>f.api({action:'mb51-file',at:new Date().toISOString(),parts,rows:2,orders:[op],version:'new',...data});
 assert.equal((await f.api({action:'mb51-file',at:new Date().toISOString(),parts,rows:2,orders:[op],version:'new'},{role:'viewer',via:'password'})).status,403);
 for(const bad of [{at:'ontem'},{at:'1999-01-01T00:00:00Z'},{parts:[]},{parts:['<script>']},{parts:['A'.repeat(80_001)]},{parts:Array(101).fill('QUJD')},{rows:0},{rows:1.5},{rows:9e9},{version:null}])assert.equal((await send(bad)).status,400,JSON.stringify(bad).slice(0,60));
 // Verde que a tela não provou: com a OP inteira no arquivo, e mais novo que a marcação, ela volta.
 await f.api({action:'email-bom',dataset:id,on:true});await storage.updateOpStatus(f.db,id,op,'complete');await askRecheck(f.db,[op,other]);
 const reason=REOPENED+', mas falta 1 material na MB51',post=async(options)=>{const result=await applyOpAuto(f.db,id,[{op,status:'waiting',reason}],{...options,rule:()=>reopenRule(f.db,id)});return [result.applied.length,result.recheck];};
 f.at('2026-12-23T10:00:00-03:00');const at=new Date().toISOString();
 assert.equal((await send({orders:[]})).status,200);assert.deepEqual(await post({fileAt:at}),[0,[op]],'veio incompleta: só pede a leitura');
 const file=await storage.read(f.db,'sap:mb51-arquivo');assert.equal((await send({})).status,400,'outra aba enviou antes: não grava por cima');
 f.at('2026-12-23T10:01:00-03:00');const later=new Date().toISOString();assert.deepEqual(await (await send({version:file.version,orders:[op,'19000000000']})).json(),{ok:true,readAt:later,orders:1},'OP que não é do site fica de fora');
 assert.deepEqual([(await state()).recheck,(await state()).mb51Read],[[other],undefined],'sai da fila de releitura, e a leitura do robô não muda');
 assert.deepEqual(await post({fileAt:at}),[0,[]],'aba com o arquivo anterior não decide');assert.deepEqual(await post({readAt:later}),[0,[]]);
 assert.deepEqual(await post({fileAt:later}),[1,[]]);assert.equal((await withAuto(f.db,id,await storage.listOpStatuses(f.db,id))).statuses[op].status,'waiting');
 // Sem o robô e sem a planilha, o BOM × OP lê só o arquivo; a rota devolve a leitura compactada.
 const env={DB:f.db,PORTAL_PASSWORD:'senha-de-teste-longa',SESSION_SECRET:'x'.repeat(40),ASSETS:{fetch:async()=>new Response('')}};
 const login=await handler.fetch(new Request(origin+'/auth/login',{method:'POST',redirect:'manual',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.PORTAL_PASSWORD})}),env),Cookie=login.headers.get('set-cookie').split(';')[0];
 const get=url=>handler.fetch(f.req(url,undefined,{Cookie}),env),answer=await get('/api/automatic?id=consumo:arquivo&source=arquivo');
 assert.deepEqual([answer.headers.get('X-Source-Format'),answer.headers.get('X-Source-Read-At')],['portal-mb51-gz',later]);assert.deepEqual((await unpackMovements((await answer.json()).parts,[other])).map(row=>[row.Ordem,row.Quantidade]),[[other,-4]]);
 assert.ok((await (await get('/api/op-status?id='+encodeURIComponent(id))).json()).mb51At>=later,'o BOM × OP aberto relê sozinho');
 const real=globalThis.fetch;t.after(()=>{globalThis.fetch=real;});
 globalThis.fetch=async url=>String(url).includes('source=arquivo')?get(String(url)):Response.json({error:'Fora do ar.'},{status:502});
 require(temp+'/lib/automatic-client.cjs').clearAutomaticCache();const joined=await readAutomatic(await storage.read(f.db,id));assert.equal(joined.rows[0].consumption[op],1);assert.deepEqual(joined.mb51Sources.map(source=>[source.label,source.readAt]),[['Arquivo enviado',later]]);
 globalThis.fetch=real;
 // Arquivo mais velho entra depois: soma, mas a hora mostrada continua a do mais novo.
 assert.equal((await send({version:(await storage.read(f.db,'sap:mb51-arquivo')).version,at:'2026-12-20T10:00:00Z'})).status,200);assert.equal((await storage.read(f.db,'sap:mb51-arquivo')).readAt,later);
 f.at('2026-12-23T10:05:00-03:00');await send({version:(await storage.read(f.db,'sap:mb51-arquivo')).version,at:'2027-05-01T00:00:00Z'});assert.equal((await state()).mb51File.at,new Date().toISOString(),'relógio adiantado não vale');
});

test('e-mail do dia depois da MB51 enviada: sai sem rodada no SAP, espera o robô ou a hora e nunca repete no mesmo dia',async t=>{
 const f=await emailFixture(t),ask=async()=>(await f.api({action:'email-after-file'})).json(),held=async()=>(await f.status()).email?.held;
 assert.equal((await f.api({action:'email-after-file'},{role:'viewer',via:'password'})).status,403);
 assert.deepEqual(await ask(),{mail:'off',hour:7});assert.equal((await f.request()).request,null);
 await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:'',hour:10});
 // Antes da hora escolhida: fica guardado e o próprio robô começa quando ela chega.
 assert.deepEqual(await ask(),{mail:'hour',hour:10});assert.equal(await held(),true);assert.equal(await f.poll(),null);assert.equal((await f.request()).request,null);
 f.at('2026-12-23T10:00:30-03:00');await f.poll();let {request}=await f.request();assert.ok(request);assert.equal(await held(),undefined);
 let taken=await (await f.claim(request.id)).json();assert.deepEqual([taken.mail,taken.extra,taken.to,taken.boms.map(bom=>[bom.name,bom.sent])],[true,[],['pcp@byd.com'],[['BC10S01 9100',false],['BC12S01 1447',false]]]);
 await f.mail(request.id,'consumo:a-bc12');await f.done(request.id);assert.equal((await f.sendAll()).length,1);
 // Só a BOM que faltou continua na fila do dia. Com o robô fechado, sai quando ele abrir, sem nenhum pedido ao SAP.
 f.at('2026-12-23T10:30:00-03:00');assert.deepEqual(await ask(),{mail:'offline',hour:10});assert.equal((await f.request()).request,null);
 assert.equal(await f.poll(),null);({request}=await f.request());assert.ok(request,'abriu o robô');taken=await (await f.claim(request.id)).json();assert.deepEqual(taken.boms.filter(bom=>!bom.sent).map(bom=>bom.name),['BC10S01 9100']);
 assert.deepEqual(await ask(),{mail:'busy',hour:10},'a rodada de e-mails ainda está aberta');
 await f.mail(request.id,'consumo:b-bc10');await f.done(request.id);assert.equal((await f.sendAll()).length,1);
 f.at('2026-12-23T10:31:00-03:00');await f.poll();({request}=await f.request());if(request){taken=await (await f.claim(request.id)).json();assert.ok(taken.boms.every(bom=>bom.sent),'nada repetido');await f.done(request.id);}
 assert.deepEqual(await ask(),{mail:'sent',hour:10});assert.equal(await f.poll(),null);
 // Pedido de ontem não vale hoje: os dados já são velhos. Com tudo pronto, começa na hora.
 // O robô fica ligado e bate ponto; a conexão dele vence sozinha se ele parar.
 const awake=async until=>{for(let time=Date.now()+5*3600_000;time<Date.parse(until);time+=5*3600_000){f.at(new Date(time).toISOString());await f.raw();}f.at(until);await f.raw();};
 await awake('2026-12-24T09:00:00-03:00');assert.equal((await ask()).mail,'hour');await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:'',hour:23});
 await awake('2026-12-24T22:00:00-03:00');assert.equal(await held(),true);await awake('2026-12-25T11:00:00-03:00');await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:'',hour:10});await f.raw();assert.equal((await f.request()).request,null);assert.equal(await held(),undefined);
 assert.equal((await ask()).mail,'started');assert.ok((await f.request()).request);
});

test('MIGO guiada: a mesma fila do robô, sem a espera de 24 horas, e a OP feita à mão sai até a MB51 seguinte',async t=>{
 const f=await emailFixture(t),id='consumo:a-bc12',open='19000009011';
 const guide=async()=>(await stockUpdaterRoute(f.req('/api/stock-updater?report=GUIDE'),f.db,admin)).json(),robot=async()=>(await (await stockUpdaterRoute(f.req('/api/stock-updater?report=MIGO'),f.db,admin)).json()).orders.map(order=>order.op);
 assert.equal((await stockUpdaterRoute(f.req('/api/stock-updater?report=GUIDE'),f.db,{role:'viewer',via:'password'})).status,403);
 await storage.updateOpStatus(f.db,id,open,'waiting');await f.api({action:'migo-scope',scope:'all'});
 const first=await guide();assert.deepEqual(first.orders.map(order=>order.op),await robot());
 const mine=first.orders.find(order=>order.op===open);assert.deepEqual([mine.depot,mine.dataset,Object.keys(mine).sort()],['7000',id,['bom','dataset','depot','op']]);assert.deepEqual(first.done,[]);
 for(const body of [{op:'1; DROP',on:true},{op:open},{on:true}])assert.equal((await f.api({action:'migo-done',...body})).status,400);
 assert.equal((await f.api({action:'migo-done',op:open,on:true})).status,200);
 assert.deepEqual((await guide()).done.map(item=>item.op),[open]);assert.ok((await guide()).orders.some(order=>order.op===open),'continua na fila: quem esconde é a tela');
 assert.ok((await robot()).includes(open),'a marca não muda a fila do robô');
 assert.equal((await f.api({action:'migo-done',op:open,on:false})).status,200);assert.deepEqual((await guide()).done,[]);
 // A marca vence quando uma MB51 mais nova lê aquela OP, e só ela; ou depois de uma semana.
 await f.api({action:'migo-done',op:open,on:true});
 f.at('2026-12-23T10:00:00-03:00');await f.round(['MB51']);assert.deepEqual((await guide()).done.map(item=>item.op),[open],'MB51 com erro não conta');
 f.at('2026-12-23T11:00:00-03:00');await f.round();assert.deepEqual((await guide()).done,[],'a leitura nova manda');
 await f.api({action:'migo-done',op:'19000009099',on:true});f.at('2026-12-23T12:00:00-03:00');await f.round();assert.deepEqual((await guide()).done.map(item=>item.op),['19000009099'],'MB51 que não leu a OP não apaga a marca');
 f.at('2026-12-31T12:00:01-03:00');assert.deepEqual((await guide()).done,[]);
});

test('conferir todas as OPs agora: roda sem o Windows, sem e-mail e sem consumo extra',async t=>{
 const f=await emailFixture(t);await f.api({action:'extra-settings',enabled:true});await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:''});
 assert.equal((await f.api({action:'status-now'})).status,202);assert.equal((await f.api({action:'status-now'})).status,409);
 const {request}=await f.request(),taken=await (await f.claim(request.id)).json();assert.deepEqual([taken.mail,taken.extra,taken.boms.map(bom=>bom.name)],[false,[],['BC10S01 9100','BC12S01 1447']]);
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,409,'só confere');assert.equal((await f.done(request.id,{waiting:4})).status,200);
 const now=await f.status();assert.deepEqual([now.statusRound.waiting,now.email.sentToday,now.email.last],[4,false,undefined]);
});

test('BOMs em produção: o ADM escolhe quem recebe o e-mail, com tudo concluído não sai e dá para mandar as que faltam',async t=>{
 const f=await emailFixture(t),lists=async()=>(await stockUpdaterRoute(f.req('/api/stock-updater?report=EMAIL&list=1'),f.db,admin)).json(),on=async()=>Object.fromEntries((await lists()).production.map(bom=>[bom.name,bom.on]));
 assert.deepEqual(await on(),{'BC10S01 9100':true,'BC12S01 1447':true,'BC22S02 1363':false},'sem escolha: as que têm OP em aberto, menos o BC22');
 await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:''});
 for(const bad of [{dataset:'consumo:nenhuma',on:true},{dataset:'consumo:a-bc12',on:'sim'}])assert.ok([400,404].includes((await f.api({action:'email-bom',...bad})).status));
 // BC10 com a OP já concluída: nem marcada recebe, e a tela diz o motivo.
 await storage.updateOpStatus(f.db,'consumo:b-bc10','19000009021','complete');assert.equal((await on())['BC10S01 9100'],false,'toda concluída e sem escolha fica fora');
 assert.equal((await f.api({action:'email-bom',dataset:'consumo:b-bc10',on:true})).status,200);assert.equal((await f.api({action:'email-bom',dataset:'consumo:a-bc12',on:false})).status,200);
 assert.deepEqual(await on(),{'BC10S01 9100':true,'BC12S01 1447':false,'BC22S02 1363':false});
 await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:'',hour:8});assert.equal((await on())['BC10S01 9100'],true,'salvar os destinatários não apaga a escolha');
 await f.round();let {request}=await f.request(),taken=await (await f.claim(request.id)).json();
 assert.deepEqual(taken.boms.map(bom=>[bom.name,bom.sent]),[['BC10S01 9100',false],['BC12S01 1447',true]],'a desmarcada só tem a situação das OPs relida');
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,409,'fora de produção não sai nem por aba antiga');
 const refused=await f.mail(request.id,'consumo:b-bc10');assert.equal(refused.status,409);assert.match((await refused.json()).error,/Todas as OPs desta BOM estão concluídas/,'nem por aba antiga');
 await f.done(request.id,{finished:['BC10S01 9100']});assert.deepEqual(await f.sendAll(),[]);assert.deepEqual([(await f.status()).email.last.status,(await f.status()).email.last.message],['skipped','Nenhum e-mail para enviar hoje. Todas as OPs concluídas, sem e-mail: BC10S01 9100.']);
 assert.equal((await f.api({action:'email-now'})).status,409,'nada para mandar');assert.equal((await (await f.api({action:'email-after-file'})).json()).mail,'finished');
 // Nem abre o site sozinho, nem acusa falha quando ninguém monta.
 await f.round();f.at('2026-12-23T09:05:00-03:00');assert.equal((await f.raw()).openPortal,undefined);f.at('2026-12-23T14:00:00-03:00');await f.raw();assert.equal((await f.status()).email.last.status,'skipped');
 // Uma OP voltou a ficar em aberto: o e-mail volta.
 await storage.updateOpStatus(f.db,'consumo:b-bc10','19000009021','waiting');await f.api({action:'email-now'});({request}=await f.request());await f.claim(request.id);
 assert.equal((await f.mail(request.id,'consumo:b-bc10')).status,202);await f.done(request.id,{empty:['BC12S02 9000']});assert.deepEqual((await f.sendAll()).map(mail=>mail.subject).length,1);
 assert.equal((await f.api({action:'email-now'})).status,409,'nada falta');
 // Marcou outra BOM no mesmo dia: o botão pede só o e-mail, sem consumo extra e sem repetir o que já saiu.
 await f.api({action:'email-bom',dataset:'consumo:c-verde',on:true});assert.equal((await f.api({action:'email-now'})).status,409,'marcada, mas concluída');
 await storage.updateOpStatus(f.db,'consumo:c-verde','19000009031','waiting');await f.api({action:'extra-settings',enabled:true});
 assert.equal((await f.api({action:'email-now'})).status,202);assert.equal((await f.api({action:'email-now'})).status,409,'um pedido por vez');
 ({request}=await f.request());taken=await (await f.claim(request.id)).json();
 assert.deepEqual([taken.mail,taken.extra],[true,[]]);assert.deepEqual(taken.boms.filter(bom=>!bom.sent).map(bom=>bom.name),['BC22S02 1363']);
 assert.equal((await f.mail(request.id,'consumo:c-verde')).status,202);await f.done(request.id);assert.equal((await f.sendAll()).length,1);
 assert.deepEqual((await lists()).production.map(bom=>bom.sent),[true,false,true]);assert.match((await f.status()).email.last.message,/^1 e-mail enviado \(BC22S02 1363\)\.$/);
});

test('e-mail do BOM × OP: falha no SAP não segura os depósitos, e o que não saiu tenta de novo na rodada seguinte',async t=>{
 const f=await emailFixture(t);await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:''});
 assert.deepEqual(await f.round(['MB51','7001']),['MB51','7000','7001','2000','1500'],'a MB51 falhou e os depósitos seguiram');
 const {request}=await f.request();await f.claim(request.id);
 await f.mail(request.id,'consumo:a-bc12');await f.mail(request.id,'consumo:b-bc10');await f.done(request.id,{failed:['BC99 (MB51 vazia)'],unread:['BC99 (MB51 vazia)']});
 assert.match((await f.status()).email.last.message,/Não montado: BC99 \(MB51 vazia\)/);assert.deepEqual((await f.status()).statusRound.failed,['BC99 (MB51 vazia)']);
 const job=await f.poll();await f.native('fail',{id:job.id,error:'Outlook fechado'},f.token);
 assert.equal(await f.poll(),null,'sem Outlook, o resto também não sai');
 assert.match((await f.status()).email.last.message,/^Outlook fechado\. Não enviados: BC12S01 1447, BC10S01 9100\.$/);
 await f.round();const again=(await f.request()).request;assert.deepEqual((await (await f.claim(again.id)).json()).boms.map(bom=>bom.sent),[false,false],'os dois voltam na próxima rodada');
});

test('fim da rodada: sem portal aberto o conector abre uma vez só para o e-mail do dia, a reserva parada é liberada e o pedido vence',async t=>{
 const f=await emailFixture(t);await f.round();f.at('2026-12-23T09:05:00-03:00');
 assert.equal((await f.raw()).openPortal,undefined,'só pela situação das OPs não abre janela');
 await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:''});await f.round();const {request}=await f.request();
 assert.equal((await f.raw()).openPortal,undefined,'espera um minuto por uma aba');
 f.at('2026-12-23T09:07:00-03:00');assert.equal((await f.raw()).openPortal,true);assert.equal((await f.raw()).openPortal,undefined,'uma vez por rodada');
 assert.equal((await f.claim(request.id)).status,200);assert.equal((await f.claim(request.id,2)).status,409);
 f.at('2026-12-23T09:12:30-03:00');assert.equal((await f.claim(request.id,2)).status,200,'a aba que parou perde a reserva');
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,409);
 f.at('2026-12-23T13:00:00-03:00');await f.raw();
 const now=await f.status();assert.equal(now.email.waiting,false);assert.match(now.email.last.message,/não estava aberto/);
 const old=await (await stockUpdaterRoute(f.req('/api/stock-updater?report=EMAIL'),f.db,admin)).json();assert.equal(old.request,null,'aba na versão anterior não pega a rodada');
});

test('e-mail de teste: só para quem está logado no Outlook, sem mexer na rodada, e exige o conector novo',async t=>{
 const f=await emailFixture(t);await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:''});
 const trial=()=>f.mail(undefined,'consumo:c-verde',{test:true});
 await f.poll(['migo-post','email']);assert.equal((await trial()).status,409,'conector antigo não leva anexos');
 await f.poll();assert.equal((await trial()).status,202);assert.equal((await trial()).status,409);
 const job=await f.poll();assert.deepEqual([job.email.self,job.email.to,job.email.cc,job.email.files.length],[true,[],[],2]);assert.match(job.email.subject,/^\[Teste\] /);
 await f.native('complete',{id:job.id,rows:[{note:''}]},f.token);
 const now=await f.status();assert.equal(now.email.last,undefined);assert.deepEqual(now.email.to,['pcp@byd.com']);
 const {boms}=await (await stockUpdaterRoute(f.req('/api/stock-updater?report=EMAIL&list=1'),f.db,admin)).json();assert.equal(boms.length,3,'a prévia vale para toda BOM com OP marcada');
});

test('conector: anexos do e-mail são só PNG e XLSX, decodificados numa pasta própria e apagados no fim',()=>{
 const js=CONNECTOR_FILES['connector.js'],vbs=CONNECTOR_FILES['worker.vbs'];
 assert.match(js,/\\\.\(png\|xlsx\)\$/);assert.match(js,/removeExtra\(job\.extra,job\.extraDir\)/);
 const part=vbs.slice(vbs.indexOf('Sub OutlookFiles'),vbs.indexOf('Sub OutlookRecipient'));
 assert.match(part,/0x3712001F", CStr\(part\(2\)\)/);assert.match(part,/bin\.base64/);assert.ok(vbs.indexOf('OutlookFiles mail')<vbs.indexOf('mail.Send'));
});

// CHECK BOMS · consumo extra: BOM × MB51, e-mails do Outlook e estorno 262. Tudo fictício.
const extraFeatures={features:['migo-sim','migo-post','email','email-files','co11n','inbox','estorno']};
const inbox=(materials=[],data={})=>[{scanned:1200,unread:0,partial:false,materials,...data}];
const aboutPart=material=>({material,count:1,mails:[{subject:'RES: retrabalho',from:'Pessoa Teste',at:'20/12/2026 10:00',text:'o material saiu a mais'}]});
async function extraFixture(t){
 const f=await emailFixture(t),dataset='consumo:a-bc12',op=f.boms.find(bom=>bom[0]===dataset)[3];
 const poll=async()=>(await (await f.native('poll',extraFeatures,f.token)).json()).job;
 const answer=(job,rows)=>f.native('complete',{id:job.id,rows},f.token);
 const item=(material,data={})=>({dataset,bom:'BC12S01 1447',op,material,description:'Peça',unit:'PCS',required:10,inBom:true,consumed:143,extra:133,documents:[],depot:'7000',...data});
 const report=async()=>(await (await stockUpdaterRoute(new Request(origin+'/api/stock-updater?report=EXTRA'),f.db,admin)).json());
 const state=async()=>Object.fromEntries((await report()).run.items.map(entry=>[entry.material,entry.state]));
 const key=material=>op+'|'+material;
 await f.round();
 return {...f,dataset,op,poll,answer,item,report,state,key};
}
test('consumo extra pela lista: procura no e-mail, só estorna com o seu clique e guarda o documento',async t=>{
 const f=await extraFixture(t);await f.poll();
 const whole={documents:[{document:'4900000777',year:'2026',item:'3',quantity:133,depot:'7000'}]};
 for(const bad of [{op:'19000000000'},{extra:200},{depot:'70'},{material:'<b>'},{documents:[{...whole.documents[0],quantity:5}]}])assert.equal((await f.api({action:'extra-start',items:[f.item('99000001-00',bad)]})).status,400,JSON.stringify(bad));
 const started=await f.api({action:'extra-start',items:[f.item('99000001-00',whole),f.item('99000002-00'),f.item('99000003-00',{block:'O consumo saiu de depósitos diferentes.'})]});
 assert.equal(started.status,202,await started.clone().text());
 let job=await f.poll();
 assert.deepEqual([job.depot,job.inbox],['INBOX',{days:90,materials:['99000001-00','99000002-00']}],'Só o que o robô pode resolver vai para o Outlook');
 assert.equal((await f.answer(job,inbox([aboutPart('99000009-00')]))).status,400,'Material que não foi pedido');
 await f.answer(job,inbox([aboutPart('99000002-00')]));
 assert.deepEqual(await f.state(),{'99000001-00':'clear','99000002-00':'mail','99000003-00':'blocked'});
 assert.equal(await f.poll(),null,'Pela lista nada vai ao SAP sem clique');
 const {run}=await f.report();assert.equal(run.items[1].mails[0].subject,'RES: retrabalho');
 assert.equal((await f.api({action:'extra-settings',enabled:true,outside:false})).status,409,'Automático só depois do primeiro documento');
 assert.equal((await f.api({action:'extra-reverse',run:run.id,keys:[f.key('99000003-00')],post:true})).status,409,'Linha travada');
 // Simular não vira estornado, mesmo se o Windows disser que gravou.
 assert.equal((await f.api({action:'extra-reverse',run:run.id,keys:[f.key('99000001-00')],post:false})).status,202);
 job=await f.poll();assert.equal(job.post,false);await f.answer(job,[{n:1,status:'checked',document:'',message:'O.K.'}]);
 assert.equal((await f.state())['99000001-00'],'checked');
 assert.equal((await f.api({action:'extra-reverse',run:run.id,keys:[f.key('99000001-00'),f.key('99000002-00')],post:true})).status,202);
 job=await f.poll();
 assert.deepEqual(job.estorno,[{n:1,mode:'D',op:f.op,material:'99000001-00',quantity:133,depot:'7000',document:'4900000777',year:'2026',item:'3'},{n:2,mode:'Q',op:f.op,material:'99000002-00',quantity:133,depot:'7000',document:'',year:'',item:''}]);
 await f.answer(job,[{n:1,status:'posted',document:'4900000900',message:'O.K.'},{n:2,status:'error',document:'',message:'Não achei o material.'}]);
 assert.deepEqual(await f.state(),{'99000001-00':'reversed','99000002-00':'error','99000003-00':'blocked'});
 const after=await f.report();assert.equal(after.run.items[0].document,'4900000900');assert.deepEqual(after.reversed,[f.key('99000001-00')]);
 assert.ok((await f.status()).extraProvenAt);
 assert.equal((await f.api({action:'extra-reverse',run:run.id,keys:[f.key('99000001-00')],post:true})).status,409,'Nunca estorna duas vezes');
 // Mesma MB51 de antes do estorno: a linha aparece como estornada, sem nova busca.
 await f.api({action:'extra-start',items:[f.item('99000001-00',whole)]});assert.deepEqual(await f.state(),{'99000001-00':'reversed'});
 // A MIGO recebe o material como "não consumir de novo".
 const plan=await migoOrders(f.db);if(plan.orders.some(order=>order.op===f.op)){await f.api({action:'start',depot:'MIGO',op:f.op});job=await f.poll();assert.deepEqual(job.migo[0].skip,['99000001-00']);}
 else assert.fail('A OP do teste precisa estar na fila da MIGO');
});
test('consumo extra: e-mail não lido por inteiro, MB51 velha ou OP não relida nunca viram estorno',async t=>{
 const f=await extraFixture(t);await f.poll();
 await f.api({action:'extra-start',items:[f.item('99000001-00')]});let job=await f.poll();
 await f.answer(job,inbox([],{partial:true}));
 let {run}=await f.report();assert.equal(run.items[0].state,'waiting');assert.match(run.note,/não chegou até o fim.*Nada foi estornado/);
 assert.equal((await f.api({action:'extra-reverse',run:run.id,keys:[f.key('99000001-00')],post:true})).status,409);
 await f.api({action:'extra-start',items:[f.item('99000001-00')]});job=await f.poll();await f.answer(job,inbox([],{unread:900}));
 assert.match((await f.report()).run.note,/não deixou ler 900 de 1200/);
 await f.api({action:'extra-start',items:[f.item('99000001-00')]});job=await f.poll();await f.native('fail',{id:job.id,error:'Não consegui abrir o Outlook.'},f.token);
 assert.match((await f.report()).run.note,/não foram lidos.*Outlook/);
 const other=f.boms.flatMap(bom=>bom.slice(3).flat()).find(value=>/^\d{8,}$/.test(value)&&value!==f.op&&!f.boms.some(bom=>bom[3]===value));
 if(other){const done=f.boms.find(bom=>bom.slice(3).flat().includes(other));await f.api({action:'extra-start',items:[f.item('99000001-00',{dataset:done[0],op:other})]});assert.equal((await f.report()).run.items[0].state,'blocked');}
 f.at('2026-12-23T20:00:00-03:00');await f.poll();
 const stale=await f.api({action:'extra-start',items:[f.item('99000001-00')]});assert.equal(stale.status,409);assert.match((await stale.json()).error,/mais de 3 horas/);
});
test('consumo extra automático: estorna sozinho só sem e-mail e na BOM, respeita o limite, a recusa e a falta de confirmação',async t=>{
 const f=await extraFixture(t);await f.poll();
 // Primeiro documento, pela lista, libera o automático.
 await f.api({action:'extra-start',items:[f.item('99000001-00')]});await f.answer(await f.poll(),inbox());
 let {run}=await f.report();await f.api({action:'extra-reverse',run:run.id,keys:[f.key('99000001-00')],post:true});await f.answer(await f.poll(),[{n:1,status:'posted',document:'4900000900',message:''}]);
 assert.equal((await f.api({action:'extra-settings',enabled:true,outside:false})).status,200);
 const auto=async items=>{await f.poll();await f.round();const {request}=await f.request(),taken=await (await f.claim(request.id)).json();assert.ok(taken.extra.some(bom=>bom.dataset===f.dataset));
  assert.equal((await f.api({action:'extra-start',id:request.id,tab:emailTab(2),items})).status,409,'Só a aba que pegou a rodada');
  assert.equal((await f.api({action:'extra-start',id:request.id,tab:emailTab(1),items})).status,202);await f.done(request.id);};
 f.at('2026-12-23T09:05:00-03:00');
 await auto([f.item('99000001-00'),f.item('99000002-00'),f.item('99000003-00'),f.item('99000004-00',{inBom:false,required:0,extra:143,documents:[{document:'4900000778',year:'2026',item:'1',quantity:143,depot:'7000'}]})]);
 await f.answer(await f.poll(),inbox([aboutPart('99000003-00')]));
 assert.deepEqual(await f.state(),{'99000001-00':'again','99000002-00':'queued','99000003-00':'mail','99000004-00':'clear'},'O que voltou, tem e-mail ou está fora da BOM espera você');
 let job=await f.poll();assert.deepEqual([job.depot,job.post,job.estorno.map(line=>line.material)],['ESTORNO',true,['99000002-00']]);
 await f.answer(job,[{n:1,status:'error',document:'',message:'OP encerrada.'}]);
 // O SAP recusou: não insiste a cada hora.
 f.at('2026-12-23T10:00:00-03:00');await auto([f.item('99000002-00')]);assert.equal(await f.poll(),null);assert.equal((await f.report()).run.items[0].message,'OP encerrada.');
 // Muitos de uma vez: cara de BOM errada, espera você.
 const many=Array.from({length:41},(_,index)=>f.item('9901'+String(index).padStart(4,'0')+'-00'));
 await auto(many);await f.answer(await f.poll(),inbox());assert.equal(await f.poll(),null);assert.match((await f.report()).run.note,/41 itens de uma vez/);
 // Sem confirmação do SAP: trava tudo, inclusive a MIGO.
 await auto([f.item('99000005-00')]);await f.answer(await f.poll(),inbox());job=await f.poll();
 await f.native('fail',{id:job.id,error:'O SAP parou.',started:true},f.token);
 assert.equal((await f.state())['99000005-00'],'uncertain');assert.match((await f.status()).migoHold.message,/SAP parou/);
 await auto([f.item('99000006-00')]);await f.answer(await f.poll(),inbox());assert.equal(await f.poll(),null);assert.match((await f.report()).run.note,/sem confirmação/);
});
test('consumo extra: a BOM passou a pedir mais, então a MIGO volta a poder consumir o material',async t=>{
 const f=await extraFixture(t);await f.poll();
 await f.api({action:'extra-start',items:[f.item('99000001-00')]});await f.answer(await f.poll(),inbox());
 const {run}=await f.report();await f.api({action:'extra-reverse',run:run.id,keys:[f.key('99000001-00')],post:true});await f.answer(await f.poll(),[{n:1,status:'posted',document:'4900000900',message:''}]);
 await f.api({action:'extra-start',items:[],short:[f.key('99000001-00')]});assert.equal((await f.report()).reversed.length,1,'A MB51 ainda é a de antes do estorno');
 f.at('2026-12-23T09:30:00-03:00');await f.poll();await f.round();await f.poll();
 await f.api({action:'extra-start',items:[],short:[f.key('99000001-00')]});assert.deepEqual((await f.report()).reversed,[]);
});
test('consumo extra no conector: Outlook só para leitura, e o estorno exige 262 na linha e um único ponto de registro',()=>{
 const js=CONNECTOR_FILES['connector.js'],vbs=CONNECTOR_FILES['worker.vbs'];
 const scan=vbs.slice(vbs.indexOf('Sub ScanInbox'),vbs.indexOf("' Gráficos no corpo"));
 assert.doesNotMatch(scan,/\.(Send|Delete|Move|Save|Copy|Reply|Forward|Display|SaveAsFile|UnRead)\b/i,'Nada altera a caixa de entrada');
 assert.equal((vbs.match(/button\.press/g)||[]).length,(vbs.replace(/\r/g,'').match(/button\.press/g)||[]).length);
 const reverse=vbs.slice(vbs.indexOf('MIGO · ESTORNO DE CONSUMO EXTRA'));
 assert.doesNotMatch(reverse,/registrar", "lançar|\.press\b/,'Quem grava é o MigoPost');
 assert.match(reverse,/If shown <> "262" Then MigoStop/);
 assert.match(vbs.slice(vbs.indexOf('Function MigoPost'),vbs.indexOf('Sub Journal')),/estorno-post[\s\S]*MigoTicked\(\) <> 1[\s\S]*ReverseMovement/);
 assert.ok(js.includes('if(email||inbox)start("");else autoLogin('),'Ler e-mail não passa pelo login do SAP');
});

/** Janela do conector fora do Windows: arquivos, relógio, processos e site de mentira. */
function openConnector(job,{mode,disk=[],open=false}={}){
 const js=CONNECTOR_FILES['connector.js'];
  const files=new Map(),nodes={},timers=[],posts=[],runs=[];let clock=1e12,sent=false;
  const node=id=>nodes[id]||={value:id==='host'?'32':'',innerText:'',className:'',disabled:false};
  const path=value=>String(value).toLowerCase(),fs={FileExists:name=>/sap-(login|queda)\.(xml|vbs|ps1)$|testar-sap\.vbs$/i.test(name)||files.has(path(name)),FolderExists:()=>true,GetFolder:folder=>({Files:disk.filter(file=>file.Path.startsWith(folder+'\\'))}),CreateFolder(){},DeleteFolder(){},GetParentFolderName:()=>'C:\\robo',
   DeleteFile:name=>files.delete(path(name)),CreateTextFile:name=>({Write:text=>files.set(path(name),text),Close(){}}),OpenTextFile:name=>({ReadAll:()=>files.get(path(name)),Close(){}})};
  const shell={ExpandEnvironmentStrings:text=>text.replace('%LOCALAPPDATA%','C:\\local').replace('%SystemRoot%','C:\\win').replace('%USERPROFILE%','C:\\user'),Environment:()=>Object.assign(()=>{},{Remove(){}}),Run:()=>0,
   Exec:command=>{const run={command,Status:0,killed:false,Terminate(){this.killed=true;this.Status=1;},StdOut:{ReadAll:()=>'a'.repeat(64)}};runs.push(run);return run;}};
  files.set('c:\\local\\wbyd-atualizar-saldos\\site-token.dat','x');if(mode)files.set('c:\\local\\wbyd-atualizar-saldos\\modo-arquivos.txt','1');if(open)files.set('c:\\local\\wbyd-atualizar-saldos\\abrir-sap.txt','1');
  const save=(name,size=5000,ago=10)=>disk.push({Name:name,Path:'C:\\user\\Downloads\\'+name,Size:size,DateLastModified:clock-ago*1000}),core={exports:{}};new Function('module',CONNECTOR_FILES['core.js'])(core);
  class Enumerator{constructor(list){this.list=list;this.at=0;}atEnd(){return this.at>=this.list.length;}moveNext(){this.at++;}item(){return this.list[this.at];}}
  const clipboard=[];
  class ActiveXObject{constructor(name){if(name==='Scripting.FileSystemObject')return fs;if(name==='WScript.Shell')return shell;this.Status=200;}SetTimeouts(){}Option(){}SetRequestHeader(){}
   Open(method,url){this.url=url;}Send(text){const data=JSON.parse(text);posts.push([this.url.split('/').pop(),data]);this.ResponseText=JSON.stringify(/poll$/.test(this.url)&&!sent?(sent=true,{job:Array.isArray(job)?job.shift():job}):{ok:true});}}
  class FakeDate extends Date{constructor(...args){super(...(args.length?args:[clock]));}static now(){return clock;}}
  // http.Option(6)=false e env(chave)=valor só existem no JScript do Windows.
  const source=js.replace('http.Option(6)=false;','').replace(/env\(key\)=vars\[key\];/,';');
  const window={resizeTo(){},focus(){},T800Core:core.exports,clipboardData:{setData:(type,text)=>clipboard.push(text)}};new Function('window','document','location','ActiveXObject','setInterval','clearInterval','setTimeout','Date','Enumerator',source)(window,{getElementById:node},{pathname:'/C:/robo/Atualizar-Saldos.hta'},ActiveXObject,
   (fn,every)=>{const timer={fn,every,next:clock+every,on:true};timers.push(timer);return timer;},timer=>{if(timer)timer.on=false;},fn=>fn(),FakeDate,Enumerator);
  const tick=seconds=>{for(let i=0;i<seconds;i++){clock+=1000;for(const timer of timers)if(timer.on&&clock>=timer.next){timer.next=clock+timer.every;timer.fn();}}};
  const write=(name,text)=>files.set('c:\\local\\wbyd-atualizar-saldos\\sap-login.'+name,text);
  return {tick,write,posts,save,clipboard,nodes,files,request:run=>{const text=files.get(path(run.command.match(/"([^"]+\.req)"/)[1])),out=Object.fromEntries(text.split('\r\n').map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1)]));return out;},finish:(run,result)=>{const text=files.get(path(run.command.match(/"([^"]+\.req)"/)[1]));files.set(path(text.match(/^output=(.+)$/m)[1].trim()),JSON.stringify(result));run.Status=1;},runs,next:()=>{sent=false;},window,status:()=>node('status').innerText,logins:()=>runs.filter(run=>/sap-login\.vbs/.test(run.command)),workers:()=>runs.filter(run=>/worker\.vbs/.test(run.command)),failed:()=>posts.filter(([action])=>action==='fail').map(([,data])=>data.error)};
 }

test('conector: o login do SAP roda por fora, mostra a etapa, desiste quando trava e não repete o que o SAP recusou',async()=>{
 const login=CONNECTOR_FILES['sap-login.vbs'],job={id:'11111111-2222-3333-4444-555555555555',depot:'MB51',plant:'BR02',orders:['19000009011']};
 const open=()=>openConnector(job,{open:true});
 // Caminho normal: mostra a etapa, avisa o site, não pega outro pedido e só então consulta.
 const good=open();assert.equal(good.logins().length,1);assert.equal(good.workers().length,0);
 good.write('status','Abrindo o SAP Logon');good.tick(25);assert.equal(good.status(),'Abrindo o SAP Logon...');
 assert.deepEqual(good.posts.filter(([action])=>action==='progress').map(([,data])=>data.message),['SAP: Abrindo o SAP Logon...']);assert.equal(good.posts.filter(([action])=>action==='poll').length,1,'um pedido por vez');
 good.write('result','0|Login no SAP feito.');good.logins()[0].Status=1;good.tick(1);assert.equal(good.workers().length,1);assert.deepEqual(good.failed(),[]);
 // SAP parado esperando um clique: a janela segue viva e o robô desiste em 4 minutos.
 const stuck=open();stuck.write('status','Abrindo a conexão TESTE');stuck.tick(239);assert.equal(stuck.failed().length,0);stuck.tick(3);
 assert.equal(stuck.logins()[0].killed,true);assert.match(stuck.failed()[0],/nao terminou de entrar em 4 minutos \(etapa: Abrindo a conexão TESTE\)/);assert.equal(stuck.workers().length,0);stuck.tick(30);assert.ok(stuck.posts.filter(([action])=>action==='poll').length>1,'volta a atender o site');
 // Recusa do SAP e script que morreu sem resposta: o motivo chega ao site.
 const refused=open();refused.write('result','1|O SAP recusou o login: senha');refused.logins()[0].Status=1;refused.tick(1);assert.deepEqual(refused.failed(),['O SAP recusou o login: senha']);
 const dead=open();dead.write('status','Esperando o SAP entrar');dead.tick(2);dead.logins()[0].Status=1;dead.tick(1);assert.match(dead.failed()[0],/parou sem dizer o motivo \(etapa: Esperando o SAP entrar\)/);
 // Falhou: por 10 minutos o próximo pedido só confere se alguém entrou à mão, sem abrir outra tela.
 const again=open();again.write('result','1|O SAP abriu outra janela');again.logins()[0].Status=1;again.next();again.tick(11);
 assert.equal(again.logins().length,2);assert.match(again.logins()[1].command,/ \/conferir$/);again.write('result','1|Nenhuma sessão do SAP logada.');again.logins()[1].Status=1;again.next();again.tick(11);
 assert.deepEqual(again.failed(),['O SAP abriu outra janela','O SAP abriu outra janela']);again.write('result','0|Sessão SAP já aberta.');again.logins()[2].Status=1;again.tick(1);assert.equal(again.workers().length,1,'entrou à mão: volta a trabalhar');
 const later=open();later.write('result','1|Falhou');later.logins()[0].Status=1;later.tick(601);later.next();later.tick(11);assert.doesNotMatch(later.logins()[1].command,/conferir/);
 const closed=open();closed.window.onbeforeunload();assert.equal(closed.logins()[0].killed,true);assert.match(closed.failed()[0],/fechada durante o login/);
 assert.match(login,/If WasRefused\(\) Then Finish 1/);assert.match(login,/If Not ownConn Is Nothing Then ownConn\.CloseConnection/);assert.match(login,/CBool\(conn\.DisabledByServer\)/);assert.match(login,/If ServerBlocks\(conn\) Then Finish 1, blockedText/);assert.match(login,/Refused "O SAP recusou o login: " & bar/);assert.match(CONNECTOR_FILES['Configurar-Automatico.ps1'],/sap-login\.vbs'\) \/testar/);
 assert.ok(login.indexOf('LoggedSession(engine) Then Finish 0')<login.indexOf('If WasRefused()'),'sessão aberta à mão vale antes da trava');
});

test('conector: por padrão usa só o SAP que o usuário abrir, e Testar SAP mostra a resposta do próprio SAP',async()=>{
 const job={id:'11111111-2222-3333-4444-555555555555',depot:'MB51',plant:'BR02',orders:['19000009011']};
 // Mesmo com login salvo, não abre nada: espera e avisa o site do que falta.
 const wait=openConnector(job);assert.equal(wait.logins().length,1);assert.match(wait.logins()[0].command,/ \/esperar$/);assert.equal(wait.workers().length,0);
 wait.write('status','O SAP está na tela de login. Entre com o seu usuário, estou esperando');wait.tick(25);
 assert.deepEqual(wait.posts.filter(([action])=>action==='progress').map(([,data])=>data.message),['SAP: O SAP está na tela de login. Entre com o seu usuário, estou esperando...']);
 wait.write('result','0|Sessão SAP já aberta.');wait.logins()[0].Status=1;wait.tick(1);assert.equal(wait.workers().length,1);assert.deepEqual(wait.failed(),[]);
 // Não achou o SAP: o próximo pedido espera de novo, sem a pausa de 10 minutos do login automático.
 const late=openConnector(job);late.write('result','1|Não achei o SAP aberto.');late.logins()[0].Status=1;late.tick(1);assert.deepEqual(late.failed(),['Não achei o SAP aberto.']);late.next();late.tick(11);assert.match(late.logins()[1].command,/ \/esperar$/);
 const features=robo=>robo.posts.find(([action])=>action==='poll')[1].features;assert.ok(!features(wait).includes('auto-login'));assert.ok(features(openConnector(job,{open:true})).includes('auto-login'));
 // Marcar e desmarcar na janela.
 const idle=openConnector(null),flag='c:\\local\\wbyd-atualizar-saldos\\abrir-sap.txt',box=idle.nodes.opensap;assert.equal(box.checked,false);
 box.checked=true;idle.window.Connector.setOpen();assert.ok(idle.files.has(flag));box.checked=false;idle.window.Connector.setOpen();assert.ok(!idle.files.has(flag));
 // Testar SAP: não pega pedido durante o teste; se o SAP não aparece em 32 bits, tenta 64 e fica com o que funcionou.
 const result='c:\\local\\wbyd-atualizar-saldos\\teste-sap.txt',tests=robo=>robo.runs.filter(run=>/Testar-SAP\.vbs/.test(run.command)),end=(robo,text)=>{robo.files.set(result,text);tests(robo).at(-1).Status=1;robo.tick(1);};
 idle.window.Connector.testSap();assert.equal(tests(idle).length,1);const polls=()=>idle.posts.filter(([action])=>action==='poll').length,before=polls();idle.tick(30);assert.equal(polls(),before);
 end(idle,'BLOQUEADO\r\nO próprio SAP respondeu que o script está desligado.\r\n\r\nConexão 1');assert.match(idle.status(),/^O próprio SAP respondeu/);assert.equal(tests(idle).length,1,'resposta clara do SAP não precisa de segundo teste');assert.equal(idle.nodes.copytest.className,'');idle.window.Connector.copyTest();assert.match(idle.clipboard[0],/Conexão 1/);
 idle.window.Connector.testSap();end(idle,'FECHADO\r\nNão achei em 32');assert.equal(tests(idle).length,3);assert.equal(idle.nodes.host.value,'64');end(idle,'OK\r\nO robô consegue ler e escrever');assert.match(idle.status(),/consegue ler e escrever/);assert.equal(idle.nodes.host.value,'64');assert.equal(idle.files.get('c:\\local\\wbyd-atualizar-saldos\\host.txt'),'64');
 idle.window.Connector.testSap();end(idle,'SEM_TELA\r\nprimeiro');end(idle,'FECHADO\r\nsegundo');assert.equal(idle.status(),'primeiro');assert.equal(idle.nodes.host.value,'64','sem sucesso, volta ao que estava');
 idle.window.Connector.testSap();idle.tick(62);assert.equal(tests(idle).at(-1).killed,true);assert.match(idle.status(),/nao respondeu ao teste em 1 minuto/);
 // No robô: tela de login (sem usuário) nunca vira sessão de trabalho, e o teste não digita, não dá Enter e não mostra usuário.
 const vbs=CONNECTOR_FILES['worker.vbs'],pick=vbs.slice(vbs.indexOf('Function SapWindow'),vbs.indexOf('Sub WaitReady(session)')),probe=CONNECTOR_FILES['Testar-SAP.vbs'];
 assert.ok(pick.indexOf('If user = "" Then SapWindow = "login"')<pick.indexOf('SapWindow = "free"'));assert.match(pick,/If state = "free" Then Set chosen = candidate/);
 assert.doesNotMatch(probe,/sendVKey|\.press|\.Select\b|OpenConnection|sap-login|\.Run\b/);assert.doesNotMatch(probe,/value = CStr\(item\.Info\.User\)/);
 const waiting=CONNECTOR_FILES['sap-login.vbs'],mode=waiting.slice(waiting.indexOf('Sub WaitForUser'),waiting.indexOf('Function OpenBlocked'));assert.doesNotMatch(mode,/OpenConnection|sh\.Run|FillLogin|sendVKey|ReadConfig/);assert.ok(waiting.indexOf('If waitOnly Then WaitForUser')<waiting.indexOf('If Not fs.FileExists(cfg)'));
});

test('conector no modo arquivos: lê a exportação do usuário sem tocar no SAP, pergunta quando parece incompleta e nunca reenvia o mesmo arquivo',async()=>{
 const id=n=>`11111111-2222-3333-4444-55555555555${n}`,ops=['19000009011','19000009012'],mb51=[['Ordem','Material','Quantidade','Tipo de movimento','Centro','UM básica','Depósito'],['19000009011','AAA-00',-2,'261','BR02','PCS','7000'],['19000009099','AAA-00',-1,'261','BR02','PCS','7000'],['19000009012','BBB-00',1,'262','BR02','PCS','7001'],['19000009011','CCC-00',5,'101','BR02','PCS','7000']];
 const stock=[['Material','Centro','Depósito','UM básica','Utilização livre'],['AAA-00','BR02',7000,'PCS',4],['BBB-00','BR02','7001','PCS',9],['AAA-00','BR01','7000','PCS',3]];
 const kinds=(...files)=>({ok:true,files}),kind=(name,unit=true,depots=[])=>({kind:name,unit,depots,error:''}),table=(source,rows)=>({ok:true,source,format:'sap-workbook',exportFile:'x',rows});
 const robot=(jobs,disk=[])=>openConnector(jobs,{mode:true,disk}),sent=robo=>robo.posts.filter(([action])=>action==='complete').map(([,data])=>data.rows);

 // MB51: espera o arquivo, ignora planilha que não é exportação, filtra só o que o site pediu e envia.
 const one=robot({id:id(1),depot:'MB51',plant:'BR02',orders:ops});
 assert.deepEqual(one.posts.find(([action])=>action==='poll')[1].features,['email','email-files','inbox'],'sem MIGO, CO11N, estorno e login');
 assert.equal(one.runs.filter(run=>/sap-login|sap-queda/.test(run.command)).length,0);assert.match(one.status(),/Exporte a MB51 das OPs .*sem filtro de data, layout/);
 one.window.Connector.copyOps();assert.deepEqual(one.clipboard,[ops.join('\r\n')]);
 one.save('WBYD_MB51.xlsx');one.save('~$EXPORT.xlsx');one.save('velho.xlsx',5000,4*3600);one.save('foto.png');one.tick(4);assert.equal(one.workers().length,0,'cópias do robô, temporários e arquivos velhos não contam');
 one.tick(6);one.save('BOM_1588.xlsx',9000,6);one.save('EXPORT_1.xlsx',5000,4);one.tick(2);const scan=one.workers()[0];assert.equal(one.request(scan).action,'file-kind');
 assert.deepEqual(one.files.get('c:\\local\\wbyd-atualizar-saldos\\arquivos.req.orders').split('\r\n').map(path=>path.split('\\').pop()),['EXPORT_1.xlsx','BOM_1588.xlsx']);
 one.finish(scan,kinds(kind('MB51'),kind('')));one.tick(2);const read=one.workers()[1];assert.deepEqual([one.request(read).action,one.request(read).source,one.request(read).file.split('\\').pop()],['file-read','MB51','EXPORT_1.xlsx']);
 one.finish(read,table('MB51',mb51));one.tick(1);assert.equal(sent(one).length,1);assert.deepEqual(sent(one)[0].slice(1).map(row=>[row[1],row[3]]),[['19000009011',-2],['19000009012',1]]);assert.deepEqual(one.failed(),[]);

 // Um arquivo só da MB52 serve a cada depósito; o que já foi enviado não vai de novo.
 const two=robot([{id:id(2),depot:'7000',plant:'BR02'},{id:id(3),depot:'7001',plant:'BR02'},{id:id(4),depot:'7000',plant:'BR02'}]);
 two.save('EXPORT_2.xlsx',5000,4);two.tick(2);two.finish(two.workers()[0],kinds(kind('MB52',true,['7000','7001'])));two.tick(2);two.finish(two.workers()[1],table('7000',stock));two.tick(1);
 assert.deepEqual(sent(two)[0].slice(1).map(row=>[row[0],row[3],row[5]]),[['AAA-00','7000',4]],'só BR02 e só o depósito pedido');
 two.next();two.tick(12);two.finish(two.workers()[2],table('7001',stock));two.tick(1);assert.equal(sent(two)[1][1][0],'BBB-00');assert.equal(two.workers().length,3,'não abre o Excel de novo para reconhecer o mesmo arquivo');
 two.next();two.tick(12);assert.equal(two.workers().length,3);assert.match(two.status(),/EXPORT_2\.xlsx ja foi enviado as \d\d:\d\d\. Exporte de novo/);
 two.window.Connector.skipFile();assert.match(two.failed()[0],/Voce pulou o arquivo da MB52 do deposito 7000/);

 // Layout sem a unidade: explica o que mudar e continua esperando.
 const three=robot({id:id(5),depot:'7000',plant:'BR02'});three.nodes.variant.value='/LUIS';three.save('EXPORT_3.xlsx',5000,4);three.tick(2);three.finish(three.workers()[0],kinds(kind('MB52',false,['7000'])));three.tick(2);
 assert.match(three.status(),/EXPORT_3\.xlsx veio sem a coluna UM basica\. No SAP, preencha o campo Layout com \/LUIS/);assert.equal(three.workers().length,1);assert.deepEqual(three.failed(),[]);
 three.tick(18*60);assert.match(three.failed()[0],/Nao recebi o arquivo da MB52 do deposito 7000\. .*UM basica/);

 // Falta OP e a lista não foi copiada: pergunta. Recusar espera outro arquivo; aceitar envia.
 const half=[mb51[0],mb51[1]],ask=()=>{const robo=robot({id:id(6),depot:'MB51',plant:'BR02',orders:ops});robo.save('EXPORT_4.xlsx',5000,4);robo.tick(2);robo.finish(robo.workers()[0],kinds(kind('MB51')));robo.tick(2);robo.finish(robo.workers()[1],table('MB51',half));robo.tick(1);return robo;};
 const no=ask();assert.equal(sent(no).length,0);assert.match(no.nodes.question.innerText,/tem consumo de 1 das 2 OPs .*Nao aparecem: 19000009012/s);no.window.Connector.answer(false);assert.match(no.status(),/Arquivo recusado por voce/);assert.deepEqual(no.failed(),[]);
 const yes=ask();yes.window.Connector.answer(true);assert.equal(sent(yes)[0].length,2);
 const nobody=ask();nobody.tick(15*60+5);assert.match(nobody.failed()[0],/ninguem respondeu/);
 // Copiou a lista e exportou depois: as que faltam não têm consumo, não pergunta.
 const copied=robot({id:id(7),depot:'MB51',plant:'BR02',orders:ops});copied.window.Connector.copyOps();copied.tick(60);copied.save('EXPORT_5.xlsx',5000,4);copied.tick(2);copied.finish(copied.workers()[0],kinds(kind('MB51')));copied.tick(2);copied.finish(copied.workers()[1],table('MB51',half));copied.tick(1);assert.equal(sent(copied).length,1);

 // Depósito que encolheu muito: provavelmente ficou um filtro no SAP.
 const small=robot({id:id(8),depot:'7000',plant:'BR02'});small.files.set('c:\\local\\wbyd-atualizar-saldos\\linhas-7000.txt','900');small.save('EXPORT_6.xlsx',5000,4);small.tick(2);small.finish(small.workers()[0],kinds(kind('MB52',true,['7000'])));small.tick(2);small.finish(small.workers()[1],table('7000',stock));small.tick(1);
 assert.equal(sent(small).length,0);assert.match(small.nodes.question.innerText,/tem 1 linhas de deposito 7000\. Da ultima vez eram 900/);small.window.Connector.answer(true);assert.equal(sent(small).length,1);

 // Pedido que precisaria do SAP é recusado; fechar a janela avisa o site; o modo não troca no meio.
 const migo=robot({id:id(9),depot:'MIGO',plant:'BR02',post:true,migo:[{op:ops[0],depot:'7000'}]});assert.match(migo.failed()[0],/modo arquivos e nao usa o SAP/);assert.equal(migo.runs.filter(run=>/worker|sap-login/.test(run.command)).length,0);
 const shut=robot({id:id(1),depot:'7000',plant:'BR02'});shut.nodes.files.checked=false;shut.window.Connector.setFiles();assert.equal(shut.nodes.files.checked,true);shut.window.onbeforeunload();assert.match(shut.failed()[0],/fechada enquanto esperava/);
 const core=CONNECTOR_FILES['worker.vbs'],part=core.slice(core.indexOf('MODO ARQUIVOS'),core.indexOf('E-MAIL DE FALTAS'));assert.doesNotMatch(part,/ConnectSAP|session|SaveAs|findById/);assert.match(part,/Workbooks\.Open\(copyPath, 0, True\)/);
});

test('modo arquivos no site: sem MIGO, a rodada de MB51 e depósitos ainda confere as OPs e manda o e-mail do dia',async t=>{
 const f=await emailFixture(t),only=['email','email-files','inbox'];
 await f.api({action:'email',enabled:true,to:'pcp@byd.com',cc:''});
 // A MIGO automática estava ligada no site: com o robô só de arquivos ela não entra na fila nem trava a rodada.
 await f.db.prepare("UPDATE stock_updater_state SET payload=json_set(payload,'$.migo',json(?)) WHERE id=1").bind(JSON.stringify({enabled:true,post:true,nextAt:'2026-12-23T08:00:00.000Z'})).run();
 assert.deepEqual(await f.raw(only),{job:null});assert.equal((await f.status()).migoReady,false);
 assert.equal((await f.api({action:'start-all'})).status,202);const seen=[];
 for(let job=await f.poll(only);job;job=await f.poll(only)){seen.push(job.depot);await f.native('complete',{id:job.id,rows:job.depot==='MB51'?[mb51Head,['2026-12-22','4900000001',1,'BR02','7000',f.boms[0][3],'10000001-00','Peça',-4,'PCS','261']]:matrix(job.depot)},f.token);}
 assert.deepEqual(seen,['MB51','7000','7001','2000','1500']);
 const {request}=await f.request(),taken=await (await f.claim(request.id)).json();assert.equal(taken.mail,true);assert.deepEqual(taken.boms.map(bom=>bom.name),['BC10S01 9100','BC12S01 1447']);
 assert.equal((await f.mail(request.id,'consumo:a-bc12')).status,202);assert.equal((await f.done(request.id,{waiting:1,complete:1})).status,200);
 const job=await f.poll(only);assert.equal(job.depot,'EMAIL');assert.equal(job.email.subject,'Acompanhamento das OPs · 1447');
 assert.equal((await f.native('complete',{id:job.id,rows:[{note:''}]},f.token)).status,200);assert.match((await f.status()).email.last.message,/1 e-mail enviado/);
});
