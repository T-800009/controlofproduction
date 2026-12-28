// In-memory DOM tests. No production API, Google Sheet, browser session or
// live database is modified. Unlike a build, these tests actually mount React
// and deliver the asynchronous data that used to crash the hidden table.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require('jsdom');
const React=require('react');
const {act}=React;
const rootDir=path.resolve(__dirname,'..');
const {build}=require(require.resolve('esbuild',{paths:[require.resolve('wrangler')]}));
const temp=fs.mkdtempSync(path.join(rootDir,'.ui-tests-'));
let Portal,ErrorBoundary,createRoot;
const xlsx=require('xlsx'),originalWriteFile=xlsx.writeFile;
let excelDownloadHandler=null;

before(async()=>{
 // Dynamic import caches the CJS namespace: keep one capture bridge for all exports.
 xlsx.writeFile=(book,name)=>{assert.ok(excelDownloadHandler,'Unexpected Excel export');excelDownloadHandler(book,name);};
 await build({entryPoints:[rootDir+'/app/portal.tsx',rootDir+'/app/error-boundary.tsx'],bundle:true,
  platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},tsconfig:rootDir+'/tsconfig.json',jsx:'automatic',
  external:['react','react-dom','radix-ui','sonner','lucide-react','xlsx','clsx','tailwind-merge','class-variance-authority']});
 ErrorBoundary=require(temp+'/error-boundary.cjs').default;
});
after(()=>{xlsx.writeFile=originalWriteFile;fs.rmSync(temp,{recursive:true,force:true});});

const bom={id:'consumo:bc22x-1268',name:'BOM de teste',revision:'Teste 39',source:'Fixture local',version:'test',
 ops:['19000002315','19000002316'],rows:[{id:'1',material:'001-A',description:'Material de teste',unit:'PCS',
 classification:'C',required:3,consumption:{'19000002315':3,'19000002316':2}}]};

test('Navegação de produção: busca por tarefa abre o módulo com o teclado e preserva a BOM',async t=>{
 const writes=[];
 const ui=await mount(t,{respond(url,init){if(init?.method&&init.method!=='GET')writes.push(url.pathname);return apiResponse(url);}});
 await ui.settle(()=>ui.container.querySelector('[aria-label="BOM ativa"]')?.textContent.includes('BOM de teste'));
 const main=ui.container.querySelector('#production-main');assert.ok(main);
 assert.equal(ui.container.querySelector('.production-skip').getAttribute('href'),'#production-main');
 assert.ok(ui.container.querySelectorAll('header.topbar .production-main-nav [role=tab]').length>=11,'abas no cabeçalho');
 await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true})));
 await ui.settle(()=>document.querySelector('.production-command input'));
 const input=document.querySelector('.production-command input');
 await typeInto(input,'migo');
 await ui.settle(()=>document.querySelectorAll('.production-command [role=option]').length===1);
 assert.match(document.querySelector('.production-command [role=option]').textContent,/Check BOMs/);
 await act(async()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
 await ui.settle(()=>ui.container.querySelector('.ana-review'));
 assert.equal(new URL(location.href).searchParams.get('modulo'),'ana');
 assert.equal(ui.container.querySelector('.production-main-nav [data-state=active]').textContent,'Check BOMs');
 assert.equal(ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]').value,bom.id);
 assert.equal(document.querySelector('.production-command'),null);assert.deepEqual(writes,[]);ui.assertHealthy();
});

test('Navegação de produção: busca vazia, setas, cancelamento e permissões permanecem coerentes',async t=>{
 const ui=await mount(t);
 await ui.click('.production-search-trigger');
 await ui.settle(()=>document.querySelector('.production-command input'));
 const input=document.querySelector('.production-command input');
 await typeInto(input,'nenhum-modulo-corresponde');
 assert.equal(document.querySelectorAll('.production-command [role=option]').length,0);
 assert.match(document.querySelector('.production-command-empty').textContent,/Nenhum módulo encontrado/);
 await typeInto(input,'7001');
 await act(async()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})));
 const result=document.querySelector('.production-command [aria-selected=true]');
 assert.ok(result);assert.equal(input.getAttribute('aria-activedescendant'),result.id);
 assert.equal([...document.querySelectorAll('.production-command [role=option]')].some(node=>/Atualizar saldos/.test(node.textContent)),false);
 await act(async()=>document.querySelector('.production-command button[aria-label="Fechar busca"]').click());
 assert.equal(new URL(location.href).searchParams.get('modulo'),null);
 assert.equal(document.querySelector('.production-command'),null);ui.assertHealthy();
});

test('Navegação de produção: menu compacto abre, navega e fecha sem ocultar módulos',async t=>{
 const ui=await mount(t,{compact:true});
 assert.equal(ui.container.querySelector('.production-sidebar'),null);
 assert.equal(document.querySelector('.production-mobile-nav'),null);
 await ui.click('.production-menu-toggle');
 await ui.settle(()=>document.querySelector('.production-mobile-nav'));
 const menu=document.querySelector('.production-mobile-nav');
 assert.equal(menu.querySelectorAll('[role=tab]').length,12);
 const target=[...menu.querySelectorAll('[role=tab]')].find(node=>node.textContent==='7001');
 await act(async()=>{target.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));target.click();});
 await ui.settle(()=>ui.container.querySelector('h1')?.textContent==='Depósito 7001 · BC10 / BC22');
 assert.equal(document.querySelector('.production-mobile-nav'),null);
 assert.equal(new URL(location.href).searchParams.get('modulo'),'7001');
 assert.equal(ui.container.querySelector('.production-menu-toggle').getAttribute('aria-expanded'),'false');ui.assertHealthy();
});

test('Navegação de produção: voltar e avançar restauram o módulo, a aba de consumo e a BOM',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana&bom=consumo%3Abc22x-1268'});
 await ui.click('[role=tab]','BOM × VIN');
 await ui.click('[role=tab]','BOM × OP');
 await ui.click('.view-tabs button','Pendências por OP');
 const currentView=()=>ui.container.querySelector('.view-tabs button[aria-pressed=true]')?.textContent;
 assert.equal(new URL(location.href).searchParams.get('aba'),'pending');
 await act(async()=>window.history.back());
 await ui.settle(()=>currentView()==='Visão geral');
 await act(async()=>window.history.back());
 await ui.settle(()=>ui.container.querySelector('.bom-vin'));
 assert.equal(new URL(location.href).searchParams.get('modulo'),'vin');
 await act(async()=>window.history.forward());
 await ui.settle(()=>currentView()==='Visão geral');
 await act(async()=>window.history.forward());
 await ui.settle(()=>currentView()==='Pendências por OP');
 assert.equal(new URL(location.href).searchParams.get('bom'),bom.id);
 ui.assertHealthy();
});

test('Navegação de produção: link de pendências abre diretamente na aba correta',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&aba=pending'});
 assert.equal(ui.container.querySelector('.view-tabs button[aria-pressed=true]')?.textContent,'Pendências por OP');
 ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP recupera a lista de BOMs após falha temporária',async t=>{
 let attempts=0;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/data'&&!url.searchParams.has('id')&&++attempts===1){
   return Response.json({error:'Falha temporária no teste.'},{status:503});
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-review')&&ui.container.querySelector('.production-bom-error'));
 assert.match(ui.container.querySelector('.production-bom-error').textContent,/Não foi possível carregar as BOMs/);
 assert.equal(ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]').disabled,true);
 await ui.click('.production-bom-error button','Tentar novamente');
 await ui.settle(()=>ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]').value===bom.id);
 assert.equal(ui.container.querySelector('.production-bom-error'),null);
 assert.equal(ui.container.querySelector('.ana-source-actions .primary').disabled,false);
 assert.equal(attempts,2);
 ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP limits the scope, preserves unknown OPs and exports the four quantities',async t=>{
 const alternate={...bom,id:'consumo:other',name:'BC12',ops:['19000004031'],rows:[{...bom.rows[0],required:8}]};
 let exported;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/data')return Response.json(url.searchParams.get('id')?(url.searchParams.get('id')===alternate.id?alternate:bom):[{...bom,rows:undefined},{...alternate,rows:undefined}]);
  if(url.pathname==='/api/ana-source')return url.searchParams.get('sheet')==='KOB1'
   ?gviz(['Ordem','Material','Qtd.total entrada','Unidade'],[[bom.ops[0],'001-A',3,'PCS'],['19000009999','OTHER',6,'PCS']])
   :gviz(['Ordem','Material','BOM QTY','Unidade'],[[bom.ops[0],'001-A',3,'PCS'],['19000009999','OTHER',6,'PCS']]);
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','UM básica','Centro'],[['001-A',bom.ops[0],-3,261,'PCS','BR02']]);
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"] option[value="'+alternate.id+'"]'));
 assert.equal(ui.requests.some(url=>url.includes('ana-source')),false);
 await ui.click('.ana-source-actions button','Consultar Sheets');
 await ui.settle(()=>ui.container.querySelectorAll('.ana-op-card').length===2);
 assert.match(ui.container.querySelector('.ana-bom-coverage').textContent,/KOB1 1\/2/);
 assert.doesNotMatch(ui.container.querySelector('.ana-op-list').textContent,/19000009999/);
 assert.match(ui.container.querySelector('.ana-op-list').textContent,/19000002316.*Base incompleta/);
 const orderSearch=ui.container.querySelector('input[aria-label="Buscar OP ou material"]');
 await typeInto(orderSearch,'2315');
 await ui.settle(()=>ui.container.querySelectorAll('.ana-op-card').length===1);
 assert.match(ui.container.querySelector('.ana-order-filter option[value="all"]').textContent,/· 1$/);
 await typeInto(orderSearch,'');
 await ui.settle(()=>ui.container.querySelectorAll('.ana-op-card').length===2);
 const card=[...ui.container.querySelectorAll('.ana-op-card')].find(button=>button.textContent.includes(bom.ops[0]));
 await act(async()=>card.click());await ui.settle(()=>ui.container.querySelector('.ana-material-table'));
 await ui.click('.ana-review-tabs button','Todos os materiais1');
 const row=[...ui.container.querySelectorAll('.ana-material-table tbody tr')].find(row=>row.textContent.includes('001-A'));
 assert.ok(row);const quantities=[...row.querySelectorAll('td.num b')].map(cell=>cell.textContent);assert.deepEqual(quantities,['3','3','3','3','0']);
 excelDownloadHandler=(book,name)=>{exported=xlsx.utils.sheet_to_json(book.Sheets['Materiais da OP']);};
 await ui.click('.ana-material-actions button','Exportar Excel');await ui.settle(()=>exported);
 const detail=exported.find(row=>row.Material==='001-A');assert.equal(detail['Previsto BOM × OP'],3);assert.equal(detail['Consumido MB51'],3);assert.equal(detail['Consumido KOB1'],3);assert.equal(detail['Previsto ZPP009'],3);assert.equal(detail['KOB1 - MB51'],0);
 const selector=ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]');
 await act(async()=>{selector.value=alternate.id;selector.dispatchEvent(new Event('change',{bubbles:true}));});
 await ui.settle(()=>!ui.container.querySelector('.ana-op-card'));
 assert.match(ui.container.textContent,/Carregue as fontes para começar/);assert.equal(new URL(location.href).searchParams.get('bom'),alternate.id);
 excelDownloadHandler=null;ui.assertHealthy();
});

test('BOM × OP: a MB51 do robô conclui a OP, mostra o motivo e tira das diferenças a que não começou',async t=>{
 const posts=[];let statuses={},revision=1;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&aba=pending',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks')return Response.json({role:'admin',canMark:true,revision:1,checks:{}});
  if(url.pathname==='/api/op-status'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);revision++;statuses=Object.fromEntries((body.auto||[]).map(change=>[change.op,{status:change.status,updatedAt:'x',auto:change.reason}]));return Response.json({statuses,revision,canEdit:true,applied:body.auto});}
   return Response.json({statuses,revision,canEdit:true});
  }
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return url.searchParams.get('source')==='google'?Response.json({error:'sem planilha'},{status:404})
   :Response.json({orders:bom.ops,rows:bom.rows.map((row,index)=>({Material:row.material,Ordem:bom.ops[0],Quantidade:-row.required,'Tipo de movimento':'261',Centro:'BR02','UM básica':row.unit,'Doc.material':'49000000'+(10+index),'Item doc.material':'1','Ano doc.material':'2026'}))},{headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':'2026-12-23T10:00:00Z'}});
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('button[aria-label="Atualizar dados"]:enabled'));
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>posts.length);
 assert.deepEqual(posts[0].auto.map(change=>[change.op,change.status]),[[bom.ops[0],'complete']]);assert.match(posts[0].auto[0].reason,/^MB51: /);
 await ui.settle(()=>ui.container.querySelector('.op-status-auto'));
 assert.match(ui.container.querySelector('.op-status-auto').title,/MB51: /);
 const note=[...ui.container.querySelectorAll('.mb51-coverage-note')].map(element=>element.textContent).join(' ');
 assert.match(note,/1 OP ainda não começou\./);assert.doesNotMatch(note,/sem movimentos 261/);
 const tab=label=>[...ui.container.querySelectorAll('.shortage-view-tabs [role="tab"]')].find(button=>button.textContent.startsWith(label)).querySelector('b').textContent;
 assert.deepEqual([tab('Diferenças BOM × SAP'),tab('Conferir dados')],['0','0']);
 assert.equal(posts.length,1,'uma gravação por leitura');
 ui.assertHealthy();
});

test('CHECK BOMS: consumo extra compara com a MB51 do robô, mostra o e-mail achado e só estorna o que foi marcado',async t=>{
 const posted=[],[first,second]=bom.ops,at='2026-12-28T09:00:00Z';let run=null;
 const robot={connected:true,protocol:2,lastSeen:at,job:null,extraReady:true};
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url,options){
  if(url.pathname==='/api/session')return Response.json({role:'admin',via:'password'});
  if(url.pathname==='/api/automatic'&&url.searchParams.get('source')==='sap')return Response.json({orders:bom.ops,rows:[
   {Ordem:first,Material:'001-A','Texto breve material':'Peça comum',Quantidade:-136,'Tipo de movimento':'261','UM básica':'PCS',Centro:'BR02','Depósito':'7000','Doc.material':'4900000001','Item doc.material':1,'Data de lançamento':'2026-12-20'},
   {Ordem:second,Material:'FORA-1','Texto breve material':'Fora da BOM',Quantidade:-2,'Tipo de movimento':'261','UM básica':'PCS',Centro:'BR02','Depósito':'7000','Doc.material':'4900000002','Item doc.material':1,'Data de lançamento':'2026-12-20'}]},{headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':at}});
  if(url.pathname==='/api/stock-updater'){
   if(options?.method==='POST'){
    const data=JSON.parse(options.body);posted.push(data);
    if(data.action==='extra-start')run={id:'r1',at,mb51At:at,auto:false,scanned:1200,items:data.items.map(item=>item.material==='001-A'?{...item,state:'clear'}:{...item,state:'mail',mailCount:1,mails:[{subject:'RES: troca de peça',from:'Pessoa Teste',at:'20/12/2026',text:'usamos o FORA-1'}]})};
    return Response.json(robot);
   }
   return Response.json(url.searchParams.get('report')==='EXTRA'?{run,reversed:[]}:robot);
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-extra-actions .primary')&&!ui.container.querySelector('.ana-extra-actions .primary').disabled);
 assert.equal(ui.container.querySelector('.ana-extra-switch').disabled,true,'Automático espera o primeiro estorno confirmado');
 await ui.click('.ana-extra-actions button','Analisar esta BOM');
 // A conta roda num módulo carregado na hora.
 for(let i=0;i<40&&!run;i++)await act(async()=>wait(50));
 await ui.settle(()=>ui.container.querySelectorAll('.ana-extra-table tbody tr').length===1);
 const sent=posted[0].items;assert.deepEqual(sent.map(item=>[item.op,item.material,item.required,item.extra,item.inBom,item.documents.length]),[[first,'001-A',3,133,true,0],[second,'FORA-1',0,2,false,1]]);
 const row=()=>ui.container.querySelector('.ana-extra-table tbody tr');
 assert.match(row().textContent,/001-A.*3136\+133 PCS.*Sem e-mail.*Estorna só 133 para o 7000/);
 let asked='';window.confirm=text=>{asked=text;return true;};
 await act(async()=>{row().querySelector('input').click();});
 await ui.click('.ana-extra-post','Estornar no SAP (1)');
 await ui.settle(()=>posted.length===2);
 assert.match(asked,/Estornar no SAP \(262\) 133 PCS do material 001-A/);
 assert.deepEqual(posted[1],{action:'extra-reverse',run:'r1',keys:[first+'|001-A'],post:true});
 await ui.click('.ana-extra .ana-review-tabs button','Com e-mail1');
 assert.match(row().textContent,/FORA-1.*Não pede.*1 e-mail.*RES: troca de peça.*usamos o FORA-1/);
 ui.assertHealthy();
});
test('CHECK BOMS: consulta não vê o estorno de consumo extra',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana'});
 await ui.settle(()=>ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]'));
 assert.equal(ui.container.querySelector('.ana-extra'),null);assert.equal(ui.requests.some(url=>url.startsWith('/api/stock-updater')),false);ui.assertHealthy();
});
test('CHECK BOMS: envio mostra qual arquivo está incompleto e avisa quando a KOB1 vem cortada',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana'});
 await ui.settle(()=>ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]').value===bom.id);
 await ui.click('button[aria-controls="ana-upload-area"]');
 const sheet=rows=>{const book=xlsx.utils.book_new();xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet(rows),'Data');return new Uint8Array(xlsx.write(book,{type:'array',bookType:'xlsx',compression:true}));};
 const pick=async(source,name,bytes)=>{const input=ui.container.querySelector(`input[aria-label="Enviar arquivo ${source}"]`);
  Object.defineProperty(input,'files',{configurable:true,value:[{name,size:bytes.length,arrayBuffer:async()=>bytes.slice().buffer}]});
  await act(async()=>input.dispatchEvent(new window.Event('change',{bubbles:true})));};
 const card=source=>ui.container.querySelector(`input[aria-label="Enviar arquivo ${source}"]`).closest('.ana-upload-grid>div');
 const compare=()=>[...ui.container.querySelectorAll('.ana-upload button')].find(button=>/Conferir KOB1/.test(button.textContent));
 await pick('KOB1','KOB1.xlsx',sheet([['Ordem','Material','Qtd.total entrada'],...Array.from({length:5000},()=>[bom.ops[0],'001-A',1]),['','',5000]]));
 await ui.settle(()=>card('KOB1').querySelector('select'));
 assert.match(card('KOB1').textContent,/KOB1\.xlsx/);assert.match(card('KOB1').textContent,/5\.001 linhas/);assert.match(card('KOB1').querySelector('[role="note"]').textContent,/exatamente 5\.000 lançamentos/);
 const zpp=sheet([['Pro. No.','SAP No.','BOM QTY'],...bom.ops.map(op=>[op,'001-A',3])]);
 await pick('ZPP009','ZPP009.xlsx',zpp.slice(0,zpp.length>>1));
 await ui.settle(()=>card('ZPP009').querySelector('[role="alert"]'));
 assert.match(card('ZPP009').querySelector('[role="alert"]').textContent,/arquivo está incompleto/);assert.match(card('ZPP009').textContent,/ZPP009\.xlsx/);
 assert.equal(card('KOB1').querySelector('[role="alert"]'),null);assert.equal(compare().disabled,true);
 await pick('ZPP009','ZPP009.xlsx',zpp);await ui.settle(()=>card('ZPP009').querySelector('select'));
 assert.equal(card('ZPP009').querySelector('[role="alert"]'),null);assert.equal(compare().disabled,false);
 await act(async()=>compare().click());await ui.settle(()=>ui.container.querySelectorAll('.ana-op-card').length===2);
 assert.ok([...ui.container.querySelectorAll('.ana-review-warning')].some(note=>/A KOB1 parece cortada/.test(note.textContent)));
 ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP busca um part number em todas as OPs e responde Sim ou Não',async t=>{
 let exported;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/ana-source')return url.searchParams.get('sheet')==='KOB1'
   ?gviz(['Ordem','Material','Qtd.total entrada','Unidade'],[[bom.ops[1],'001-A',3,'PCS']])
   :gviz(['Ordem','Material','BOM QTY','Unidade'],[[bom.ops[0],'001-A',3,'PCS'],[bom.ops[1],'001-A',3,'PCS']]);
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','UM básica','Centro'],[['001-A',bom.ops[0],-3,261,'PCS','BR02'],['OUTRO',bom.ops[1],-1,261,'PCS','BR02']]);
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]').value===bom.id);
 await ui.click('.ana-source-actions button','Consultar Sheets');
 await ui.settle(()=>ui.container.querySelectorAll('.ana-op-card').length===2);
 const input=ui.container.querySelector('input[aria-label="Buscar part number nas OPs"]');
 assert.equal(ui.container.querySelector('.ana-part-table'),null);
 await typeInto(input,'001-a');
 await ui.settle(()=>ui.container.querySelector('.ana-part-table'));
 const read=()=>Object.fromEntries([...ui.container.querySelectorAll('.ana-part-table tbody tr')].map(row=>[row.querySelector('th').textContent,row.querySelector('.ana-part-answer').textContent]));
 assert.deepEqual(read(),{[bom.ops[0]]:'Sim',[bom.ops[1]]:'Não'});
 assert.match(ui.container.querySelector('.ana-part-table').textContent,/KOB1 mostra 3/);
 excelDownloadHandler=book=>{exported=xlsx.utils.sheet_to_json(book.Sheets['Material nas OPs']);};
 await ui.click('.ana-part-title button','Exportar Excel');await ui.settle(()=>exported);assert.deepEqual(exported.map(row=>row['Consumido?']),['Sim','Não']);
 await ui.click('.ana-part .ana-review-tabs button','Não1');assert.deepEqual(read(),{[bom.ops[1]]:'Não'});
 await ui.click('button[aria-label="Limpar part number"]');await ui.settle(()=>!ui.container.querySelector('.ana-part-table'));
 // Dentro da OP, com um material só na lista, o atalho leva para a mesma tabela.
 const card=[...ui.container.querySelectorAll('.ana-op-card')].find(button=>button.textContent.includes(bom.ops[0]));
 await act(async()=>card.click());await ui.settle(()=>ui.container.querySelector('.ana-review-materials'));
 await typeInto(ui.container.querySelector('input[aria-label="Buscar material na OP"]'),'001-A');
 await ui.settle(()=>ui.container.querySelector('.ana-part-jump'));await ui.click('.ana-part-jump','Ver 001-A em todas as OPs');
 await ui.settle(()=>ui.container.querySelector('.ana-part-table'));assert.equal(input.value,'001-A');
 excelDownloadHandler=null;ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP keeps zero green with an MB51 unit warning and exports the warning separately',async t=>{
 let exported;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[['001-A',bom.ops[0],-6,261,'BR02']]);
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions button:enabled'));
 await ui.click('.ana-source-actions button','Consultar Sheets');await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 const card=[...ui.container.querySelectorAll('.ana-op-card')].find(button=>button.textContent.includes(bom.ops[0]));
 await act(async()=>card.click());await ui.settle(()=>ui.container.querySelector('.ana-material-table'));
 await ui.click('.ana-review-tabs button','Sem diferenças1');
 const row=[...ui.container.querySelectorAll('.ana-material-table tbody tr')].find(row=>row.textContent.includes('001-A'));
 assert.ok(row);assert.equal(row.querySelector('.ana-difference b').textContent,'0');assert.equal(row.querySelector('.ana-outcome').className,'ana-outcome is-complete');assert.equal(row.querySelector('.ana-outcome').textContent,'Sem diferenças');
 assert.match(ui.container.querySelector('.ana-review [role="note"]').textContent,/UM básica/);assert.match(row.textContent,/UM não informada/);
 assert.equal([...ui.container.querySelectorAll('.ana-review-tabs button')].find(button=>button.textContent.startsWith('Sem diferenças')).textContent,'Sem diferenças1');
 excelDownloadHandler=book=>{exported=xlsx.utils.sheet_to_json(book.Sheets['Materiais da OP']);};
 await ui.click('.ana-material-actions button','Exportar Excel');await ui.settle(()=>exported);
 const detail=exported.find(row=>row.Material==='001-A');assert.equal(detail.Situação,'Sem diferenças');assert.equal(detail.Resultado,'Quantidade confere');assert.equal(detail['Aviso auxiliar BOM / MB51'],'Conferir unidade MB51');assert.equal(detail['Consumido MB51'],6);
 excelDownloadHandler=null;ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP filters and exports documented Scrap Process in its own tab',async t=>{
 const op=bom.ops[0],productionDoc='4900000006',scrapDoc='4900000007';
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/ana-source')return url.searchParams.get('sheet')==='KOB1'
   ?gviz(['Ordem','Material','Qtd.total entrada','Unidade','Documento de referência','Exercício'],[
    [op,'001-A',3,'PCS',productionDoc,2026],[op,'001-A',1,'PCS',scrapDoc,2026],[op,'SCRAP-ONLY',1,'PCS',scrapDoc,2026],
    [op,'EXTRA',1,'PCS',productionDoc,2026],[op,'MATCHED',1,'PCS',productionDoc,2026],
   ])
   :gviz(['Ordem','Material','BOM QTY','Unidade'],[[op,'001-A',3,'PCS'],[op,'MATCHED',1,'PCS']]);
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(
   ['Material','Ordem','Quantidade','Tipo de movimento','Centro','Depósito','Doc.material','Ano doc.material','Item doc.material'],[
    ['001-A',op,-3,261,'BR02','7000',productionDoc,2026,1],['001-A',op,-1,261,'BR02','1500',scrapDoc,2026,1],
    ['SCRAP-ONLY',op,-1,261,'BR02','1500',scrapDoc,2026,2],
   ],
  );
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions button:enabled'));
 await ui.click('.ana-source-actions button','Consultar Sheets');
 await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 const card=[...ui.container.querySelectorAll('.ana-op-card')].find(button=>button.textContent.includes(op));
 await act(async()=>card.click());
 const codes=()=>[...ui.container.querySelectorAll('.ana-material-code')].map(cell=>cell.textContent).sort();
 assert.deepEqual(codes(),['EXTRA']);
 await ui.click('.ana-review-tabs button','Scrap Process2');
 assert.deepEqual(codes(),['001-A','SCRAP-ONLY']);
 assert.match(ui.container.querySelector('.ana-material-table thead').textContent,/Scrap ProcessDepósito 1500/);
 assert.match(ui.container.querySelector('.ana-material-table tbody').textContent,/4900000007 \/ 2026/);
 const search=ui.container.querySelector('[aria-label="Buscar material na OP"]');
 await typeInto(search,'SCRAP-ONLY');await ui.settle(()=>codes().length===1);
 assert.deepEqual(codes(),['SCRAP-ONLY']);
 await typeInto(search,'');await ui.settle(()=>codes().length===2);
 let exported;
 excelDownloadHandler=(book,name)=>{
  exported={name,rows:xlsx.utils.sheet_to_json(book.Sheets['Scrap Process'])};
 };
 t.after(()=>{excelDownloadHandler=null;});
 await ui.click('.ana-material-actions button','Exportar Excel');await ui.settle(()=>exported);
 assert.equal(exported.name,`CHECK_BOMS_Scrap_Process_OP_${op}.xlsx`);
 assert.deepEqual(exported.rows.map(row=>[row.Material,row['Scrap Process (1500)'],row['Referências do Scrap Process']]).sort(),
  [['001-A',1,scrapDoc+' / 2026'],['SCRAP-ONLY',1,scrapDoc+' / 2026']]);
 await ui.click('.ana-review-tabs button','Sem diferenças1');
 assert.deepEqual(codes(),['MATCHED']);ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP discards an old source response after changing the selected BOM',async t=>{
 const alternate={...bom,id:'consumo:next',name:'BC12',ops:['19000004031']};let release;
 const gate=new Promise(resolve=>{release=resolve;});
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond:async url=>{
  if(url.pathname==='/api/data')return Response.json(url.searchParams.get('id')?bom:[{...bom,rows:undefined},{...alternate,rows:undefined}]);
  if(url.pathname==='/api/ana-source'){await gate;return apiResponse(url);}
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"] option[value="'+alternate.id+'"]'));
 await ui.click('.ana-source-actions button','Consultar Sheets');
 const selector=ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]');
 await act(async()=>{selector.value=alternate.id;selector.dispatchEvent(new Event('change',{bubbles:true}));});
 await act(async()=>{release();await gate;});await ui.settle();
 assert.equal(ui.container.querySelector('.ana-op-card'),null);assert.equal(ui.container.querySelector('.ana-bom-coverage'),null);
 assert.equal(selector.value,alternate.id);ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP shows and copies material MIGO documents without mixing OPs, materials or duplicated postings',async t=>{
 let copied='';
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/ana-source')return url.searchParams.get('sheet')==='KOB1'
   ?gviz(['Ordem','Material','Qtd.total entrada','Unidade'],[[bom.ops[0],'001-A',4,'PCS']])
   :gviz(['Ordem','Material','BOM QTY','Unidade'],[[bom.ops[0],'001-A',3,'PCS']]);
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(
   ['Material','Ordem','Quantidade','Tipo de movimento','UM básica','Centro','Doc.material','Ano doc.material','Item doc.material','Data de lançamento','Depósito'],[
    ['001-A',bom.ops[0],-5,261,'PCS','BR02','4900000001','2026','1','2026-11-12','7001'],
    ['001-A',bom.ops[0],-5,261,'PCS','BR02','4900000001','2026','1','2026-11-12','7001'],
    ['001-A',bom.ops[0],1,262,'PCS','BR02','4900000002','2026','2','2026-11-13','7001'],
    ['001-A',bom.ops[1],-9,261,'PCS','BR02','4999999999','2026','1','2026-11-13','7000'],
    ['OTHER',bom.ops[0],-9,261,'PCS','BR02','4888888888','2026','1','2026-11-13','7000'],
   ]);
  return apiResponse(url);
 }});
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{copied=value;}}});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions button:enabled'));
 await ui.click('.ana-source-actions button','Consultar Sheets');await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 await ui.click('.ana-op-card');await ui.settle(()=>ui.container.querySelector('button[aria-label="Detalhes do material 001-A"]'));
 await ui.click('button[aria-label="Detalhes do material 001-A"]');
 const panel=ui.container.querySelector('.ana-material-migos');assert.ok(panel);
 assert.equal(panel.querySelectorAll('.ana-material-migos-list > li').length,2);
 assert.match(panel.textContent,/4900000001.*2026/);assert.match(panel.textContent,/4900000002.*2026/);
 assert.match(panel.textContent,/12\/11\/2026/);assert.match(panel.textContent,/7001/);
 assert.match(panel.textContent,/Consumo 261/);assert.match(panel.textContent,/Estorno 262/);
 assert.deepEqual([...panel.querySelectorAll('.ana-migos-totals dd')].map(node=>node.textContent),['5','1','4']);
 assert.doesNotMatch(panel.textContent,/4999999999|4888888888/);assert.match(panel.textContent,/1 cópias idênticas ignoradas/);
 assert.match(ui.container.querySelector('.ana-detail-quantities').textContent,/Diferença\+1/);
 await ui.click('button[aria-label="Copiar MIGO 4900000001"]');
 assert.equal(copied,'4900000001');assert.match(panel.querySelector('[role="status"]').textContent,/Documento copiado/);
 await ui.click('button[aria-label="Fechar detalhes"]');assert.equal(ui.container.querySelector('.ana-material-migos'),null);ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP corrects duplicated KOB1 postings and shows the counted and ignored source rows in details and Excel',async t=>{
 let exported;
 const fixture={...bom,rows:[{...bom.rows[0],required:1}]};
 const headers=['Ordem','Material','Qtd.total entrada','Unidade','Exercício','Empresa','Classe de custo','Nº documento','Nº doc.de referência','Data de lançamento','Hora do registro'];
 const posting=[bom.ops[0],'001-A',1,'PCS',2026,'BR00','411101','A001EZC600',4901346801,'2026-10-27','20:51:01'];
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/data')return Response.json(url.searchParams.get('id')?fixture:[{...fixture,rows:undefined}]);
  if(url.pathname==='/api/ana-source')return url.searchParams.get('sheet')==='KOB1'
   ?gviz(headers,[posting,[...posting]])
   :gviz(['Ordem','Material','BOM QTY','Unidade'],[[bom.ops[0],'001-A',1,'PCS']]);
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions button:enabled'));
 await ui.click('.ana-source-actions button','Consultar Sheets');await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 const target=[...ui.container.querySelectorAll('.ana-op-card')].find(node=>node.textContent.includes(bom.ops[0]));assert.ok(target);
 await act(async()=>target.click());await ui.settle(()=>ui.container.querySelector('.ana-review-tabs'));
 await ui.click('.ana-review-tabs button','Sem diferenças1');
 const row=[...ui.container.querySelectorAll('.ana-material-table tbody tr')].find(node=>node.textContent.includes('001-A'));
 assert.equal(row.querySelector('.ana-outcome').className,'ana-outcome is-complete');assert.equal(row.querySelector('.ana-difference b').textContent,'0');
 await ui.click('button[aria-label="Detalhes do material 001-A"]');
 const proof=ui.container.querySelector('.ana-kob1-proof');assert.match(proof.textContent,/Duplicidade na KOB1 corrigida/);
 assert.match(proof.textContent,/Linhas lidas: 2.*Cópias ignoradas: 1.*Lançamentos considerados: 1/);
 assert.match(proof.textContent,/A001EZC600/);assert.match(proof.textContent,/4901346801/);assert.match(proof.textContent,/Cópias ignoradas nas linhas: 3/);
 assert.match(ui.container.querySelector('.ana-detail-quantities').textContent,/Consumido · KOB11/);
 await ui.click('button[aria-label="Fechar detalhes"]');
 excelDownloadHandler=book=>{exported=xlsx.utils.sheet_to_json(book.Sheets['Materiais da OP']);};
 await ui.click('.ana-material-actions button','Exportar Excel');await ui.settle(()=>exported);
 const item=exported.find(row=>row.Material==='001-A');assert.equal(item['Consumido KOB1'],1);assert.equal(item['Diferença KOB1 - ZPP009'],0);
 assert.equal(item['Linhas KOB1 lidas'],2);assert.equal(item['Cópias KOB1 ignoradas'],1);assert.equal(item['Linhas KOB1 consideradas'],'2');
 excelDownloadHandler=null;ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP distinguishes missing MB51 from a posting whose document number was not exported',async t=>{
 let offline=true;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:')&&offline)return Response.json({error:'MB51 indisponível'},{status:503});
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions button:enabled'));
 await ui.click('.ana-source-actions button','Consultar Sheets');await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 await ui.click('.ana-op-card');await ui.settle(()=>ui.container.querySelector('button[aria-label="Detalhes do material 001-A"]'));
 await ui.click('button[aria-label="Detalhes do material 001-A"]');
 assert.match(ui.container.querySelector('.ana-material-migos').textContent,/MB51 indisponível nesta conferência/);
 await ui.click('button[aria-label="Fechar detalhes"]');offline=false;
 await ui.click('.ana-source-actions button','Atualizar pelo Sheets');await ui.settle(()=>ui.container.querySelector('button[aria-label="Detalhes do material 001-A"]'));
 await ui.click('button[aria-label="Detalhes do material 001-A"]');
 const panel=ui.container.querySelector('.ana-material-migos');assert.match(panel.textContent,/Documento não informado/);
 assert.match(panel.textContent,/Alguns lançamentos não informam documento/);assert.equal(panel.querySelector('.ana-migos-doc-number button'),null);
 assert.match(panel.textContent,/UM não informada/);ui.assertHealthy();
});
function checkEmailResponse(url,init){
 if(url.pathname==='/api/ana-source')return url.searchParams.get('sheet')==='KOB1'
  ?gviz(['Ordem','Material','Qtd.total entrada','Unidade'],[[bom.ops[0],'001-A',2,'PCS'],[bom.ops[1],'001-A',5,'PCS'],['19000009999','OUTSIDE',100,'PCS']])
  :gviz(['Ordem','Material','BOM QTY','Unidade'],[[bom.ops[0],'001-A',3,'PCS'],[bom.ops[1],'001-A',3,'PCS'],['19000009999','OUTSIDE',1,'PCS']]);
 if(url.pathname==='/api/ana-notes'&&url.searchParams.has('ops')){
  const ops=JSON.parse(url.searchParams.get('ops'));
  return Response.json({notes:ops.includes(bom.ops[0])?[{seq:1,id:'email-n1',op:bom.ops[0],material:'001-A',text:'Conferir baixa no SAP.',author_role:'admin',created_at:'2026-11-13T10:00:00Z'}]:[],revision:1,nextAfter:null});
 }
 if(url.pathname==='/api/ana-explanations')return Response.json({revisions:{'email-n1':'Conferir a baixa no SAP.'},unchanged:[]});
 return apiResponse(url,init);
}

test('CHECK BOMS: BOM × OP e-mail prepares a reviewed Outlook draft with only the selected BOM, explanations and spreadsheet attachment',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond:checkEmailResponse});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions .ana-email-button'));
 assert.equal(ui.container.querySelector('.ana-source-actions .ana-email-button').disabled,true);
 await ui.click('.ana-source-actions button','Consultar Sheets');await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 assert.equal(ui.container.querySelector('.ana-source-actions .ana-email-button').disabled,false);
 await ui.click('.ana-source-actions .ana-email-button');
 await ui.settle(()=>document.querySelector('.ana-email-dialog iframe')&&document.querySelector('.ana-email-explanations-status'));
 const preview=document.querySelector('.ana-email-dialog iframe').getAttribute('srcdoc');
 assert.match(preview,/BOM de teste.*Teste 39/);assert.match(preview,/19000002315/);assert.match(preview,/19000002316/);
 assert.match(preview,/Conferir a baixa no SAP/);assert.doesNotMatch(preview,/19000009999|OUTSIDE/);
 assert.match(preview,/Dear all,/);assert.match(preview,/各位好/);assert.match(document.querySelector('.ana-email-count').textContent,/2 itens em 2 OPs/);
 const saved=[];t.mock.method(URL,'createObjectURL',blob=>{saved.push(blob);return 'blob:check-email';});t.mock.method(URL,'revokeObjectURL',()=>{});
 t.mock.method(window.HTMLAnchorElement.prototype,'click',()=>{});
 await typeInto(document.querySelector('.ana-email-dialog input[type=email]'),'conferencia@empresa.test');
 await pressIn(ui,'.ana-email-dialog .scrap-actions button','E-mail pronto (Outlook)');
 await ui.settle(()=>saved.some(blob=>blob.type==='message/rfc822'));
 const eml=await saved.find(blob=>blob.type==='message/rfc822').text();
 assert.match(eml,/^X-Unsent: 1\r\nTo: conferencia@empresa\.test\r\nSubject: CHECK BOMS\r\n/);
 assert.match(eml,/application\/vnd.openxmlformats-officedocument.spreadsheetml.sheet/);assert.match(eml,/Content-Disposition: attachment;/);
 assert.match(document.querySelector('.ana-email-dialog .grafico-email-done').textContent,/E-mail pronto baixado/);
 assert.equal(ui.requests.some(path=>/send|smtp/.test(path)),false);
 await pressIn(ui,'.ana-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.ana-email-dialog'));ui.assertHealthy();
});

test('CHECK BOMS: BOM × OP e-mail respects the selected order, allows all orders and closes when the BOM changes',async t=>{
 const alternate={...bom,id:'consumo:email-next',name:'Outra BOM',ops:['19000005001']};
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url,init){
  if(url.pathname==='/api/data'&&!url.searchParams.get('id'))return Response.json([{...bom,rows:undefined},{...alternate,rows:undefined}]);
  return checkEmailResponse(url,init);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions button:enabled'));
 await ui.click('.ana-source-actions button','Consultar Sheets');await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 const target=[...ui.container.querySelectorAll('.ana-op-card')].find(node=>node.textContent.includes(bom.ops[0]));assert.ok(target);
 await act(async()=>target.click());await ui.settle(()=>ui.container.querySelector('.ana-material-actions .ana-email-button'));
 await ui.click('.ana-material-actions .ana-email-button','E-mail da OP');
 await ui.settle(()=>document.querySelector('.ana-email-dialog iframe')&&document.querySelector('.ana-email-explanations-status'));
 const preview=()=>document.querySelector('.ana-email-dialog iframe').getAttribute('srcdoc');
 assert.match(preview(),/19000002315/);assert.doesNotMatch(preview(),/19000002316/);assert.match(preview(),/abaixo da BOM/);
 assert.match(document.querySelector('.ana-email-count').textContent,/1 item em 1 OP/);
 const all=[...document.querySelectorAll('.ana-email-dialog label')].find(label=>label.textContent.includes('Todas as OPs da leitura')).querySelector('input');
 await act(async()=>all.click());await ui.settle(()=>document.querySelector('.ana-email-count').textContent.includes('2 itens'));
 assert.match(preview(),/19000002316/);
 const selector=ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]');
 await act(async()=>{selector.value=alternate.id;selector.dispatchEvent(new Event('change',{bubbles:true}));});
 await ui.settle(()=>!document.querySelector('.ana-email-dialog'));
 assert.equal(ui.container.querySelector('.ana-source-actions .ana-email-button').disabled,true);ui.assertHealthy();
});

function stock(id){return {id,name:'Depósito '+id,revision:'',source:'Fixture local',version:'test',
 rows:[{id:'s1',material:'001-A',description:'Material de teste',unit:'PCS',center:'BR02',depot:id,quantity:9,value:18}]};}

test('SAP por OP: ignora ZPP009 e OK manual e preserva a quantidade cadastrada',async t=>{
 const op='19000004034',current={...bom,ops:[op],rows:[
  {id:'tirreno',material:'11242550-00',description:'TIRRENO',unit:'KG',classification:'C',required:15,consumption:{[op]:null}},
  {id:'plate',material:'19996884-00',description:'PLACA',unit:'PCS',classification:'C',required:15,consumption:{[op]:null}}
 ]};
 let missingUnit=false;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&(!id||id.startsWith('consumo:')))return Response.json(id?current:[{...current,rows:undefined}]);
  if(url.pathname==='/api/checks')return Response.json({role:'viewer',revision:1,checks:{[op+'|11242550-00|KG']:true}});
  if(url.pathname==='/api/ana-source')return gviz(['Ordem','Material','BOM QTY','Unidade'],[[op,'11242550-00',8,'KG'],[op,'12048739-00',18,'M'],[op,'19996884-00',1,'PCS']]);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return Response.json({orders:[op],rows:[
   {Material:'11242550-00',Ordem:op,Quantidade:0,'Tipo de movimento':'261',Centro:'BR02','UM básica':missingUnit?'':'KG'},
   {Material:'19996884-00',Ordem:op,Quantidade:-1,'Tipo de movimento':'261',Centro:'BR02','UM básica':'PCS'}
  ]},{headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':'2026-11-16T10:00:00Z'}});
  return apiResponse(url);
 }});

 await ui.settle(()=>ui.container.querySelector('button[aria-label="Atualizar dados"]:enabled'));
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.view-tabs button','Pendências por OP');
 await ui.settle(()=>ui.container.querySelectorAll('.shortage-scroll tbody tr').length===2);
 const row=code=>[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(node=>node.querySelector('.code')?.textContent===code);
 assert.equal(row('11242550-00').cells[2].firstChild.textContent,'15');
 assert.equal(row('19996884-00').cells[2].firstChild.textContent,'15');
 assert.equal(row('12048739-00'),undefined);
 assert.match(row('11242550-00').cells[0].textContent,/Não consumido/);
 assert.match(row('19996884-00').cells[0].textContent,/Parcial/);
 assert.doesNotMatch(row('11242550-00').textContent,/OK · administrador/);
 assert.ok(!ui.container.querySelector('.sap-planning-note'));
 assert.ok(!ui.requests.some(url=>url.includes('/api/ana-source')||url.includes('id=scrap')));
 ui.assertHealthy();
});

function gviz(headers,rows){
 return new Response('google.visualization.Query.setResponse('+JSON.stringify({status:'ok',table:{
  cols:headers.map(label=>({label})),rows:rows.map(values=>({c:values.map(v=>({v}))}))}})+');',{
  headers:{'X-Source-Format':'gviz','X-Source-Read-At':'2026-09-25T10:00:00Z','Content-Type':'application/javascript'}});
}
function apiResponse(url){
 if(url.pathname==='/api/data'){
  const id=url.searchParams.get('id');
  return Response.json(id?(id.startsWith('consumo:')?bom:stock(id)):[{...bom,rows:undefined}]);
 }
 if(url.pathname==='/api/ana-notes')return Response.json({notes:[],revision:0,canWrite:false,nextBefore:null});
 if(url.pathname==='/api/plan-boms')return Response.json(url.searchParams.get('id')?{error:'x'}:{plans:[],canEdit:false});
 if(url.pathname==='/api/session')return Response.json({role:'viewer'});
 if(url.pathname==='/api/op-status')return Response.json({statuses:{},revision:0,canEdit:false});
 if(url.pathname==='/api/chassis')return Response.json({canImport:false,control:null});
 if(url.pathname==='/api/part-flags')return Response.json({flags:[],canEdit:false});
 if(url.pathname==='/api/supply-audit')return Response.json({audit:null,canEdit:false});
 if(url.pathname==='/api/checks')return Response.json({role:'viewer',revision:1,checks:{}});
 if(url.pathname==='/api/coois')return Response.json({error:'A planilha precisa ter uma aba COOIS'},{status:422});
 if(url.pathname==='/api/automatic'){
  const id=url.searchParams.get('id');
  if(id==='scrap')return Response.json({error:'A aba SCRAP não está disponível.'},{status:422});
  if(id.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
   ['001-A','19000002315',-3,261,'BR02'],['001-A','19000002316',-2,261,'BR02']]);
  return gviz(['Material','Texto breve material','UM básica','Centro','Utilização livre','Val.utiliz.livre'],[
   ['001-A','Material de teste','PCS','BR02',9,18]]);
 }
 if(url.pathname==='/api/ana-source'){
  const sheet=url.searchParams.get('sheet');
  if(sheet==='KOB1')return gviz(['Ordem','Material','Qtd.total entrada'],[['19000002315','001-A',3]]);
  if(sheet==='ZPP009')return gviz(['Ordem','Material','BOM QTY'],[['19000002315','001-A',3]]);
  if(sheet==='MM60')return gviz(['Material','Preço'],[['001-A',2]]);
  return Response.json({error:'COOIS não configurada no teste'},{status:422});
 }
 throw Error('Request inesperado: '+url.href);
}

async function mount(t,{url='https://portal.test/',respond=apiResponse,element,compact=false,storage={}}={}){
 const dom=new JSDOM('<!doctype html><div id="root"></div>',{url,pretendToBeVisual:true});
 for(const [key,value] of Object.entries(storage))dom.window.localStorage.setItem(key,value);
 const win=dom.window,previous=new Map();
 function install(key,value){previous.set(key,Object.getOwnPropertyDescriptor(globalThis,key));Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});}
 for(const key of ['window','document','navigator','location','history','Document','Element','Node','NodeFilter','DocumentFragment','MutationObserver','CustomEvent','Event','MouseEvent','KeyboardEvent','FocusEvent',...Object.getOwnPropertyNames(win).filter(key=>/^(HTML|SVG).*Element$/.test(key))]){
  install(key,key==='window'?win:win[key]);
 }
 install('getComputedStyle',win.getComputedStyle.bind(win));
 install('requestAnimationFrame',win.requestAnimationFrame.bind(win));
 install('cancelAnimationFrame',win.cancelAnimationFrame.bind(win));
 install('IS_REACT_ACT_ENVIRONMENT',true);
 win.matchMedia=query=>({matches:compact&&query.includes('max-width: 1100px'),addEventListener(){},removeEventListener(){},addListener(){},removeListener(){}});
 win.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 win.HTMLDialogElement.prototype.close=function(){this.open=false;};
 if(!Portal){
  // Radix and React inspect DOM availability at module initialization.
  createRoot=require('react-dom/client').createRoot;
  Portal=require(temp+'/portal.cjs').default;
 }
 const requests=[],errors=[];
 install('fetch',async(input,init)=>{const parsed=new URL(String(input),url);requests.push(parsed.pathname+parsed.search);return respond(parsed,init);});
 t.mock.method(console,'error',(...args)=>errors.push(args.map(String).join(' ')));
 const container=win.document.getElementById('root'),root=createRoot(container);
 t.after(async()=>{
  await act(async()=>root.unmount());dom.window.close();
  for(const [key,descriptor] of previous){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
 });
 await act(async()=>root.render(element||React.createElement(ErrorBoundary,null,React.createElement(Portal))));
 if(!element&&container.querySelector('.app-recovery'))assert.fail(errors.join('\n'));
 async function settle(predicate=()=>true){
  for(let i=0;i<40;i++){
   await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5));});
   if(predicate())return;
  }
  assert.fail('A interface não chegou ao estado esperado: '+container.textContent.slice(0,600)+'\n'+errors.join('\n'));
 }
 async function click(selector,label){
  const button=[...container.querySelectorAll(selector)].find(node=>label?node.textContent.trim()===label:true);
  assert.ok(button,`Botão ausente: ${selector} ${label||''}`);
  await act(async()=>{button.dispatchEvent(new win.MouseEvent('mousedown',{bubbles:true,button:0}));button.dispatchEvent(new win.MouseEvent('click',{bubbles:true,button:0}));});
  await settle();
 }
 function assertHealthy(){
  assert.equal(container.querySelector('.app-recovery'),null,'A interface caiu no tratamento de erro');
  assert.equal(errors.filter(message=>/TypeError|ReferenceError|Falha ao exibir|not wrapped in act/.test(message)).length,0,errors.join('\n'));
 }
 return {container,requests,errors,settle,click,assertHealthy};
}

async function openConsumption(ui){
 await ui.settle(()=>ui.container.querySelector('.op-progress-mode'));
 await ui.click('.op-progress-mode button','Consumo por classe');
 await ui.settle(()=>ui.container.querySelector('.op-progress-svg'));
}

test('Assistente PCP abre a partir do aviso do Check BOMs com o guia da etapa',async t=>{
 const perguntas=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url,init){
  if(url.pathname==='/api/ana-source')return Response.json({error:'Fonte indisponível no teste'},{status:422});
  if(url.pathname==='/api/pcp-assistant'){
   perguntas.push(JSON.parse(init.body));
   return Response.json({guide:'base-incompleta',interpreted:false,confirmed:false,canRemember:false});
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions'));
 assert.match(ui.container.querySelector('.pcp-assistant-launcher').textContent,/Assistente PCP/);
 await ui.click('.ana-source-actions button','Consultar Sheets');
 await ui.settle(()=>ui.container.querySelector('[role="alert"] .pcp-help-button'));
 await ui.click('[role="alert"] .pcp-help-button','Ver ajuda');
 await ui.settle(()=>document.querySelector('.pcp-assistant-guide'));
 const panel=document.querySelector('.pcp-assistant-panel');
 assert.doesNotMatch(panel.className,/translate-[xy]-\[-50%\]/);
 assert.match(panel.querySelector('.pcp-assistant-context').textContent,/Check BOMs/);
 assert.match(panel.querySelector('.pcp-assistant-guide').textContent,/diferença fica em branco/);
 assert.deepEqual(perguntas,[{question:'Investigar uma OP com base incompleta',guide:'base-incompleta',screen:'ana'}]);
 assert.doesNotMatch(panel.textContent,/Resolveu para mim/);
 await act(async()=>panel.querySelector('.pcp-assistant-close').click());
 await ui.settle(()=>!document.querySelector('.pcp-assistant-panel'));
 assert.ok(ui.container.querySelector('[role="alert"] .pcp-help-button'));
 ui.assertHealthy();
});

test('Assistente PCP usa a OP selecionada e mostra o documento lido da MB51',async t=>{
 const op=bom.ops[0];
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')==='consumo:pcp-migos'){
   const row={Ordem:op,Material:'001-A',Quantidade:-1,'Tipo de movimento':'261',Centro:'BR02','UM básica':'PCS','Doc.material':'4900000123','Ano doc.material':'2026','Item doc.material':'1'};
   return Response.json({orders:[op],rows:[row]},{
    headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':'2026-11-10T09:00:00Z'}
   });
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.ana-source-actions'));
 await ui.click('.ana-source-actions button','Consultar Sheets');
 await ui.settle(()=>ui.container.querySelector('.ana-op-card'));
 const selectedCard=[...ui.container.querySelectorAll('.ana-op-card')].find(button=>button.textContent.includes(op));
 assert.ok(selectedCard);await act(async()=>selectedCard.click());
 await ui.click('.pcp-assistant-launcher');
 const panel=document.querySelector('.pcp-assistant-panel');
 const shortcut=[...panel.querySelectorAll('button')].find(button=>button.textContent.includes('MIGOs da OP selecionada'));
 assert.ok(shortcut);
 await act(async()=>shortcut.click());
 await ui.settle(()=>panel.textContent.includes('4900000123'));
 assert.match(panel.textContent,/1 MIGO identificado na OP/);
 assert.equal(ui.requests.some(url=>url==='/api/pcp-assistant'),false);
 await act(async()=>panel.querySelector('.pcp-assistant-close').click());
 await ui.settle(()=>!document.querySelector('.pcp-assistant-panel'));
 ui.assertHealthy();
});

function materialsMigoApi(url){
 if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({...bom,rows:[...bom.rows,{id:'manual',material:'MANUAL-1',description:'Peça incluída por OP',unit:'PCS',classification:'A',required:2,consumption:{},applicableOps:[bom.ops[1]]}]});
 if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:')){
  const headers=['Material','Ordem','Quantidade','Tipo de movimento','Centro','Doc.material','Item doc.material','Ano doc.material','Data de lançamento','Depósito','UM básica','Texto breve material'];
  const movement=(material,op,qty,type,doc)=>[material,op,qty,type,'BR02',doc,1,2026,'Date(2026,9,26)',7000,'PCS','Descrição SAP'];
  const movements=Array.from({length:6},(_,index)=>movement('001-A',bom.ops[0],1,261,'4900100'+index));
  movements.push([...movements[5]],movement('001-A',bom.ops[0],3,262,'49001006'),movement('001-A',bom.ops[1],1,261,'49002000'),movement('MANUAL-1',bom.ops[1],2,261,'49003000'),movement('EXTRA-1',bom.ops[0],4,261,'49004000'));
  return gviz(headers,movements);
 }
 return apiResponse(url);
}

test('MIGOs: aba está disponível antes da atualização e o link direto mantém a seleção',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&aba=materials'});
 await ui.settle(()=>ui.container.querySelector('.shortages'));
 assert.equal(ui.container.querySelector('.view-tabs button[aria-pressed=true]').textContent,'Todos os materiais / MIGOs');
 assert.match(ui.container.querySelector('.shortages h2').textContent,/Todos os materiais/);
 assert.match(ui.container.querySelector('.source-wait').textContent,/Atualizar/);
 assert.equal(ui.requests.some(url=>url.includes('/api/automatic')),false);
 await ui.click('.view-tabs button','Pendências por OP');
 await ui.click('.view-tabs button','Todos os materiais / MIGOs');
 assert.equal(new URL(location.href).searchParams.get('aba'),'materials');ui.assertHealthy();
});

test('MIGOs: todos os materiais e OPs, status, busca por documento e lista completa sem novas leituras',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&aba=materials',respond:materialsMigoApi});
 await ui.settle(()=>ui.container.querySelector('.shortages'));
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===6);
 const find=(material,op)=>[...ui.container.querySelectorAll('.mb51-material-row')].find(row=>row.dataset.material===material&&row.dataset.op===op);
 const complete=find('001-A',bom.ops[0]),pending=find('001-A',bom.ops[1]);
 assert.match(complete.querySelector('.mb51-status').textContent,/Atendido no SAP/);
 assert.match(pending.querySelector('.mb51-status').textContent,/Diferença de consumo/);
 assert.deepEqual([...complete.children].slice(4,9).map(cell=>cell.textContent.trim()),['3','6','3','3','0']);
 assert.equal(find('MANUAL-1',bom.ops[0]),undefined);assert.match(find('MANUAL-1',bom.ops[1]).textContent,/Incluído manualmente/);
 assert.match(find('EXTRA-1',bom.ops[0]).querySelector('.mb51-status').textContent,/Fora da BOM/);
 assert.match(find('EXTRA-1',bom.ops[0]).querySelector('.mb51-material-name').textContent,/Descrição SAP/);
 const reads=ui.requests.filter(url=>url.includes('/api/automatic')).length;
 await ui.click('.op-select');
 assert.ok(ui.container.querySelector('.mb51-materials'),'Escolher OP mantém a aba de todos os materiais');
 assert.equal(ui.container.querySelectorAll('.mb51-material-row').length,3);
 await typeInto(ui.container.querySelector('input[aria-label="Buscar material, OP, MIGO ou usuário"]'),'49001006');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===1);
 await ui.click('.mb51-migos summary');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-migo-list tbody tr').length===7);
 assert.match(ui.container.querySelector('.mb51-migo-list').textContent,/49001006/);
 assert.match(ui.container.querySelector('.mb51-migo-list').textContent,/26\/10\/2026/);
 assert.match(ui.container.querySelector('.mb51-migo-list').textContent,/Estorno 262/);
 assert.equal(ui.requests.filter(url=>url.includes('/api/automatic')).length,reads);
 await typeInto(ui.container.querySelector('input[aria-label="Buscar material, OP, MIGO ou usuário"]'),'nao-existe');
 await ui.settle(()=>ui.container.querySelector('.mb51-materials .empty'));
 assert.match(ui.container.querySelector('.mb51-materials .empty').textContent,/Nenhum material ou MIGO/);ui.assertHealthy();
});

test('MIGOs: Excel respeita filtros e exporta todos os documentos com sinal de estorno',async t=>{
 let downloaded;
 excelDownloadHandler=(book,name)=>{downloaded={name,book:xlsx.read(xlsx.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer'})};};t.after(()=>{excelDownloadHandler=null;});
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&aba=materials',respond:materialsMigoApi});
 await ui.settle(()=>ui.container.querySelector('.shortages'));
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===6);
 await typeInto(ui.container.querySelector('input[aria-label="Buscar material, OP, MIGO ou usuário"]'),'001-A');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===2);
 await ui.click('.shortages .actions button','Exportar resumo');await ui.settle(()=>downloaded);
 assert.equal(downloaded.name,'Materiais-OPs-MIGOs.xlsx');
 const rows=xlsx.utils.sheet_to_json(downloaded.book.Sheets.Materiais_OPs),documents=xlsx.utils.sheet_to_json(downloaded.book.Sheets.MIGOs_MB51);
 assert.equal(rows.length,2);assert.equal(documents.length,8);
 assert.ok(documents.every(row=>row.SAP==='001-A'));
 const reversal=documents.find(row=>row.MIGO==='49001006');
 assert.deepEqual([reversal.Movimento,reversal['Quantidade com sinal'],reversal.Ano,reversal.Data,reversal.UMB],['262',-3,'2026','26/10/2026','PCS']);ui.assertHealthy();
});

test('MIGOs: paginação e filtro de classe mantêm o conjunto de materiais correto',async t=>{
 const source={...bom,rows:Array.from({length:30},(_,index)=>({...bom.rows[0],id:String(index),material:'M'+String(index).padStart(3,'0'),classification:index%2?'A':'C'}))};
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&aba=materials',respond(url){
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],source.rows.map(row=>[row.material,bom.ops[0],-3,261,'BR02']));
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.shortages'));await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===25);
 await ui.click('.mb51-materials .table-footer button','Próxima');
 assert.equal(ui.container.querySelector('.mb51-materials .table-footer div span').textContent,'2 / 3');
 await typeInto(ui.container.querySelector('input[aria-label="Buscar material, OP, MIGO ou usuário"]'),'M029');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===2);
 assert.equal(ui.container.querySelector('.mb51-materials .table-footer div span').textContent,'1 / 1');
 assert.ok([...ui.container.querySelectorAll('.mb51-material-row')].every(row=>row.dataset.material==='M029'));
 await typeInto(ui.container.querySelector('select[aria-label="Classe"]'),'C');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===0);ui.assertHealthy();
});

test('a BOM não derruba a tela inicial após a resposta da API',async t=>{
 const ui=await mount(t);await ui.settle(()=>ui.container.querySelector('.op-status-svg'));
 assert.match(ui.container.textContent,/BOM de teste/);
 assert.equal(ui.container.querySelector('.main-nav [data-state=active]').textContent,'Gráfico');
 assert.match(ui.container.querySelector('button[aria-label="Atualizar dados"]').textContent,/Atualizar dados/);
 assert.equal(ui.container.querySelector('.main-panel'),null,'A tabela inativa não deve ser montada');
 assert.equal(ui.requests.some(url=>/automatic|coois|ana-source/.test(url)),false,'A atualização permanece manual');
 ui.assertHealthy();
});

test('BOM, visão geral, pendências, depósitos e CHECK BOMS navegam sem erro',async t=>{
 const ui=await mount(t);
 await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.click('.view-tabs button','BOM × OP');
 assert.match(ui.container.querySelector('.main-panel').textContent,/001-A/);
 await ui.click('.view-tabs button','Pendências por OP');
 assert.equal(ui.container.querySelector('.main-panel'),null);
 await ui.click('.view-tabs button','Visão geral');
 assert.equal([...ui.container.querySelectorAll('.main-nav [role="tab"]')].some(tab=>/1300|ADITIVOS/.test(tab.textContent)),false,'Aba 1300 removida');
 for(const depot of ['7000','2000','1500']){
  await ui.click('[role="tab"]',depot);
  assert.equal(ui.container.querySelector('h1').textContent,'DEPÓSITO '+depot);
  assert.match(ui.container.querySelector('.main-panel').textContent,/001-A/);
 }
 await ui.click('[role="tab"]','Check BOMs');
 await ui.settle(()=>ui.container.textContent.includes('CHECK BOMS ainda não foi carregado'));
 assert.equal(ui.container.querySelector('.main-panel'),null);
 assert.equal(ui.requests.some(url=>/automatic|coois|ana-source/.test(url)),false);
 await ui.click('[role="tab"]','BOM × OP');
 ui.assertHealthy();
});

test('a atualização manual monta as pendências e o check da Ana',async t=>{
 const ui=await mount(t);
 await ui.click('button[aria-label="Atualizar dados"]');
 await openConsumption(ui);
 assert.ok(ui.requests.some(url=>url.startsWith('/api/automatic')));
 await ui.click('[role="tab"]','Check BOMs');
 await ui.settle(()=>ui.container.textContent.includes('Atualizar conferência'));
 await ui.click('.ana-actions button','Atualizar conferência');
 await ui.settle(()=>ui.container.querySelector('.ana-table tbody tr'));
 assert.match(ui.container.querySelector('.ana-table tbody').textContent,/Sem diferenças/);
 ui.assertHealthy();
});

test('erro na API é exibido e permite tentar novamente',async t=>{
 let fail=true;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url){return fail&&url.pathname==='/api/data'&&url.search?Response.json({error:'Banco indisponível'},{status:503}):apiResponse(url);}});
 assert.match(ui.container.textContent,/Banco indisponível/);
 fail=false;await ui.click('[role="alert"] button','Tentar novamente');
 assert.match(ui.container.textContent,/BOM de teste/);
 ui.assertHealthy();
});

test('gráfico consolidado usa a leitura manual e abre apenas os materiais da OP clicada',async t=>{
 const ui=await mount(t,{respond(url){
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
   ['001-A','19000002315',-3,261,'BR02'],['001-A','19000002316',-2,261,'BR02'],
   ['11242550-00','19000002315',-15,261,'BR02'],['11242550-00','19000002316',-15,261,'BR02']]);
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');
 await openConsumption(ui);
 const before=ui.requests.filter(url=>/automatic|coois/.test(url)).length;
 await ui.click('.main-nav [role="tab"]','Gráfico');
 await openConsumption(ui);
 assert.equal(ui.container.querySelectorAll('.op-progress-group').length,2);
 assert.equal(ui.container.querySelectorAll('.op-progress-svg').length,1);
 assert.match(ui.container.querySelector('.op-progress-svg').textContent,/100%/);
 assert.equal(ui.container.querySelector('.op-rail'),null);
 assert.equal(ui.requests.filter(url=>/automatic|coois/.test(url)).length,before);
 await ui.click('.op-progress-group[aria-label^="Abrir OP 19000002316"]');
 assert.equal(ui.container.querySelector('.main-nav [data-state=active]').textContent,'BOM × OP');
 assert.match(location.search,/modulo=consumo/);
 const rows=ui.container.querySelectorAll('.shortage-scroll tbody tr');
 assert.equal(rows.length,1);assert.match(rows[0].textContent,/19000002316/);assert.match(rows[0].textContent,/001-A/);
 await ui.click('.main-nav [role="tab"]','Gráfico');
 await openConsumption(ui);
 assert.equal(ui.container.querySelectorAll('.op-progress-group').length,2);
 assert.match(location.search,/modulo=grafico/);
 await ui.click('.op-progress-group[aria-label^="Abrir OP 19000002315"]');
 assert.equal(ui.container.querySelectorAll('.shortage-scroll tbody tr').length,2);
 assert.match(ui.container.querySelector('.shortages .panel-head h2').textContent,/Atendidos/);
 ui.assertHealthy();
});

test('o gráfico limita a renderização e permite filtrar todas as OPs',async t=>{
 const ops=Array.from({length:20},(_,i)=>String(19000002315+i));
 const source={...bom,ops};
 const ui=await mount(t,{respond(url){
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],ops.map(op=>['001-A',op,-2,261,'BR02']));
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');
 await openConsumption(ui);
 await ui.click('.main-nav [role="tab"]','Gráfico');
 assert.equal(ui.container.querySelectorAll('.op-progress-group').length,16);
 await ui.click('button[aria-label="Próximas OPs no gráfico"]');
 assert.equal(ui.container.querySelectorAll('.op-progress-group').length,4);
 const select=ui.container.querySelector('select[aria-label="Situação das OPs no gráfico"]');
 await act(async()=>{select.value='pending';select.dispatchEvent(new Event('change',{bubbles:true}));});
 assert.equal(ui.container.querySelectorAll('.op-progress-group').length,16);
 ui.assertHealthy();
});

test('CHECK BOMS aceita os grupos nativos do SAP, filtra OP e funciona sem MM60',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname!=='/api/ana-source')return apiResponse(url);
  const sheet=url.searchParams.get('sheet');
  if(sheet==='KOB1')return gviz(['Ordem','Material','Qtd.total entrada','Unid.medida lançamento'],[
   [19000002315,'',387,'MIN'],[19000002315,'15875588-00',5,'PCS'],[19000002316,'15875588-00',4,'PCS']]);
  if(sheet==='ZPP009')return gviz(['WERKS','Pro. No.','SAP No.','Description','Planning QTY','Issued QTY','BOM QTY'],[
   ['BR02',19000002315,'19006834-00','CHASSIS',1,1,0],[null,null,'15875588-00','Bateria',0,0,5],
   ['BR02',19000002316,'19006834-00','CHASSIS',1,1,0],[null,null,'15875588-00','Bateria',0,0,5]]);
  return Response.json({error:'Aba opcional indisponível'},{status:422});
 }});
 await ui.settle(()=>ui.container.textContent.includes('Atualizar conferência'));
 assert.equal(ui.requests.some(url=>url.includes('ana-source')),false);
 await ui.click('.ana-actions button','Atualizar conferência');
 await ui.settle(()=>ui.container.querySelectorAll('.ana-table tbody tr').length===2);
 assert.equal(ui.container.querySelectorAll('.ana-row.complete').length,1);
 assert.equal(ui.container.querySelectorAll('.ana-row.shortage').length,1);
 assert.equal(ui.container.querySelector('.ana-stats article:last-child strong').textContent,'—');
 assert.match(ui.container.textContent,/MM60 indisponível/);
 assert.match(ui.container.querySelector('.ana-reading').textContent,/2 componentes associados/);
 const orderSelect=ui.container.querySelector('.ana-select select');
 await act(async()=>{orderSelect.value='19000002315';orderSelect.dispatchEvent(new Event('change',{bubbles:true}));});
 assert.equal(ui.container.querySelectorAll('.ana-table tbody tr').length,1);
 assert.match(ui.container.querySelector('.ana-table tbody').textContent,/Sem diferenças/);
 assert.equal(ui.container.querySelector('.ana-stats article:first-child strong').textContent,'1');
 ui.assertHealthy();
});

test('CHECK BOMS escolhe BOM e limita totais, cobertura, CSV e e-mail às suas OPs sem reler SAP',async t=>{
 const next={id:'consumo:ana-1363',name:'BC22S02',revision:'BOM 1363',ops:['19000009001','19000009999']};
 const respond=url=>{
  if(url.pathname==='/api/data'&&!url.searchParams.get('id'))return Response.json([{...bom,rows:undefined},next]);
  if(url.pathname==='/api/ana-source'){
   const sheet=url.searchParams.get('sheet');
   if(sheet==='MM60')return gviz(['Material','Preço','Moeda'],[['001-A',2,'BRL']]);
   if(sheet==='KOB1')return gviz(['Ordem','Material','Qtd.total entrada','Unid.medida lançamento'],[['19000002315','001-A',3,'PCS'],['19000009001','001-A',1,'PCS'],['19000008888','001-A',0,'PCS']]);
   if(sheet==='ZPP009')return gviz(['Ordem','Material','BOM QTY','Unidade'],[['19000002315','001-A',3,'PCS'],['19000009001','001-A',3,'PCS'],['19000008888','001-A',1000,'PCS']]);
  }
  return apiResponse(url);
 };
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond});
 await ui.settle(()=>ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"] option[value="'+next.id+'"]'));
 const select=ui.container.querySelector('select[aria-label="BOM do CHECK BOMS"]');
 const choose=async value=>{await act(async()=>{select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));});await ui.settle();};
 await choose(next.id);assert.equal(ui.requests.some(url=>url.includes('ana-source')),false);
 await ui.click('.ana-actions button','Atualizar conferência');
 await ui.settle(()=>ui.container.querySelector('.ana-row.shortage'));
 assert.equal(ui.container.querySelectorAll('.ana-row').length,1);
 assert.match(ui.container.querySelector('.ana-table tbody').textContent,/19000009001/);
 assert.doesNotMatch(ui.container.querySelector('.ana-table tbody').textContent,/19000008888|19000002315/);
 assert.equal(ui.container.querySelector('.ana-stats article:first-child strong').textContent,'1');
 assert.match(ui.container.querySelector('.ana-financial').textContent,/-R\$\s*4,00/);
 assert.match(ui.container.querySelector('.ana-check').textContent,/19000009999.*não geram falta/);
 assert.equal(new URL(location.href).searchParams.get('bom'),next.id);
 const reads=ui.requests.filter(url=>url.includes('ana-source')).length;
 const blobs=[];t.mock.method(URL,'createObjectURL',blob=>{blobs.push(blob);return 'blob:csv';});
 t.mock.method(URL,'revokeObjectURL',()=>{});t.mock.method(window.HTMLAnchorElement.prototype,'click',()=>{});
 await ui.click('.ana-actions button','Exportar CSV');
 const csv=await blobs[0].text();assert.match(csv,/BOM 1363/);assert.match(csv,/19000009001/);assert.doesNotMatch(csv,/19000008888/);
 await ui.click('.ana-email-button');await ui.settle(()=>document.querySelector('.ana-email-dialog iframe'));
 const preview=document.querySelector('.ana-email-dialog iframe').getAttribute('srcdoc');
 assert.match(preview,/BOM BC22S02 — BOM 1363/);assert.match(preview,/19000009001/);assert.doesNotMatch(preview,/19000008888/);
 await pressIn(ui,'.ana-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.ana-email-dialog'));
 await choose('all');assert.equal(ui.container.querySelectorAll('.ana-row').length,3);
 await choose(bom.id);assert.equal(ui.container.querySelectorAll('.ana-row').length,1);assert.match(ui.container.querySelector('.ana-row').textContent,/19000002315/);
 assert.equal(ui.requests.filter(url=>url.includes('ana-source')).length,reads);
 ui.assertHealthy();
});

test('resposta antiga da BOM não sobrescreve o CHECK BOMS',async t=>{
 let resolveBom;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url){return url.pathname==='/api/data'&&url.search?new Promise(resolve=>{resolveBom=resolve;}):apiResponse(url);}});
 assert.match(ui.container.textContent,/Carregando a BOM salva/);
 await ui.click('[role="tab"]','Check BOMs');
 await act(async()=>resolveBom(Response.json(bom)));
 await ui.settle(()=>ui.container.querySelector('.ana-review'));
 assert.equal(ui.container.querySelector('.main-panel'),null);
 assert.equal(ui.container.querySelector('h1').textContent,'Check BOMs');
 ui.assertHealthy();
});

test('CHECK BOMS apresenta o valor calculado da KOB1 e identifica a moeda ausente da ZPP009',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname!=='/api/ana-source')return apiResponse(url);
  const sheet=url.searchParams.get('sheet');
  if(sheet==='KOB1')return gviz(['Ordem','Material','Qtd.total entrada','Valor/moed.transação','Moeda da transação'],[
   [2315,'PART',4,40,'BRL'],[2315,'',387,33088.50,'BRL']]);
  if(sheet==='ZPP009')return gviz(['Ordem','Material','BOM QTY','Input Cost','Actual input of raw material'],[
   [2315,'PART',5,-40,-4],[2315,'ZPP-PART',2,-5,-1]]);
  return Response.json({error:'Aba opcional indisponível'},{status:422});
 }});
 await ui.settle(()=>ui.container.textContent.includes('Atualizar conferência'));
 await ui.click('.ana-actions button','Atualizar conferência');
 await ui.settle(()=>ui.container.querySelectorAll('.ana-table tbody tr').length===2);
 const rows=[...ui.container.querySelectorAll('.ana-table tbody tr')];
 const part=rows.find(row=>row.querySelector('td span').textContent==='PART');
 const zpp=rows.find(row=>row.querySelector('td span').textContent==='ZPP-PART');
 assert.match(part.textContent,/R\$\s*10,00/);assert.match(part.textContent,/KOB1 · estimativa/);
 assert.match(part.textContent,/-R\$\s*10,00/);
 assert.match(zpp.textContent,/Moeda não informada/);assert.doesNotMatch(zpp.textContent,/R\$/);
 assert.match(ui.container.querySelector('.ana-financial').textContent,/-R\$\s*10,00/);
 assert.match(ui.container.querySelector('.ana-financial').textContent,/fora dos totais/);
 const details=part.querySelector('.ana-price details');await act(async()=>details.querySelector('summary').click());
 assert.equal(details.open,true);assert.match(details.textContent,/Valor\/moed.transação/);
 ui.assertHealthy();
});

test('falha de renderização apresenta recuperação, nunca só fundo vazio',async t=>{
 function Broken(){throw Error('Falha de teste');}
 const ui=await mount(t,{element:React.createElement(ErrorBoundary,null,React.createElement(Broken))});
 assert.match(ui.container.textContent,/Não foi possível exibir esta tela/);
 assert.match(ui.container.textContent,/Recarregar site/);
});

test('a barra superior acompanha a tabela e desaparece quando as colunas cabem',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=7000'});
 const body=ui.container.querySelector('.table-scroll-body'),top=ui.container.querySelector('.table-scroll-top');
 assert.ok(body&&top);
 let available=700;
 Object.defineProperty(body,'clientWidth',{configurable:true,get:()=>available});
 Object.defineProperty(body,'scrollWidth',{configurable:true,get:()=>1450});
 await act(async()=>{window.dispatchEvent(new Event('resize'));});
 assert.equal(ui.container.querySelector('.table-scroll-controls').hidden,false);
 assert.equal(top.firstElementChild.style.width,'1450px');
 await act(async()=>{top.scrollLeft=350;top.dispatchEvent(new Event('scroll'));});
 assert.equal(body.scrollLeft,350);
 await act(async()=>{body.scrollLeft=620;body.dispatchEvent(new Event('scroll'));});
 assert.equal(top.scrollLeft,620);
 available=1500;
 await act(async()=>{window.dispatchEvent(new Event('resize'));});
 assert.equal(ui.container.querySelector('.table-scroll-controls').hidden,true);
 ui.assertHealthy();
});

test('o gráfico adapta a quantidade de OPs à largura sem novas consultas',async t=>{
 const ops=Array.from({length:20},(_,i)=>String(19000002315+i));
 const ui=await mount(t,{respond(url){
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({...bom,ops});
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');
 await openConsumption(ui);
 const before=ui.requests.filter(url=>/automatic|coois/.test(url)).length;
 const area=ui.container.querySelector('.op-progress-scroll');
 area.getBoundingClientRect=()=>({width:416});
 await act(async()=>{window.dispatchEvent(new Event('resize'));});
 assert.equal(ui.container.querySelectorAll('.op-progress-group').length,5);
 assert.match(ui.container.querySelector('.op-progress-svg').getAttribute('viewBox'),/^0 0 416 /);
 await ui.click('button[aria-label="Próximas OPs no gráfico"]');
 assert.equal(ui.container.querySelectorAll('.op-progress-group').length,5);
 assert.match(ui.container.querySelector('.op-progress-pagination').textContent,/6–10 de 20/);
 assert.equal(ui.requests.filter(url=>/automatic|coois/.test(url)).length,before);
 ui.assertHealthy();
});


test('falha ao atualizar MB51 esconde o gráfico antigo e não consulta COOIS',async t=>{
 let fail=false;
 const ui=await mount(t,{respond:url=>{
  if(fail&&url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({error:'Extração indisponível'},{status:502});
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await openConsumption(ui);
 fail=true;await ui.click('button[aria-label="Atualizar dados"]');
 assert.equal(ui.container.querySelector('.op-progress-svg'),null);assert.match(ui.container.textContent,/Extração indisponível/);
 assert.equal(ui.requests.some(url=>url.startsWith('/api/coois')),false);ui.assertHealthy();
});

test('administrador colore uma OP e o status persiste ao trocar de tela',async t=>{
 let saved={},revision=0;
 const respond=(url,init)=>{
  if(url.pathname==='/api/op-status'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);saved={...saved,[body.op]:{status:body.status,updatedAt:'2026-09-25'}};revision++;}
   return Response.json({statuses:saved,revision,canEdit:true});
  }
  return apiResponse(url);
 };
 const ui=await mount(t,{respond});await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.main-nav [role="tab"]','BOM × OP');
 const first=()=>ui.container.querySelector('.op-card');
 assert.ok(first().classList.contains('status-not_started'));
 await ui.click('.op-card .op-status-button');await ui.click('.op-status-menu button','Aguardando Warehouse');
 assert.ok(first().classList.contains('status-waiting'));assert.equal(saved['19000002315'].status,'waiting');
 await ui.click('.op-card .op-status-button');await ui.click('.op-status-menu button','Concluída');
 assert.ok(first().classList.contains('status-complete'));
 await ui.click('.main-nav [role="tab"]','Gráfico');assert.match(ui.container.querySelector('.op-manual-summary').textContent,/Concluída/);
 await ui.click('.main-nav [role="tab"]','BOM × OP');assert.ok(first().classList.contains('status-complete'));
 await ui.click('.op-card .op-status-button');await ui.click('.op-status-menu button','Não iniciada');assert.ok(first().classList.contains('status-not_started'));
 ui.assertHealthy();
});

test('falha ao salvar status não apresenta uma OP como concluída',async t=>{
 const ui=await mount(t,{respond:(url,init)=>{
  if(url.pathname==='/api/op-status')return init?.method==='POST'?Response.json({error:'Falha ao salvar status'},{status:503}):Response.json({statuses:{},revision:0,canEdit:true});
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.click('.op-card .op-status-button');await ui.click('.op-status-menu button','Concluída');
 assert.ok(ui.container.querySelector('.op-card').classList.contains('status-not_started'));assert.match(ui.container.textContent,/Falha ao salvar status/);ui.assertHealthy();
});

test('CHECK BOMS não conta OP sem KOB1 como falta e mostra os pares e códigos únicos',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname!=='/api/ana-source')return apiResponse(url);
  const sheet=url.searchParams.get('sheet');
  if(sheet==='KOB1')return gviz(['Ordem','Material','Qtd.total entrada'],[[2315,'A',1],[2316,'A',1]]);
  if(sheet==='ZPP009')return gviz(['Ordem','Material','BOM QTY'],[[2315,'A',2],[2316,'A',2],[2317,'A',100]]);
  if(sheet==='MM60')return gviz(['Material','Preço','Moeda'],[['A',10,'BRL']]);
  return Response.json({error:'COOIS opcional'},{status:422});
 }});
 await ui.click('.ana-actions button','Atualizar conferência');
 await ui.settle(()=>ui.container.querySelectorAll('.ana-table tbody tr').length===3);
 assert.equal(ui.container.querySelectorAll('.ana-row.shortage').length,2);
 assert.equal(ui.container.querySelectorAll('.ana-row.incomplete').length,1);
 assert.match(ui.container.querySelector('.ana-coverage-score').textContent,/2 \/ 3/);
 assert.match(ui.container.querySelector('.ana-stats .featured').textContent,/1 códigos únicos/);
 assert.equal(ui.container.querySelector('.ana-stats .featured strong').textContent,'2');
 assert.match(ui.container.querySelector('.ana-financial').textContent,/-R\$\s*20,00/);
 const absent=ui.container.querySelector('.ana-row.incomplete');
 assert.match(absent.textContent,/Base incompleta/);
 assert.equal(absent.querySelectorAll('td')[6].textContent,'—');
 assert.match(absent.querySelector('.ana-formula').textContent,/0 − 100 = -100/);
 await ui.click('.ana-coverage-alert button','Ver base incompleta');
 assert.equal(ui.container.querySelectorAll('.ana-table tbody tr').length,1);
 assert.match(ui.container.querySelector('.ana-table tbody').textContent,/2317/);
 ui.assertHealthy();
});

test('atualização malsucedida identifica claramente os resultados antigos do CHECK BOMS',async t=>{
 let fail=false;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(fail&&url.pathname==='/api/ana-source')return Response.json({error:'Fonte indisponível'},{status:502});
  return apiResponse(url);
 }});
 await ui.click('.ana-actions button','Atualizar conferência');
 await ui.settle(()=>ui.container.querySelector('.ana-row.complete'));
 fail=true;await ui.click('.ana-actions button','Atualizar conferência');
 await ui.settle(()=>ui.container.querySelector('[role="alert"]'));
 assert.match(ui.container.querySelector('[role="alert"]').textContent,/leitura anterior/);
 assert.match(ui.container.querySelector('[role="alert"]').textContent,/não foram atualizados/);
 assert.equal(ui.container.querySelectorAll('.ana-row.complete').length,1);
 ui.assertHealthy();
});

test('uma OP concluída fica verde e com 100% também no consumo por classe (itens OK contam como atendidos)',async t=>{
 const op='19000002315';
 const rows=[...Array.from({length:19},(_,i)=>({material:'C-'+i,classification:'C',required:1,unit:'PCS'})),
  {material:'11242550-00',classification:'C',required:15,unit:'KG'}].map((row,i)=>({...row,id:String(i),consumption:{[op]:0}}));
 const ui=await mount(t,{respond(url){
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({...bom,ops:[op],rows});
  if(url.pathname==='/api/op-status')return Response.json({statuses:{[op]:{status:'complete',updatedAt:'2026-09-25T12:00:00Z'}},revision:1,canEdit:false});
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
   ...Array.from({length:12},(_,i)=>['C-'+i,op,-1,261,'BR02']),['11242550-00',op,-15,261,'BR02']]);
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelector('.op-status-board'));
 const card=ui.container.querySelector('.op-status-board .status-complete');
 assert.ok(card);assert.match(card.textContent,/Concluída/);assert.match(card.textContent,/100%/);assert.doesNotMatch(card.textContent,/materiais|diferenças/);
 assert.match(ui.container.querySelector('.op-status-svg').textContent,/100%/);
 assert.equal(ui.container.querySelector('.operational-totals .status-complete strong').textContent,'1');
 assert.equal(ui.container.querySelector('.op-progress-svg'),null,'Status da equipe não é um percentual de consumo');
 const requests=ui.requests.filter(url=>url.includes('/api/automatic')).length;
 await openConsumption(ui);
 // Antes eram 65% (só a MB51); com a OP concluída, todos os itens contam como OK.
 assert.match(ui.container.querySelector('.op-progress-group').textContent,/100%/);
 assert.doesNotMatch(ui.container.querySelector('.op-progress-group').textContent,/65%/);
 assert.match(ui.container.querySelector('.op-progress-group').textContent,/Concluída\*/);
 assert.equal(ui.requests.filter(url=>url.includes('/api/automatic')).length,requests,'Trocar a visualização não relê a planilha');
 ui.assertHealthy();
});

function visualAnaSource(url){
 const sheet=url.searchParams.get('sheet');
 if(sheet==='KOB1')return gviz(['Ordem','Material','Qtd.total entrada'],[['2315','12943277-00',0],['2316','12943277-00',1]]);
 if(sheet==='ZPP009')return gviz(['Ordem','Material','BOM QTY','Description'],[['2315','12943277-00',1,'BMK9NA-3509030_空压机出气口消声器_M00666'],['2316','12943277-00',1,'BMK9NA-3509030_空压机出气口消声器_M00666'],['2317','12943277-00',1,'BMK9NA-3509030_空压机出气口消声器_M00666']]);
 if(sheet==='COOIS')return gviz(['Ordem','Status do sistema'],[['2315','REL CONF FORN'],['2316','REL'],['2317','CNF']]);
 return Response.json({error:'MM60 opcional não fornecida'},{status:422});
}
async function selectNoteOrder(ui,op){
 const select=ui.container.querySelector('[aria-label="OP das observações"]');
 await act(async()=>{select.value=op;select.dispatchEvent(new Event('change',{bubbles:true}));});await ui.settle();
}
async function typeAnaNote(ui,text){
 const input=ui.container.querySelector('#ana-note-text');assert.ok(input,'O campo de escrita deve estar disponível');
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,text);input.dispatchEvent(new Event('input',{bubbles:true}));});
}

test('gráficos contam OPs, destacam COOIS em amarelo e abrem descrição em português e anotações sem reler SAP',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond:url=>url.pathname==='/api/ana-source'?visualAnaSource(url):apiResponse(url)});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-charts'));
 assert.equal(ui.container.querySelector('.ana-donut-number').textContent,'3');
 const legend=[...ui.container.querySelectorAll('.ana-chart-legend button')].find(button=>button.querySelector('span').textContent==='Apontada · consumo pendente');
 assert.equal(legend.querySelector('b').textContent,'1','legenda do gráfico conta as OPs de cada situação');
 assert.equal(ui.container.querySelectorAll('.ana-op-bar.posted_pending').length,1);
 assert.equal(ui.container.querySelectorAll('.ana-row.posted-pending').length,1);
 assert.match(ui.container.querySelector('.ana-description').textContent,/Silenciador da saída de ar/);
 assert.match(ui.container.querySelector('.ana-description details').textContent,/空压机/);
 await ui.click('.ana-op-bar.posted_pending');
 assert.equal(ui.container.querySelectorAll('.ana-table tbody tr').length,1);
 assert.equal(ui.container.querySelector('[aria-label="OP das observações"]').value,'2315');
 assert.match(ui.container.querySelector('.ana-selected-order').textContent,/Confirmação final na COOIS/);
 assert.equal(ui.container.querySelector('#ana-note-text'),null,'Perfil consulta não edita notas');
 const sourceReads=ui.requests.filter(url=>url.includes('ana-source')).length;
 await ui.click('.ana-components-chart header button','Todas as OPs');
 await ui.click('.ana-chart-legend button','Base incompleta1');
 assert.equal(ui.container.querySelectorAll('.ana-table tbody tr').length,1);
 assert.equal(ui.container.querySelector('.ana-row').classList.contains('incomplete'),true);
 assert.equal(ui.requests.filter(url=>url.includes('ana-source')).length,sourceReads);
 ui.assertHealthy();
});

test('observações são salvas por OP/material, mantêm rascunho em falha e preservam o id no retry',async t=>{
 let notes=[],fail=true;const sent=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'analyst',via:'password',mode:'open',adminConfigured:true,canWriteAna:true});
  if(url.pathname==='/api/ana-source')return visualAnaSource(url);
  if(url.pathname==='/api/ana-notes'){
   if(init?.method==='POST'){
    const value=JSON.parse(init.body);sent.push(value);
    if(fail)return Response.json({error:'Falha temporária de gravação'},{status:503});
    const note={...value,seq:notes.length+1,created_at:'2026-09-26T10:00:00Z',author_role:'analyst'};notes.push(note);return Response.json({note,canWrite:true});
   }
   const op=url.searchParams.get('op'),material=url.searchParams.get('material');
   return Response.json({notes:notes.filter(note=>note.op===op&&(!material||note.material===material)),revision:notes.length,canWrite:true,nextBefore:null});
  }
  return apiResponse(url);
 }});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-charts'));
 await selectNoteOrder(ui,'2315');await ui.settle(()=>ui.container.querySelector('#ana-note-text'));
 await typeAnaNote(ui,'Verificado com a Ana. Falta conciliar o lançamento.');
 await ui.click('.ana-notes form button','Salvar observação');
 assert.match(ui.container.querySelector('.ana-notes [role="alert"]').textContent,/Falha temporária/);
 assert.match(ui.container.querySelector('#ana-note-text').value,/Verificado com a Ana/);
 fail=false;await ui.click('.ana-notes form button','Salvar observação');
 assert.equal(sent[0].id,sent[1].id);assert.equal(ui.container.querySelector('#ana-note-text').value,'');
 assert.match(ui.container.querySelector('.ana-note-list').textContent,/Verificado com a Ana/);
 await ui.click('.ana-add-note','Anotar material');await ui.settle(()=>ui.container.querySelector('#ana-note-text'));
 assert.match(ui.container.querySelector('.ana-note-context').textContent,/12943277-00/);
 await typeAnaNote(ui,'Observação específica.');await ui.click('.ana-notes form button','Salvar observação');
 assert.equal(sent.at(-1).material,'12943277-00');
 await selectNoteOrder(ui,'2316');await ui.settle(()=>ui.container.querySelector('#ana-note-text'));
 assert.doesNotMatch(ui.container.querySelector('.ana-note-list').textContent,/Verificado com a Ana|Observação específica/);
 await selectNoteOrder(ui,'2315');await ui.settle(()=>ui.container.querySelectorAll('.ana-note-list article').length===2);
 assert.match(ui.container.querySelector('.ana-note-list').textContent,/Verificado com a Ana/);
 assert.equal(ui.requests.filter(url=>url.includes('ana-source')).length,4);
 ui.assertHealthy();
});

test('leitura lenta das notas de uma OP não contamina as notas da próxima OP',async t=>{
 let finishOld;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/ana-source')return visualAnaSource(url);
  if(url.pathname==='/api/ana-notes'){
   if(url.searchParams.get('op')==='2315')return new Promise(resolve=>{finishOld=resolve;});
   return Response.json({notes:[{id:'new',seq:2,text:'Nota da OP 2316',material:'',author_role:'admin',created_at:'2026-09-26T10:00:00Z'}],revision:2,canWrite:false,nextBefore:null});
  }
  return apiResponse(url);
 }});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-charts'));
 await selectNoteOrder(ui,'2315');await selectNoteOrder(ui,'2316');
 await act(async()=>finishOld(Response.json({notes:[{id:'old',seq:1,text:'Não mostrar: OP 2315',material:'',author_role:'admin',created_at:'2026-09-26T10:00:00Z'}],revision:1,canWrite:true,nextBefore:null})));
 assert.match(ui.container.querySelector('.ana-note-list').textContent,/Nota da OP 2316/);
 assert.doesNotMatch(ui.container.querySelector('.ana-note-list').textContent,/Não mostrar/);
 assert.equal(ui.container.querySelector('#ana-note-text'),null);
 ui.assertHealthy();
});

test('recolher as observações amplia a conferência sem perder o rascunho ou reler as fontes',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/session')return Response.json({role:'analyst',via:'password',mode:'open',adminConfigured:true,canWriteAna:true});
  if(url.pathname==='/api/ana-source')return visualAnaSource(url);
  if(url.pathname==='/api/ana-notes')return Response.json({notes:[],revision:0,canWrite:true,nextBefore:null});
  return apiResponse(url);
 }});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-charts'));
 await ui.click('.ana-op-bar.posted_pending');await ui.settle(()=>ui.container.querySelector('#ana-note-text'));
 await typeAnaNote(ui,'Conferência em andamento, manter este rascunho.');
 const sourceReads=ui.requests.filter(url=>url.includes('ana-source')).length;
 const note=ui.container.querySelector('#ana-note-text');
 await ui.click('.ana-notes-toggle','Recolher observações');
 assert.equal(ui.container.querySelector('#ana-notes-panel').hidden,true);
 assert.equal(ui.container.querySelector('.ana-notes-toggle').getAttribute('aria-expanded'),'false');
 await ui.click('.ana-notes-toggle','Abrir observações');
 assert.equal(ui.container.querySelector('#ana-notes-panel').hidden,false);
 assert.equal(ui.container.querySelector('#ana-note-text'),note,'Reabrir deve preservar o formulário e seu rascunho');
 assert.match(note.value,/manter este rascunho/);
 await ui.click('.ana-notes-toggle','Recolher observações');
 await ui.click('.ana-add-note','Anotar material');
 assert.equal(ui.container.querySelector('#ana-notes-panel').hidden,false,'Anotar material reabre o painel');
 assert.equal(ui.container.querySelector('[aria-label="OP das observações"]').value,'2315');
 assert.equal(ui.requests.filter(url=>url.includes('ana-source')).length,sourceReads);
 for(const link of ui.container.querySelectorAll('.ana-quick-nav a'))assert.ok(ui.container.querySelector(link.getAttribute('href')),'O atalho deve apontar para uma seção existente');
 ui.assertHealthy();
});

test('SAP por OP: MB51 sem coluna UM fecha o parafuso e exclui componentes não cadastrados',async t=>{
 const op='19000004031';
 const parts=[['16125192-00','PARAFUSO HEXAGONAL',79,'PCS'],['18897312-00','ADESIVO EXTINTOR',1,'PCS'],['12048739-00','TUBO DE BORRACHA31,5×23,5',18,'M']];
 const source={...bom,name:'BC12S01',ops:[op],rows:parts.slice(0,2).map(([material,description,required,unit])=>({material,description,required,unit,classification:'C',consumption:{[op]:0}}))};
 const ui=await mount(t,{respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/ana-source'&&url.searchParams.get('sheet')==='ZPP009')return gviz(['Pro. No.','SAP No.','BOM QTY','Planning QTY','Actual input of raw material'],[[op,'BUS',0,1,0],...parts.map(([material,,qty])=>[null,material,qty,0,0])]);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Ordem','Material','Quantidade','Tipo de movimento','Centro','Doc.material','Item doc.material'],[[op,'16125192-00',-79,261,'BR02','4901548698',1]]);
  if(url.pathname==='/api/automatic'&&['7000','2000','1500'].includes(id))return gviz(['Material','Texto breve material','UM básica','Centro','Depósito','Utilização livre','Val.utiliz.livre'],parts.map(([material,description,,unit])=>[material,description,unit,'BR02',id,id==='2000'?2000:0,0]));
  return apiResponse(url);
 }});

 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.click('.view-tabs button','Pendências por OP');
 await ui.settle(()=>ui.container.querySelectorAll('.shortage-scroll tbody tr').length===1);
 const find=code=>[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(row=>row.querySelector('.code')?.textContent===code);
 const sticker=find('18897312-00');
 assert.ok(sticker);
 assert.equal(find('16125192-00'),undefined);
 assert.equal(find('12048739-00'),undefined);
 assert.match(sticker.cells[4].textContent,/1 PCS/);
 assert.match(sticker.cells[0].textContent,/Não consumido/);
 await ui.click('.view-tabs button','Todos os materiais / MIGOs');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===2);
 const audit=ui.container.querySelector('.mb51-material-row[data-material="16125192-00"]');
 assert.match(audit.querySelector('.mb51-net').textContent,/79/);
 assert.match(audit.textContent,/OK · MB51/);
 assert.doesNotMatch(ui.container.querySelector('.mb51-materials-scroll thead').textContent,/ZPP009/);
 ui.assertHealthy();
});

test('SAP por OP: MB51 fecha consumo integral e mantém parcial pendente',async t=>{
 const op='19000009101';
 const parts=[['10000001-00','ARRUELA TESTE',4,'PCS'],['10000002-00','PARAFUSO TESTE',6,'PCS']];
 const source={...bom,name:'BC12S01',ops:[op],rows:parts.map(([material,description,required,unit])=>({material,description,required,unit,classification:'C',consumption:{[op]:0}}))};
 const ui=await mount(t,{respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/ana-source'&&url.searchParams.get('sheet')==='ZPP009')return gviz(['Pro. No.','SAP No.','BOM QTY','Planning QTY','Actual input of raw material'],[[op,'BUS',0,1,0],...parts.map(([material,,qty])=>[null,material,qty,0,0])]);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Ordem','Material','Quantidade','Tipo de movimento','Centro','UM básica','Doc.material','Item doc.material'],[[op,'10000001-00',-4,261,'BR02','PC','4900000001',1],[op,'10000002-00',-2,261,'BR02','PC','4900000001',2]]);
  if(url.pathname==='/api/automatic'&&['7000','2000','1500'].includes(id))return gviz(['Material','Texto breve material','UM básica','Centro','Depósito','Utilização livre','Val.utiliz.livre'],parts.map(([material,description,,unit])=>[material,description,unit,'BR02',id,10,0]));
  return apiResponse(url);
 }});

 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.click('.view-tabs button','Pendências por OP');
 await ui.settle(()=>ui.container.querySelectorAll('.shortage-scroll tbody tr').length===1);
 const screw=ui.container.querySelector('.shortage-scroll tbody tr');
 assert.match(screw.cells[0].textContent,/Parcial/);
 assert.match(screw.cells[3].textContent,/2 PCS/);
 assert.match(screw.cells[4].textContent,/4 PCS/);
 await ui.click('.view-tabs button','Todos os materiais / MIGOs');
 await ui.settle(()=>ui.container.querySelectorAll('.mb51-material-row').length===2);
 const washer=ui.container.querySelector('.mb51-material-row[data-material="10000001-00"]');
 assert.match(washer.textContent,/OK · MB51/);
 assert.doesNotMatch(washer.textContent,/ZPP009/);
 ui.assertHealthy();
});

test('SAP por OP: depósitos leem a fonte atual uma vez sem depender de outra cópia da base',async t=>{
 const depots=['7000','2000','1500'];
 const ui=await mount(t,{respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&depots.includes(id))return Response.json({error:'Leitura duplicada indisponível'},{status:504});
  if(url.pathname==='/api/automatic'&&depots.includes(id)){
   const base=stock(id);
   return Response.json({dataset:{...base,stockOrigin:'sap-agent',source:'SAP MB52 atual',updatedAt:'2026-11-16T09:35:00Z',rows:base.rows.map(row=>({...row,quantity:id==='7000'?0:17}))}},{headers:{'X-Source-Format':'portal-stock'}});
  }
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro','UM básica'],[['001-A','19000002315',-2,261,'BR02','PCS']]);
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.click('.view-tabs button','Pendências por OP');
 await ui.settle(()=>ui.container.querySelector('.stock-2000')?.textContent.startsWith('17 PCS'));
 await ui.settle(()=>ui.container.querySelector('.shortage-sources')?.textContent.includes('Depósito 1500 · SAP MB52 atual'));
 const row=ui.container.querySelector('.shortage-scroll tbody tr');
 assert.match(row.querySelector('.stock-7000').textContent,/^0 PCS/);
 assert.match(row.querySelector('.shortage-action').textContent,/transferência de 1 PCS do 2000 para o 7000/);
 const depotReads=endpoint=>ui.requests.filter(request=>{const url=new URL(request,'https://portal.test');return url.pathname===endpoint&&depots.includes(url.searchParams.get('id'));});
 assert.deepEqual(depotReads('/api/data'),[]);
 for(const id of depots)assert.equal(depotReads('/api/automatic').filter(request=>new URL(request,'https://portal.test').searchParams.get('id')===id).length,1);
 assert.equal(ui.container.querySelector('.shortages > [role="alert"]'),null);
 ui.assertHealthy();
});

test('7000 e 2000 aparecem lado a lado; saldo no Warehouse exige transferência e não apaga diferença SAP',async t=>{
 const source={...bom,ops:['19000002315'],rows:['A','B','C','D'].map((code,i)=>({id:code,material:code+'-1',description:'Peça '+code,unit:'PCS',classification:['A','B','C','C'][i],required:5,consumption:{'19000002315':0}}))};
 const ui=await mount(t,{respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
   ['A-1','19000002315',-1,261,'BR02'],['B-1','19000002315',-1,261,'BR02'],['C-1','19000002315',-1,261,'BR02'],['D-1','19000002315',-5,261,'BR02'],['11242550-00','19000002315',-15,261,'BR02']]);
  if(url.pathname==='/api/automatic'&&(id==='7000'||id==='2000'))return gviz(['Material','Texto breve material','UM básica','Centro','Depósito','Utilização livre','Val.utiliz.livre'],['A','B','C','D'].map((code,i)=>[code+'-1','Peça '+code,'PCS','BR02',id,(id==='7000'?[6,1,1,0]:[100,3,1,0])[i],0]));
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.settle(()=>ui.container.querySelector('.op-select'));
 await ui.click('.op-select');await ui.settle(()=>ui.container.querySelectorAll('.shortage-scroll tbody tr').length===3);
 const find=code=>[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(row=>row.querySelector('.code')?.textContent===code);
 const a=find('A-1'),b=find('B-1'),c=find('C-1');
 assert.match(a.querySelector('.stock-7000').textContent,/^6 PCS/);assert.match(a.querySelector('.stock-2000').textContent,/^100 PCS/);
 assert.match(a.querySelector('.shortage-action').textContent,/Não precisa solicitar ao 2000/);assert.equal(a.querySelector('.stock-request').textContent.trim(),'0 PCS');
 assert.ok(a.classList.contains('covered-pending-row'));assert.ok(b.classList.contains('transfer-pending-row'));assert.ok(c.classList.contains('pending-row'));
 assert.equal(b.querySelector('.stock-request').textContent.trim(),'3 PCS');assert.equal(b.querySelector('.stock-uncovered').textContent.trim(),'0 PCS');
 assert.match(b.querySelector('.shortage-action').textContent,/transferência de 3 PCS do 2000 para o 7000/);
 assert.equal(c.querySelector('.stock-uncovered').textContent.trim(),'2 PCS');
 assert.match(c.querySelector('.stock-proof').textContent,/Necessário do 2000: 4 − 1 = 3/);
 const before=ui.requests.filter(url=>url.includes('/api/automatic')).length;
 await ui.click('.stock-filter-tabs .covered_7000');assert.equal(ui.container.querySelectorAll('.shortage-scroll tbody tr').length,1);assert.ok(find('A-1'));
 await ui.click('.stock-filter-tabs .short_both');assert.equal(ui.container.querySelectorAll('.shortage-scroll tbody tr').length,1);assert.ok(find('C-1'));
 assert.equal(ui.requests.filter(url=>url.includes('/api/automatic')).length,before);
 ui.assertHealthy();
});

test('OP que não veio na MB51 fica a conferir e não vira uma lista de faltas nem percentual zero',async t=>{
 const source={...bom,rows:[{...bom.rows[0],classification:'A'}]};
 const ui=await mount(t,{respond(url){
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id')?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[['001-A','19000002315',-3,261,'BR02'],['11242550-00','19000002315',-15,261,'BR02']]);
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await openConsumption(ui);
 const missing=ui.container.querySelector('.op-progress-group[aria-label^="Abrir OP 19000002316"]');
 assert.match(missing.getAttribute('aria-label'),/0 diferenças SAP/);assert.doesNotMatch(missing.textContent,/0%/);assert.match(ui.container.querySelector('.mb51-coverage-note').textContent,/1 OPs sem movimentos/);
 await ui.click('.op-progress-group[aria-label^="Abrir OP 19000002316"]');
 const rows=[...ui.container.querySelectorAll('.shortage-scroll tbody tr')];assert.equal(rows.length,2);assert.ok(rows.every(row=>row.classList.contains('review-row')));
 assert.ok(rows.every(row=>/não é uma falta confirmada/.test(row.textContent)));
 assert.ok(rows.every(row=>row.querySelector('.stock-request').textContent.includes('—')));
 ui.assertHealthy();
});

test('entrada do portal mostra as OPs sem baixar materiais e carrega a BOM apenas quando solicitada',async t=>{
 const ui=await mount(t);
 const full=()=>ui.requests.filter(value=>value.startsWith('/api/data?id=')).length;
 await ui.settle(()=>ui.container.querySelector('.op-status-svg'));
 assert.equal(ui.container.querySelector('.op-progress-count').textContent,'2 OPs');
 assert.equal(full(),0);assert.equal(ui.requests.some(value=>/automatic|coois/.test(value)),false);
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelector('button[aria-label="Atualizar dados"]')?.disabled===false);
 assert.equal(full(),1);
 await openConsumption(ui);
 assert.ok(ui.container.querySelector('.op-progress-svg'));ui.assertHealthy();
});

test('entrada do portal mantém o gráfico e permite nova tentativa quando a BOM completa falha',async t=>{
 let fail=true;
 const ui=await mount(t,{respond(url){
  if(fail&&url.pathname==='/api/data'&&url.searchParams.has('id'))return Response.json({error:'Teste de indisponibilidade'},{status:503});
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.op-status-svg'));
 await ui.click('button[aria-label="Atualizar dados"]');
 assert.ok(ui.container.querySelector('.op-status-svg'));assert.match(ui.container.textContent,/Teste de indisponibilidade/);
 assert.equal(ui.requests.some(value=>value.startsWith('/api/automatic')),false);
 fail=false;
 await ui.click('button[aria-label="Atualizar dados"]');await openConsumption(ui);
 assert.ok(ui.container.querySelector('.op-progress-svg'));ui.assertHealthy();
});

test('gráfico operacional abre sem ler planilhas e muda para 100% logo após o admin salvar',async t=>{
 let statuses={'19000002315':{status:'waiting',updatedAt:'2026-09-28T10:00:00Z'}},revision=1;
 const ui=await mount(t,{url:'https://portal.test/?modulo=grafico',respond(url,init){
  if(url.pathname==='/api/op-status'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);statuses={...statuses,[body.op]:{status:body.status,updatedAt:'2026-09-28T12:00:00Z'}};revision++;}
   return Response.json({statuses,revision,canEdit:true});
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.op-status-svg'));
 assert.equal(ui.requests.some(url=>/automatic|coois/.test(url)),false);
 const graphic=()=>ui.container.querySelector('.op-status-svg [data-op="19000002315"]');
 assert.equal(graphic().getAttribute('data-status'),'waiting');assert.doesNotMatch(graphic().textContent,/108|%/);
 await ui.click('.op-status-tile[data-op="19000002315"] .op-status-button');await ui.click('.op-status-menu button','Concluída');
 assert.equal(graphic().getAttribute('data-status'),'complete');assert.match(graphic().textContent,/100%/);
 assert.equal(ui.container.querySelector('.operational-totals .status-complete strong').textContent,'1');
 assert.doesNotMatch(ui.container.querySelector('.op-status-board').textContent,/diferenças|materiais atendidos|108/);
 assert.equal(ui.requests.some(url=>/automatic|coois/.test(url)),false);
 await ui.click('.op-status-tile[data-op="19000002315"] .op-status-button');await ui.click('.op-status-menu button','Aguardando Warehouse');
 assert.equal(graphic().getAttribute('data-status'),'waiting');assert.doesNotMatch(graphic().textContent,/100%/);
 ui.assertHealthy();
});

function warehouseApi(url){
 if(url.pathname==='/api/automatic'){
  const id=url.searchParams.get('id');
  if(id.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
   ['001-A','19000002315',-1,261,'BR02'],['001-A','19000002316',-1,261,'BR02'],
   ['11242550-00','19000002315',-15,261,'BR02'],['11242550-00','19000002316',-15,261,'BR02']]);
  if(['7000','2000','1500'].includes(id))return gviz(['Material','Texto breve material','UM básica','Centro','Utilização livre'],[['001-A','Material de teste','PCS','BR02',id==='7000'?3:id==='2000'?2:999]]);
 }
 return apiResponse(url);
}

test('Warehouse consolida saldo uma vez e retira OP encerrada sem reler as fontes',async t=>{
 let statuses={},revision=0;
 const ui=await mount(t,{url:'https://portal.test/?modulo=warehouse',respond(url,init){
  if(url.pathname==='/api/op-status'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);statuses={...statuses,[body.op]:{status:body.status,updatedAt:'2026-09-28'}};revision++;}
   return Response.json({statuses,revision,canEdit:true});
  }
  return warehouseApi(url);
 }});
 assert.equal(ui.container.querySelector('h1').textContent,'Resumo para o Warehouse');
 assert.equal(ui.requests.some(url=>/automatic|coois/.test(url)),false);
 await ui.click('button[aria-label="Atualizar dados"]');await ui.settle(()=>ui.container.querySelector('.warehouse-table tbody tr'));
 const row=()=>ui.container.querySelector('.warehouse-table tbody tr');
 assert.equal(ui.container.querySelectorAll('.warehouse-table tbody tr').length,1);
 assert.match(row().querySelectorAll('td')[2].textContent,/^4/);assert.match(row().querySelectorAll('td')[3].textContent,/^3/);
 assert.match(row().querySelector('.warehouse-request').textContent,/^1/);
 await ui.click('.warehouse-table summary');await ui.settle(()=>ui.container.querySelector('.warehouse-table li'));
 assert.equal(ui.container.querySelectorAll('.warehouse-table li').length,2);
 const reads=ui.requests.filter(url=>url.includes('/api/automatic')).length;
 await ui.click('.main-nav [role="tab"]','Gráfico');
 await ui.click('.op-status-tile[data-op="19000002316"] .op-status-button');await ui.click('.op-status-menu button','Concluída');
 await ui.click('.main-nav [role="tab"]','Warehouse');
 assert.match(row().querySelectorAll('td')[2].textContent,/^2/);assert.match(row().querySelector('.warehouse-request').textContent,/^0/);
 assert.match(ui.container.querySelector('.warehouse-criteria').textContent,/1 OPs concluídas/);
 assert.equal(ui.requests.filter(url=>url.includes('/api/automatic')).length,reads);
 await ui.click('.main-nav [role="tab"]','BOM × OP');
 assert.doesNotMatch(ui.container.querySelector('.op-rail').textContent,/diferenças|atendidos|conferir/);
 ui.assertHealthy();
});

test('Warehouse respeita marcações OK compartilhadas e consulta não consegue alterá-las',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=warehouse',respond(url){
  if(url.pathname==='/api/checks')return Response.json({role:'viewer',revision:1,checks:{'19000002316|001-A|PCS':true}});
  return warehouseApi(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.settle(()=>ui.container.querySelector('.warehouse-table tbody tr'));
 const row=ui.container.querySelector('.warehouse-table tbody tr');
 assert.match(row.querySelectorAll('td')[2].textContent,/^2/);assert.match(row.querySelector('.warehouse-request').textContent,/^0/);
 assert.match(ui.container.querySelector('.warehouse-criteria').textContent,/1 itens OK/);
 await ui.click('.main-nav [role="tab"]','Gráfico');
 assert.ok([...ui.container.querySelectorAll('.op-status-button')].every(button=>button.disabled));
 ui.assertHealthy();
});

test('viewer recebe conclusão compartilhada em até 5 segundos sem atualizar MB51',async t=>{
 let saved=false;
 const ui=await mount(t,{respond(url){
  if(url.pathname==='/api/op-status')return Response.json({revision:saved?1:0,canEdit:false,statuses:saved?{'19000002315':{status:'complete',updatedAt:'2026-09-28'}}:{}});
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.op-status-svg'));
 const graphic=()=>ui.container.querySelector('.op-status-svg [data-op="19000002315"]');
 assert.equal(graphic().getAttribute('data-status'),'not_started');saved=true;
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,5_150));});
 assert.equal(graphic().getAttribute('data-status'),'complete');assert.match(graphic().textContent,/100%/);
 assert.equal(ui.requests.some(url=>/automatic|coois/.test(url)),false);
 assert.ok([...ui.container.querySelectorAll('.op-status-button')].every(button=>button.disabled));
 ui.assertHealthy();
});

test('Excel do Warehouse leva todos os materiais e OPs, inclusive os de outra página',async t=>{
 const x=require('xlsx');let downloaded=null;
 excelDownloadHandler=(book,name)=>{downloaded={bytes:x.write(book,{type:'buffer',bookType:'xlsx'}),name};};t.after(()=>{excelDownloadHandler=null;});
 const parts=Array.from({length:26},(_,i)=>({...bom.rows[0],id:String(i),material:'PART'+String(i).padStart(2,'0'),required:2}));
 const ui=await mount(t,{url:'https://portal.test/?modulo=warehouse',respond(url){
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({...bom,rows:parts});
  if(url.pathname==='/api/automatic'){
   const id=url.searchParams.get('id');
   if(id.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
    ...parts.flatMap(row=>bom.ops.map(op=>[row.material,op,-1,261,'BR02'])),...bom.ops.map(op=>['11242550-00',op,-15,261,'BR02'])]);
   if(['7000','2000','1500'].includes(id))return gviz(['Material','Texto breve material','UM básica','Centro','Utilização livre'],parts.map(row=>[row.material,'Peça de teste','PCS','BR02',id==='7000'?1:2]));
  }
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.settle(()=>ui.container.querySelectorAll('.warehouse-table tbody tr').length===25);
 await ui.click('.warehouse-heading button');await ui.settle(()=>downloaded!==null);
 assert.match(downloaded.name,/Resumo_Warehouse/);
 const book=x.read(downloaded.bytes,{type:'buffer'});
 assert.deepEqual(book.SheetNames,['Total_por_Item','Falta_por_OP','Criterios']);
 const totals=x.utils.sheet_to_json(book.Sheets.Total_por_Item),detail=x.utils.sheet_to_json(book.Sheets.Falta_por_OP);
 assert.equal(totals.length,26);assert.equal(detail.length,52);
 assert.ok(totals.every(row=>row['Solicitar ao Warehouse (2000)']===1));
 assert.ok(detail.every(row=>!('Saldo 7000' in row)));assert.ok(totals.some(row=>row.SAP==='PART25'));
 ui.assertHealthy();
});

test('marcação de item altera Warehouse somente depois de salvar; falha não retira a falta',async t=>{
 let fail=true,checks={},revision=1;
 const ui=await mount(t,{respond(url,init){
  if(url.pathname==='/api/checks'){
   if(init?.method==='POST'){
    if(fail)return Response.json({error:'Falha ao salvar marcação'},{status:503});
    const body=JSON.parse(init.body);for(const key of body.keys)checks[key]=body.checked;revision++;
   }
   return Response.json({role:'admin',revision,checks});
  }
  return warehouseApi(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.click('.op-card .op-select');
 await ui.click('.shortage-scroll .manual-toggle');
 assert.equal(ui.container.querySelector('.manual-toggle').getAttribute('aria-pressed'),'false');
 assert.match(ui.container.textContent,/Falha ao salvar marcação/);
 fail=false;await ui.click('.shortage-scroll .manual-toggle');
 assert.doesNotMatch(ui.container.textContent,/Falha ao salvar marcação/);
 assert.equal(ui.container.querySelector('.manual-toggle').getAttribute('aria-pressed'),'true');
 await ui.click('.main-nav [role="tab"]','Warehouse');await ui.settle(()=>ui.container.querySelector('.warehouse-table tbody tr'));
 assert.match(ui.container.querySelector('.warehouse-table tbody tr td:nth-child(3)').textContent,/^2/);
 assert.match(ui.container.querySelector('.warehouse-request').textContent,/^0/);
 ui.assertHealthy();
});

test('Warehouse filtra classes, combina situação e exporta o mesmo recorte sem reler estoque',async t=>{
 const x=require('xlsx');let downloaded;
 excelDownloadHandler=book=>{downloaded=x.read(x.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});};t.after(()=>{excelDownloadHandler=null;});
 const parts=['A','B','C','C'].map((classification,i)=>({...bom.rows[0],id:String(i),material:'PART'+i,classification}));
 const ui=await mount(t,{url:'https://portal.test/?modulo=warehouse',respond(url){
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({...bom,rows:parts});
  if(url.pathname==='/api/automatic'){
   const id=url.searchParams.get('id');
   if(id.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
    ...parts.flatMap(row=>bom.ops.map(op=>[row.material,op,-1,261,'BR02'])),...bom.ops.map(op=>['11242550-00',op,-15,261,'BR02'])]);
   if(['7000','2000','1500'].includes(id))return gviz(['Material','Texto breve material','UM básica','Centro','Utilização livre'],parts.map((row,i)=>[row.material,'Peça de teste','PCS','BR02',id==='7000'?(i===3?99:1):10]));
  }
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.settle(()=>ui.container.querySelectorAll('.warehouse-table tbody tr').length===4);
 const reads=ui.requests.filter(url=>url.includes('/api/automatic')).length;
 const choose=async(label,value)=>{
  const select=ui.container.querySelector(`select[aria-label="${label}"]`);assert.ok(select);
  await act(async()=>{select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));});
 };
 const codes=()=>[...ui.container.querySelectorAll('.warehouse-table tbody .code')].map(cell=>cell.textContent);
 const metrics=()=>[...ui.container.querySelectorAll('.warehouse-metrics strong')].map(cell=>cell.textContent);
 await choose('Classe no Warehouse','A');assert.deepEqual(codes(),['PART0']);
 await choose('Classe no Warehouse','B');assert.deepEqual(codes(),['PART1']);
 await choose('Classe no Warehouse','AB');assert.deepEqual(codes(),['PART0','PART1']);
 await choose('Classe no Warehouse','C');assert.deepEqual(codes(),['PART2','PART3']);assert.deepEqual(metrics(),['1','1','2','0']);
 await choose('Situação no Warehouse','request');assert.deepEqual(codes(),['PART2']);assert.deepEqual(metrics(),['1','0','2','0']);
 assert.match(ui.container.querySelector('.warehouse-request').textContent,/^3/,'One shared balance across both OPs');
 await ui.click('.warehouse-heading button');await ui.settle(()=>!!downloaded);
 const totals=x.utils.sheet_to_json(downloaded.Sheets.Total_por_Item),details=x.utils.sheet_to_json(downloaded.Sheets.Falta_por_OP);
 assert.equal(totals.length,1);assert.equal(totals[0].SAP,'PART2');assert.equal(totals[0].Classes,'C');assert.equal(totals[0]['Solicitar ao Warehouse (2000)'],3);
 assert.equal(details.length,2);assert.ok(details.every(row=>row.Classe==='C'));
 const criteria=x.utils.sheet_to_json(downloaded.Sheets.Criterios,{header:1});assert.ok(criteria.some(row=>row[0]==='Classe selecionada'&&row[1]==='Classe C'));
 await ui.click('.warehouse-clear-filters');assert.equal(codes().length,4);assert.deepEqual(metrics(),['3','1','2','0']);
 assert.equal(ui.requests.filter(url=>url.includes('/api/automatic')).length,reads);
 ui.assertHealthy();
});

test('OP concluída mantém a prova da MB51 e atualiza a diferença após um novo documento',async t=>{
 let newPosting=false;
 const source={...bom,ops:['19000002315'],rows:[{id:'proof',material:'20513481-00',description:'Peça de conferência',unit:'PCS',classification:'A',required:1,consumption:{'19000002315':0}}]};
 const ui=await mount(t,{respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/op-status')return Response.json({statuses:{'19000002315':{status:'complete'}},revision:1,canEdit:false});
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro','Depósito','Doc.material','Item doc.material','Data de lançamento'],[
   ['20513481-00','19000002315',-2,261,'BR02',2000,4900665403,1,'Date(2026,8,4)'],
   ['20513481-00','19000002315',2,262,'BR02',2000,4900720549,1,'Date(2026,8,4)'],
   ['11242550-00','19000002315',-15,261,'BR02',7000,4900900383,1,'Date(2026,8,25)'],
   ...(newPosting?[['20513481-00','19000002315',-1,261,'BR02',2000,4900999999,1,'Date(2026,8,28)']]:[])]);
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');await ui.click('.op-select');
 assert.equal(ui.container.querySelectorAll('.shortage-scroll thead th').length,8);
 assert.match(ui.container.querySelector('.selected-op-status').textContent,/não entra nos pedidos Warehouse/);
 const proof=ui.container.querySelector('.movement-proof');assert.ok(proof);
 await ui.click('.movement-proof summary');assert.equal(proof.open,true);
 assert.match(proof.textContent,/Saídas 261: 2 − estornos 262: 2 = 0 PCS/);
 assert.match(proof.textContent,/4900665403/);assert.match(proof.textContent,/4900720549/);
 assert.match(ui.container.querySelector('.shortage-scroll tbody tr').textContent,/Consumo estornado/);
 newPosting=true;await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.op-select');
 assert.match(ui.container.querySelector('.shortage-view-tabs [aria-selected="true"]').textContent,/Atendidos/);
 assert.equal(ui.container.querySelectorAll('.shortage-scroll .complete-row').length,2);
 assert.match(ui.container.querySelector('.movement-proof').textContent,/Saídas 261: 3 − estornos 262: 2 = 1 PCS/);
 ui.assertHealthy();
});

test('erro do banco aparece com código e Tentar novamente recupera BOM e status juntos',async t=>{
 let failing=true;
 const ui=await mount(t,{respond(url){
  if(failing&&['/api/data','/api/op-status'].includes(url.pathname))return Response.json({error:'O banco atingiu a cota diária. Código: D1_DAILY_READ_LIMIT',code:'D1_DAILY_READ_LIMIT',retryAfter:3600},{status:503,headers:{'Retry-After':'3600'}});
  return apiResponse(url);
 }});
 assert.match(ui.container.textContent,/D1_DAILY_READ_LIMIT/);
 assert.equal(ui.container.querySelector('.op-status-board'),null);
 const before=ui.requests.filter(url=>url.includes('/api/op-status')).length;
 failing=false;await ui.click('button','Tentar novamente');
 await ui.settle(()=>ui.container.querySelector('.op-status-board'));
 assert.ok(ui.container.querySelector('.op-status-board'));
 assert.ok(ui.requests.filter(url=>url.includes('/api/op-status')).length>before);
 assert.doesNotMatch(ui.container.textContent,/D1_DAILY_READ_LIMIT/);
 ui.assertHealthy();
});

// MB51-56 · SALDO 7000 × PROJETOS
const nextBom={id:'consumo:bc10x-1400',name:'BC10X',revision:'BOM 1400',source:'Fixture local',version:'test',
 ops:['19000009001'],rows:[{id:'1',material:'002-B',description:'Peça do novo projeto',unit:'PCS',classification:'B',required:5,consumption:{'19000009001':null}}]};
function projectsApi(url,{mb51Fails=false}={}){
 if(url.pathname==='/api/ana-source'&&url.searchParams.get('sheet')==='ZPP009')return gviz(['Ordem','Material','BOM QTY','Unidade'],[
  ...bom.ops.map(op=>[op,'001-A',3,'PCS']),...nextBom.ops.map(op=>[op,'002-B',5,'PCS'])]);
 if(url.pathname==='/api/data'){
  const id=url.searchParams.get('id');
  if(!id)return Response.json([{...bom,rows:undefined},{...nextBom,rows:undefined}]);
  if(id===nextBom.id)return Response.json(nextBom);
 }
 if(url.pathname==='/api/automatic'){
  const id=url.searchParams.get('id');
  if(id.startsWith('consumo:'))return mb51Fails?Response.json({error:'Falha na leitura Google. Confira a conexão e tente novamente.'},{status:502})
   :gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro','UM básica'],[['001-A','19000002315',-3,261,'BR02','PCS'],['001-A','19000002316',-2,261,'BR02','PCS'],['OUTSIDE',nextBom.ops[0],-1,261,'BR02','PCS']]);
  if(id==='7000')return gviz(['Material','Texto breve material','UM básica','Centro','Utilização livre','Val.utiliz.livre'],[
   ['001-A','Material de teste','PCS','BR02',9,18],['002-B','Peça do novo projeto','PCS','BR02',12,24],
   ['999-Z','Sobra de projeto antigo','PCS','BR02',4,40],['11242550-00','TIRRENO','KG','BR02',40,400],['000-0','Zerado','PCS','BR02',0,0]]);
 }
 return apiResponse(url);
}
const projectRow=(ui,material)=>[...ui.container.querySelectorAll('.stock-projects-table tbody tr')].find(row=>row.querySelector('.code')?.textContent===material);
const cells=row=>[...row.querySelectorAll('td')].map(cell=>cell.textContent);

test('Valores da devolução ordenam o recorte do maior ao menor no cartão e no Excel',async t=>{
 const x=require('xlsx');
 let exported;
 excelDownloadHandler=book=>{exported=x.utils.sheet_to_json(book.Sheets.Devolucoes_Warehouse,{defval:null});};
 t.after(()=>{excelDownloadHandler=null;});
 const order='19000009001';
 const base={...bom,name:'BC12LE',revision:'BOM 1447',ops:[order],rows:[{...bom.rows[0],material:'090-RES',required:9,consumption:{[order]:0}}]};
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos&returnProject=all',respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&!id)return Response.json([{...base,rows:undefined}]);
  if(url.pathname==='/api/data'&&id===base.id)return Response.json(base);
  if(url.pathname==='/api/ana-source'&&url.searchParams.get('sheet')==='ZPP009')return gviz(['Ordem','Material','BOM QTY','Unidade'],[[order,'090-RES',9,'PCS']]);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro','UM básica'],[['OUTSIDE',order,-1,261,'BR02','PCS']]);
  if(url.pathname==='/api/warehouse-returns')return Response.json({records:[],canEdit:false});
  if(url.pathname==='/api/automatic'&&id==='7000')return gviz(
   ['Material','Texto breve material','UM básica','Centro','Utilização livre','Val.utiliz.livre'],
   [['001-SEM','Sem valor','PCS','BR02',3,''],['003-ZERO','Valor zero','PCS','BR02',2,0],
    ['080-TOTAL','Maior valor a devolver','PCS','BR02',30,90],['090-RES','Reserva alta','PCS','BR02',10,200]]
  );
  return projectsApi(url);
 }});
 await ui.click('.stock-projects-actions button','Analisar saldo 7000');
 const cards=()=>[...ui.container.querySelectorAll('.return-card')];
 const codes=()=>cards().map(card=>card.querySelector('.code').textContent);
 await ui.settle(()=>cards().length===4);
 assert.deepEqual(codes(),['080-TOTAL','090-RES','003-ZERO','001-SEM']);
 assert.match(cards()[1].querySelector('.return-target .return-card-money').textContent,/R\$\s*20,00/);
 assert.match(cards()[2].querySelector('.return-target .return-card-money').textContent,/R\$\s*0,00/);
 assert.match(cards()[3].querySelector('.return-target .return-card-money').textContent,/Sem valor informado/);
 const select=ui.container.querySelector('select[aria-label="Ordenar a devolução"]');
 await act(async()=>{select.value='unitValue';select.dispatchEvent(new Event('change',{bubbles:true}));});
 assert.deepEqual(codes(),['090-RES','080-TOTAL','003-ZERO','001-SEM']);
 await ui.click('.returns-toolbar button','Exportar recorte');
 await ui.settle(()=>exported);
 assert.deepEqual(exported.map(row=>[row.Material,row['Valor unitário 7000 (R$)'],row['Valor a devolver (R$)']]),[
  ['090-RES',20,20],['080-TOTAL',3,90],['003-ZERO',0,0],['001-SEM',null,null],
 ]);
 ui.assertHealthy();
});

test('Posto a Posto na devolução usa a BOM selecionada no cartão, no filtro e no Excel',async t=>{
 const first={...bom,name:'BC12LE',revision:'BOM 1447'};
 const second={...nextBom,name:'BC12S02',revision:'BOM 1587',rows:[{...bom.rows[0],consumption:{[nextBom.ops[0]]:0}}]};
 const x=require('xlsx');let downloaded=null,saved=null,posts=0;
 excelDownloadHandler=(book)=>{downloaded=x.utils.sheet_to_json(book.Sheets.Devolucoes_Warehouse);};
 t.after(()=>{excelDownloadHandler=null;});
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos&returnProject='+encodeURIComponent(first.id),respond(url,init){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/ana-source'&&url.searchParams.get('sheet')==='ZPP009')return gviz(['Ordem','Material','BOM QTY','Unidade'],[...first.ops,...second.ops].map(op=>[op,'001-A',3,'PCS']));
  if(url.pathname==='/api/data'){
   if(!id)return Response.json([first,second].map(({rows,...meta})=>meta));
   if(id===first.id||id===second.id)return Response.json(id===first.id?first:second);
  }
  if(url.pathname==='/api/warehouse-returns')return Response.json({records:[],canEdit:true});
  if(url.pathname==='/api/posto-a-posto'){
   if(init?.method==='POST'){
    posts++;const body=JSON.parse(init.body);
    assert.equal(id,first.id);assert.equal(body.revision,'BOM 1447');assert.equal(body.version,'new');
    saved={fileName:body.fileName,sheet:body.sheet,rows:body.rows,importedAt:'2026-11-10T10:00:00Z'};
   }
   if(id===second.id)return Response.json({canImport:false,name:second.name,revision:second.revision,version:'s2',layout:{fileName:'BC12_1587.xlsx',sheet:'Posto a Posto',importedAt:'2026-11-10T10:00:00Z',rows:[{material:'001-A',posto:'P7',rack:'R7',location:'C7'}]}});
   return Response.json({canImport:true,name:first.name,revision:first.revision,version:saved?'s1':'new',layout:saved});
  }
  return projectsApi(url);
 }});
 await ui.click('.stock-projects-actions button','Analisar saldo 7000');
 const inputSelector='input[aria-label="Arquivo de Posto a Posto"]';
 await ui.settle(()=>ui.container.querySelector(inputSelector));
 const book=x.utils.book_new();
 x.utils.book_append_sheet(book,x.utils.aoa_to_sheet([['Material','Posto','Rack','Localização'],['001-A','P1','R1','C1'],['001-A','P2','R2','C2']]),'Master List');
 const bytes=x.write(book,{type:'buffer',bookType:'xlsx'});
 const file=new window.File([bytes],'BC12_1447_Teste.xlsx');
 file.arrayBuffer=async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 const input=ui.container.querySelector(inputSelector);
 Object.defineProperty(input,'files',{value:[file],configurable:true});
 await act(async()=>{input.dispatchEvent(new Event('change',{bubbles:true}));});
 await ui.settle(()=>ui.container.querySelector('.return-posto-preview'));
 assert.equal(posts,0);
 await ui.click('.return-posto-preview button','Salvar Posto a Posto desta BOM');
 await ui.settle(()=>ui.container.querySelector('.return-card .return-posto-tags'));
 const places=()=>ui.container.querySelector('.return-card .return-posto-tags')?.textContent||'';
 assert.match(places(),/P1 · Rack R1 · C1/);assert.match(places(),/P2 · Rack R2 · C2/);
 async function choose(label,value){
  const select=ui.container.querySelector('select[aria-label="'+label+'"]');
  await act(async()=>{select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}));});
 }
 await choose('Posto da devolução','P2');
 assert.doesNotMatch(places(),/Rack R1/);
 await ui.click('.returns-toolbar button','Exportar recorte');
 await ui.settle(()=>downloaded);
 assert.equal(downloaded.find(row=>row.Material==='001-A')['Posto a Posto'],'P2 · Rack R2 · C2');
 await choose('Projeto da devolução',second.id);
 await ui.settle(()=>places().includes('P7 · Rack R7 · C7'));
 assert.doesNotMatch(places(),/Rack R[12]/);
 assert.equal(ui.container.querySelector(inputSelector),null);
 ui.assertHealthy();
});

const supplyFixture=()=>({from:'2026-10-01',to:'2026-10-10',requestSource:'Solicitacoes.xlsx',movementSource:'Transferencias.xlsx',confirmed:true,version:'supply-1',updatedAt:'2026-10-16T12:00:00Z',requests:[{material:'001-A',description:'Material de teste',unit:'PCS',quantity:100,origin:'2000',reference:'SOL-10',date:'2026-10-01'}],movements:[['2000',-150,'1'],['7000',150,'2']].map(([depot,quantity,item])=>({material:'001-A',description:'Material de teste',unit:'PCS',plant:'BR02',depot,counterDepot:'',quantity,document:'4900000001',year:'2026',item,type:'311',postingDate:'2026-10-05',entryDate:'2026-10-05',entryTime:'10:00:00',user:'WHUSER',special:''}))});

test('visão gerencial destaca entrega excedente, separa saldo atual e mostra comprovantes e Excel compartilhado para Consulta',async t=>{
 const x=require('xlsx');let downloaded=null;
 excelDownloadHandler=(book)=>{downloaded=x.read(x.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});};t.after(()=>{excelDownloadHandler=null;});
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos',respond:(url)=>url.pathname==='/api/supply-audit'?Response.json({audit:supplyFixture(),canEdit:false}):projectsApi(url)});
 await ui.settle(()=>ui.container.querySelector('.supply-row.supply-over'));
 assert.equal(ui.container.querySelector('input[aria-label="Arquivo de solicitações"]'),null,'Consulta não importa nem salva');
 assert.match(ui.container.querySelector('.supply-row.supply-over').textContent,/Solicitado: 100 PCS.*Recebido líquido: 150 PCS/);
 assert.match(ui.container.querySelector('.supply-row.supply-over').textContent,/4900000001\/2026/);
 assert.equal(ui.container.querySelector('.supply-critical>strong').textContent,'1');
 assert.equal(ui.container.querySelector('.supply-surplus>strong').textContent,'—','ausência de leitura de estoque não vira zero');
 await ui.click('.stock-projects-actions button','Analisar saldo 7000');await ui.settle(()=>projectRow(ui,'001-A'));
 const row=ui.container.querySelector('.supply-row[data-material="001-A"]');
 assert.match(row.textContent,/\+50 PCS recebidos além do pedido/);assert.match(row.querySelector('.supply-account').textContent,/Necessidade restante 1 PCS.*Saldo livre 7000 9 PCS.*Saldo excedente 8 PCS/);
 assert.equal(ui.container.querySelector('.stock-projects-config').open,false,'configuração recolhida depois da leitura');
 const requestsBefore=ui.requests.length;
 await ui.click('.supply-critical');
 assert.equal(ui.container.querySelectorAll('.supply-row').length,1);assert.equal(ui.requests.length,requestsBefore,'filtros não consultam as fontes');
 await ui.click('.stock-projects-actions button','Exportar análise completa');await ui.settle(()=>downloaded!==null);
 const summary=x.utils.sheet_to_json(downloaded.Sheets.Resumo_gerencial).find(line=>line.Material==='001-A');
 assert.equal(summary['Entrega acima do solicitado'],50);assert.equal(summary['Saldo excedente'],8);
 assert.equal(x.utils.sheet_to_json(downloaded.Sheets.Documentos_Transferencia)[0].Documento,'4900000001');
 ui.assertHealthy();
});

test('administrador importa solicitações e MB51, confirma período e salva antes de compartilhar',async t=>{
 let stored=null;const posts=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos',respond:(url,init)=>{
  if(url.pathname==='/api/supply-audit'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);stored={...body.data,version:'supply-new',updatedAt:'2026-10-16T12:00:00Z'};}
   return Response.json({audit:stored,canEdit:true});
  }
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  return projectsApi(url);
 }});
 await ui.settle(()=>ui.container.querySelector('input[aria-label="Arquivo de solicitações"]'));
 const setInput=async(label,value)=>{const input=ui.container.querySelector('input[aria-label="'+label+'"]');await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});};
 await setInput('Início da conferência de entregas','2026-10-01');await setInput('Fim da conferência de entregas','2026-10-10');
 async function upload(label,name,matrix){const x=require('xlsx'),book=x.utils.book_new();x.utils.book_append_sheet(book,x.utils.aoa_to_sheet(matrix),'Dados');const bytes=x.write(book,{type:'buffer',bookType:'xlsx'}),file=new window.File([bytes],name);file.arrayBuffer=async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);const input=ui.container.querySelector('input[aria-label="'+label+'"]');Object.defineProperty(input,'files',{value:[file],configurable:true});await act(async()=>{input.dispatchEvent(new Event('change',{bubbles:true}));});await ui.settle(()=>!ui.container.querySelector('.supply-dashboard').textContent.includes('Lendo arquivo…'));}
 await upload('Arquivo de solicitações','Solicitacoes.xlsx',[['Material','Unidade','Quantidade solicitada','Origem','Solicitação','Data'],['001-A','PCS',100,'2000','SOL-10','01/10/2026']]);
 await upload('Arquivo MB51 de transferências','Transferencias.xlsx',[['Material','Depósito','Tipo de movimento','Quantidade','UMB','Doc.material','Item','Data de lançamento','Centro'],['001-A','2000',311,-150,'PCS','4900000001',1,'05/10/2026','BR02'],['001-A','7000',311,150,'PCS','4900000001',2,'05/10/2026','BR02']]);
 assert.equal(posts.length,0);assert.equal(ui.container.querySelector('.supply-critical>strong').textContent,'—','arquivo sem confirmação não produz acusação');
 await ui.click('.supply-confirm input');await ui.settle(()=>ui.container.querySelector('.supply-critical>strong').textContent==='1');
 await ui.click('.supply-dashboard button','Salvar conferência compartilhada');await ui.settle(()=>posts.length===1&&!ui.container.textContent.includes('Salvando conferência…'));
 assert.equal(posts[0].version,'new');assert.equal(posts[0].data.from,'2026-10-01');assert.equal(posts[0].data.to,'2026-10-10');assert.equal(posts[0].data.requests[0].quantity,100);assert.equal(posts[0].data.movements.length,2);
 assert.doesNotMatch(ui.container.querySelector('.supply-saved-state').textContent,/Prévia local/);
 ui.assertHealthy();
});

test('7000 × PROJETOS cruza o saldo com todas as BOMs, respeita os papéis e só lê fontes no clique',async t=>{
 const x=require('xlsx');let downloaded=null;
 excelDownloadHandler=(book,name)=>{downloaded={bytes:x.write(book,{type:'buffer',bookType:'xlsx'}),name};};t.after(()=>{excelDownloadHandler=null;});
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos',respond:url=>projectsApi(url)});
 await ui.settle(()=>ui.container.querySelectorAll('.stock-project-card').length===2);
 assert.equal(ui.container.querySelector('h1').textContent,'SALDO 7000 / 7001 × PROJETOS');
 assert.equal(ui.container.querySelector('.main-nav [aria-selected="true"]').textContent,'Saldo × Projetos');
 assert.equal(ui.requests.some(url=>/automatic/.test(url)),false,'Abrir a aba não lê Google Sheets');
 assert.equal(ui.requests.some(url=>/^\/api\/(data\?id=|op-status|checks)/.test(url)),false,'Link direto não baixa a BOM padrão antes do clique');
 await ui.click('.stock-projects-actions button','Analisar saldo 7000');
 await ui.settle(()=>ui.container.querySelectorAll('.stock-projects-table tbody tr').length===4);
 assert.equal(ui.requests.filter(url=>url.startsWith('/api/automatic?id=consumo')).length,1,'MB51 lida uma única vez para as duas BOMs');
 assert.equal(projectRow(ui,'000-0'),undefined,'Saldo zero fica fora');
 const old=projectRow(ui,'999-Z');
 assert.equal(old.className,'stock-project-return_all');assert.match(cells(old)[5],/^4/);assert.match(cells(old)[2],/Nenhum projeto considerado/);
 const current=projectRow(ui,'001-A');
 // OP 2315 consumiu 3/3; OP 2316 consumiu 2/3 → falta 1. Saldo 9 → manter 1, devolver 8.
 assert.equal(current.className,'stock-project-return_excess');assert.match(cells(current)[3],/^1/);assert.match(cells(current)[5],/^8/);
 const incoming=projectRow(ui,'002-B');
 // OP do projeto novo sem MB51 = não iniciada → BOM cheia 5.
 assert.match(cells(incoming)[2],/BC10X · BOM 1400/);assert.match(cells(incoming)[4],/^5/);assert.match(cells(incoming)[5],/^7/);
 assert.match(ui.container.querySelector('.stock-projects-metrics').textContent,/Devolver ao 2000\s*3/);
 const reads=ui.requests.length;
 await ui.click('.stock-project-card:nth-child(2) .stock-project-role button','Fora da análise');
 const excluded=projectRow(ui,'002-B');
 assert.equal(excluded.className,'stock-project-return_all');assert.match(cells(excluded)[5],/^12/);
 assert.match(cells(excluded)[2],/Também em: BC10X · BOM 1400 \(fora da análise\)/);
 assert.equal(ui.requests.length,reads,'Trocar o papel recalcula sem nova consulta');
 await ui.click('.stock-project-card:nth-child(2) .stock-project-role button','Vai entrar');
 assert.match(cells(projectRow(ui,'002-B'))[4],/^5/);
 await ui.click('.stock-projects-actions button','Exportar análise completa');await ui.settle(()=>downloaded!==null);
 assert.match(downloaded.name,/Saldo_7000_x_Projetos/);
 const book=x.read(downloaded.bytes,{type:'buffer'});
 assert.deepEqual(book.SheetNames,['Resumo_gerencial','Entregas_x_Solicitado','Documentos_Transferencia','Devolucao_2000','Uso_por_Projeto','PN_entre_BOMs','Criterios']);
 const totals=x.utils.sheet_to_json(book.Sheets.Devolucao_2000);
 assert.equal(totals.length,4);assert.equal(totals.find(row=>row.SAP==='999-Z')['Devolver ao 2000'],4);
 assert.match(x.utils.sheet_to_csv(book.Sheets.Criterios),/BC10X · BOM 1400 — Vai entrar/);
 assert.match(x.utils.sheet_to_csv(book.Sheets.Criterios),new RegExp(fs.readFileSync(rootDir+'/lib/version.ts','utf8').match(/MB51-\d+/)[0]),'planilha traz a versão atual do portal');
 ui.assertHealthy();
});

test('7000 × PROJETOS filtra PNs comuns, compara quantidades e exporta também a BOM fora da análise',async t=>{
 const shared={...nextBom,rows:[...nextBom.rows,{...bom.rows[0],id:'shared',required:7,classification:'A'}]};
 const respond=url=>url.pathname==='/api/data'&&url.searchParams.get('id')===nextBom.id
  ?Response.json(shared):projectsApi(url);
 const x=require('xlsx');let downloaded=null;
 excelDownloadHandler=(book)=>{downloaded=x.read(x.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer'});};
 t.after(()=>{excelDownloadHandler=null;});
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos',respond});
 await ui.settle(()=>ui.container.querySelectorAll('.stock-project-card').length===2);
 await ui.click('.stock-projects-actions button','Analisar saldo 7000');
 await ui.settle(()=>projectRow(ui,'001-A'));
 let row=projectRow(ui,'001-A');
 assert.equal(row.querySelector('.stock-project-commonality').dataset.kind,'common_all');
 assert.match(row.querySelector('.stock-project-bom-comparison').textContent,/3 PCS\/OP.*7 PCS\/OP/);
 assert.match(cells(row)[4],/^8/,'1 PCS da BOM atual + 7 da próxima');
 const reads=ui.requests.length;
 await ui.click('.stock-project-card:nth-child(2) .stock-project-role button','Fora da análise');
 row=projectRow(ui,'001-A');
 assert.equal(row.querySelector('.stock-project-commonality').dataset.kind,'common_all');
 assert.match(cells(row)[4],/^1/,'mudar o papel altera a reserva, não a presença do PN');
 const filter=ui.container.querySelector('select[aria-label="Comparação de PN entre BOMs"]');
 await act(async()=>{filter.value='common';filter.dispatchEvent(new window.Event('change',{bubbles:true}));});
 await ui.settle(()=>ui.container.querySelectorAll('.stock-projects-table tbody tr').length===1);
 assert.equal(projectRow(ui,'002-B'),undefined);
 await ui.click('.stock-projects-actions button','Exportar análise completa');
 await ui.settle(()=>downloaded!==null);
 const totals=x.utils.sheet_to_json(downloaded.Sheets.Devolucao_2000);
 assert.equal(totals.length,1);assert.equal(totals[0]['BOMs com PN'],2);
 const comparison=x.utils.sheet_to_json(downloaded.Sheets.PN_entre_BOMs);
 assert.equal(comparison.length,2);
 assert.deepEqual(comparison.map(item=>[item.Papel,item['Qtd. BOM por OP/ônibus']]),[['Em produção',3],['Fora da análise',7]]);
 await ui.click('.warehouse-clear-filters','Limpar filtros');
 assert.equal(ui.container.querySelectorAll('.stock-projects-table tbody tr').length,4);
 assert.equal(ui.requests.length,reads,'comparar, filtrar e mudar papéis não relê as fontes');
 ui.assertHealthy();
});

test('7000 × PROJETOS sem MB51 usa a BOM cheia das OPs abertas e avisa',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos',respond:url=>projectsApi(url,{mb51Fails:true})});
 await ui.settle(()=>ui.container.querySelectorAll('.stock-project-card').length===2);
 await ui.click('.stock-projects-actions button','Analisar saldo 7000');
 await ui.settle(()=>ui.container.querySelectorAll('.stock-projects-table tbody tr').length===4);
 assert.match(ui.container.querySelector('.stock-projects [role="alert"]').textContent,/MB51 indisponível/);
 const current=projectRow(ui,'001-A');
 // 2 OPs abertas × 3 PCS = 6 → manter 6, devolver 3.
 assert.match(cells(current)[3],/^6/);assert.match(cells(current)[5],/^3/);
 ui.assertHealthy();
});

// MB51-66 · BOM do plano (OEBOM): qtd. por ônibus × ônibus restantes, editável sem nova leitura.
test('7000 × PROJETOS soma a BOM do plano e recalcula ao mudar os ônibus restantes',async t=>{
 const plan={id:'plano:bc10s01-dwb1391',name:'BC10S01 · DWB1391',revision:'A7_V9',units:4,version:'p1',
  rows:[{id:'1',material:'999-Z',description:'Sobra',unit:'PCS',required:1,source:'Stats'}]};
 const posts=[];
 const respond=(url,init)=>{
  if(url.pathname==='/api/plan-boms'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);plan.units=body.units;return Response.json({...plan,rows:undefined});}
   const id=url.searchParams.get('id');
   return Response.json(id?plan:{plans:[{...plan,rows:undefined}],canEdit:true});
  }
  return projectsApi(url);
 };
 const ui=await mount(t,{url:'https://portal.test/?modulo=projetos',respond});
 await ui.settle(()=>ui.container.querySelectorAll('.stock-project-card').length===3);
 assert.match(ui.container.querySelector('.stock-plan-list').textContent,/BC10S01 · DWB1391.*4 ônibus restantes/);
 await ui.click('.stock-projects-actions button','Analisar saldo 7000');
 await ui.settle(()=>ui.container.querySelectorAll('.stock-projects-table tbody tr').length===4);
 let row=projectRow(ui,'999-Z');
 // saldo 4, 1/ônibus × 4 ônibus → manter 4, devolver 0
 assert.match(cells(row)[2],/1 PCS\/ônibus × 4 ônibus/);assert.match(cells(row)[4],/^4/);assert.match(cells(row)[5],/^0/);
 const input=ui.container.querySelector('.stock-plan-edit input');
 await typeInto(input,'1');
 await ui.click('.stock-plan-edit button','Salvar');
 await ui.settle(()=>/^3/.test(cells(projectRow(ui,'999-Z'))[5]));
 assert.deepEqual(posts,[{action:'units',id:plan.id,units:1}]);
 ui.assertHealthy();
});

// MB51-57 · apagar BOM errada e isolamento por BOM
const wrongBom={id:'consumo:bc99-errada',name:'BC99',revision:'CONSUMO',source:'Fixture local',version:'gen-1',
 ops:['19000008001'],rows:[{id:'1',material:'777-B',description:'Peça só da BOM errada',unit:'PCS',classification:'A',required:4,consumption:{'19000008001':null}}]};
function bomsApi({role='admin',boms=[bom,wrongBom],deleted=[]}={}){
 return (url,init)=>{
  if(url.pathname==='/api/session')return Response.json({role});
  if(url.pathname==='/api/data-meta'){const body=JSON.parse(init.body);const target=boms.find(item=>item.id===body.id);Object.assign(target,{name:body.name.trim(),revision:body.revision.trim()});return Response.json({id:target.id,name:target.name,revision:target.revision,version:target.version,updatedAt:'2026-09-30T13:00:00Z'});}
  if(url.pathname==='/api/data'){
   const id=url.searchParams.get('id');
   if(init?.method==='DELETE'){deleted.push(url.search);boms.splice(boms.findIndex(item=>item.id===id),1);return Response.json({deleted:id,rows:1,statuses:2,checks:3});}
   if(!id)return Response.json(boms.map(item=>({...item,rows:undefined})));
   const found=boms.find(item=>item.id===id);
   if(id.startsWith('consumo:'))return found?Response.json(found):Response.json({error:'BOM não encontrada. Ela pode ter sido apagada; escolha outra BOM ativa.'},{status:404});
  }
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id').startsWith('consumo:'))
   return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
    ['001-A','19000002315',-3,261,'BR02'],['001-A','19000002316',-2,261,'BR02'],['777-B','19000008001',-1,261,'BR02'],['777-B','19000002315',-9,261,'BR02']]);
  return apiResponse(url);
 };
}

test('BOM selecionada pelo endereço puxa somente as próprias linhas, OPs, status e marcações',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&bom='+encodeURIComponent(wrongBom.id),respond:bomsApi()});
 await ui.settle(()=>ui.container.querySelector('.active-bom'));
 const bomReads=ui.requests.filter(url=>/^\/api\/(data\?id=consumo|op-status|checks)/.test(url));
 assert.ok(bomReads.length>=2);
 assert.ok(bomReads.every(url=>url.includes(encodeURIComponent(wrongBom.id))),'Nenhuma leitura da outra BOM: '+bomReads.join(' '));
 assert.match(ui.container.querySelector('.active-bom').textContent,/BC99 · CONSUMO/);
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.view-tabs button','BOM × OP');
 await ui.settle(()=>ui.container.querySelector('.main-panel tbody tr'));
 const text=ui.container.querySelector('.main-panel tbody').textContent;
 assert.match(text,/777-B/);assert.doesNotMatch(text,/001-A/,'Material de outra BOM não aparece');
 // A MB51 traz 9 PCS do 777-B na OP de outra BOM: só a OP desta BOM conta.
 const row=[...ui.container.querySelectorAll('.main-panel tbody tr')].find(tr=>tr.textContent.includes('777-B'));
 assert.match(row.querySelector('.consumption').textContent,/^1$/);
 ui.assertHealthy();
});

test('administrador apaga uma BOM com confirmação e também pode selecionar a BOM inicial para exclusão',async t=>{
 const deleted=[],boms=[bom,wrongBom];
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&bom='+encodeURIComponent(wrongBom.id),respond:bomsApi({boms,deleted})});
 await ui.settle(()=>ui.container.querySelector('.bom-remove')&&!ui.container.querySelector('.bom-remove').disabled);
 await ui.click('.bom-remove');
 await ui.settle(()=>document.querySelector('.remove-dialog'));
 const dialog=document.querySelector('.remove-dialog');
 assert.match(dialog.textContent,/BC99 — CONSUMO · 1 OP(?!s)/);assert.match(dialog.textContent,/status das OPs/);
 assert.equal(deleted.length,0,'Abrir a confirmação não apaga');
 const confirm=[...dialog.querySelectorAll('button')].find(button=>button.textContent.includes('Apagar definitivamente'));
 await act(async()=>{confirm.click();});
 await ui.settle(()=>deleted.length===1&&!document.querySelector('.remove-dialog'));
 assert.equal(deleted[0],'?id='+encodeURIComponent(wrongBom.id)+'&version=gen-1');
 await ui.settle(()=>new URL(location.href).searchParams.get('bom')===bom.id);
 await ui.settle(()=>ui.container.querySelector('.bom-remove')?.disabled===false);
 assert.match(ui.container.querySelector('.bom-remove').title,/Apagar a BOM selecionada/);
 await ui.click('.bom-remove');await ui.settle(()=>document.querySelector('.remove-dialog'));
 assert.match(document.querySelector('.remove-dialog').textContent,/BOM de teste/);
 assert.equal(deleted.length,1,'Abrir a confirmação da BOM inicial não exclui nada');
 await pressIn(ui,'.remove-dialog button','Cancelar');
 ui.assertHealthy();
});

test('excluir a última BOM deixa o cadastro vazio, limpa o link antigo e mantém Cadastrar nova BOM disponível',async t=>{
 const deleted=[],boms=[bom];
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&bom='+encodeURIComponent(bom.id),respond:bomsApi({boms,deleted})});
 await ui.settle(()=>ui.container.querySelector('.bom-remove')?.disabled===false);
 await ui.click('.bom-remove');await ui.settle(()=>document.querySelector('.remove-dialog'));
 await pressIn(ui,'.remove-dialog button','Apagar definitivamente');
 await ui.settle(()=>ui.container.querySelector('.bom-empty'));
 assert.match(ui.container.querySelector('.bom-empty').textContent,/Nenhuma BOM cadastrada/);
 assert.equal(new URL(location.href).searchParams.has('bom'),false);
 assert.equal(window.localStorage.getItem('wbyd:bom-ativa'),null);
 assert.equal(ui.container.querySelector('button[aria-label="Cadastrar nova BOM"]').disabled,false);
 assert.equal(ui.container.querySelector('.active-bom'),null);
 ui.assertHealthy();
});

test('perfil consulta não vê o botão de apagar BOM',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&bom='+encodeURIComponent(wrongBom.id),respond:bomsApi({role:'viewer'})});
 await ui.settle(()=>ui.container.querySelector('.active-bom'));
 assert.equal(ui.container.querySelector('.bom-remove'),null);
 ui.assertHealthy();
});

test('link com BOM inexistente volta para uma BOM válida',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&bom=consumo:apagada',respond:bomsApi({boms:[bom]})});
 await ui.settle(()=>new URL(location.href).searchParams.get('bom')===bom.id&&ui.container.querySelector('.active-bom'));
 assert.match(ui.container.querySelector('.active-bom').textContent,/BOM de teste/);
 ui.assertHealthy();
});

test('Editar quantidade da BOM fica abaixo do valor, salva apenas a OP e conserva a correção ao atualizar',async t=>{
 const posts=[];
 let stored={...bom,version:'quantity-v1',updatedAt:'2026-10-26T12:00:00Z',rows:bom.rows.map(row=>({...row}))};
 const preview=()=>({id:bom.id,name:bom.name,revision:bom.revision,version:stored.version,updatedAt:stored.updatedAt,material:'001-A',description:'Material de teste',unit:'PCS',op:bom.ops[1],original:3,quantity:posts.length?5:3,ops:bom.ops,history:[]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks')return Response.json({role:'admin',revision:1,checks:{}});
  if(url.pathname==='/api/data'&&url.searchParams.get('id')===bom.id)return Response.json(stored);
  if(url.pathname==='/api/bom-quantity'){
   if(init?.method==='POST'){
    const body=JSON.parse(init.body);posts.push(body);
    stored={...stored,version:'quantity-v2',updatedAt:'2026-10-26T12:01:00Z',rows:stored.rows.map(row=>({...row,bomQuantityOverrides:{[body.op]:{quantity:body.quantity,changeId:'saved'}}}))};
    return Response.json({data:stored,preview:preview(),changedOps:[body.op]});
   }
   assert.equal(url.searchParams.get('op'),bom.ops[1]);return Response.json({preview:preview(),canEdit:true});
  }
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.view-tabs button','Pendências por OP');
 await ui.settle(()=>ui.container.querySelector('.bom-quantity-edit[aria-label*="001-A"]'));
 const button=ui.container.querySelector('.bom-quantity-edit[aria-label*="001-A"]');
 assert.equal(button.closest('td').cellIndex,2);assert.match(button.parentElement.textContent,/^3 PCS.*Editar/);
 await ui.click('.bom-quantity-edit[aria-label*="001-A"]');await ui.settle(()=>document.querySelector('input[aria-label="Nova quantidade da BOM"]'));
 assert.equal(posts.length,0);assert.equal(document.querySelector('input[name="quantity-scope"][value="op"]').checked,true);
 await typeInto(document.querySelector('input[aria-label="Nova quantidade da BOM"]'),'-1');
 await pressIn(ui,'.bom-quantity-save');assert.equal(posts.length,0);assert.match(document.querySelector('.bom-quantity-dialog [role="alert"]').textContent,/igual ou maior que zero/);
 await typeInto(document.querySelector('input[aria-label="Nova quantidade da BOM"]'),'5');
 await typeInto(document.querySelector('textarea[aria-label="Motivo da correção"]'),'Correção informada pela Lídia');
 await pressIn(ui,'.bom-quantity-save');
 await ui.settle(()=>!document.querySelector('.bom-quantity-dialog')&&ui.container.querySelector('.bom-quantity-corrected'));
 assert.equal(posts.length,1);assert.equal(posts[0].op,bom.ops[1]);assert.equal(posts[0].scope,'op');assert.equal(posts[0].quantity,5);assert.equal(posts[0].version,'quantity-v1');assert.equal(posts[0].updatedAt,'2026-10-26T12:00:00Z');
 let row=ui.container.querySelector('.bom-quantity-edit[aria-label*="001-A"]').closest('tr');assert.match(row.cells[2].textContent,/^5/);assert.match(row.cells[3].textContent,/^2/);assert.match(row.cells[4].textContent,/^3/);
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelector('.bom-quantity-corrected'));
 row=ui.container.querySelector('.bom-quantity-edit[aria-label*="001-A"]').closest('tr');assert.match(row.cells[2].textContent,/^5/);assert.equal(stored.rows[0].required,3);
 ui.assertHealthy();
});

test('Editar quantidade permite escolher toda a BOM e exige conferir novamente em conflito',async t=>{
 const posts=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks')return Response.json({role:'admin',revision:1,checks:{}});
  if(url.pathname==='/api/bom-quantity'){
   if(init?.method==='POST'){posts.push(JSON.parse(init.body));return Response.json({error:'A BOM foi alterada. Confira os valores atualizados antes de salvar a quantidade.',code:'BOM_QUANTITY_STALE'},{status:409});}
   return Response.json({preview:{id:bom.id,name:bom.name,revision:bom.revision,version:'v1',updatedAt:'saved-time',material:'001-A',unit:'PCS',op:bom.ops[1],original:3,quantity:3,ops:bom.ops,history:[]},canEdit:true});
  }
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.view-tabs button','Pendências por OP');
 await ui.settle(()=>ui.container.querySelector('.bom-quantity-edit[aria-label*="001-A"]'));await ui.click('.bom-quantity-edit[aria-label*="001-A"]');
 await ui.settle(()=>document.querySelector('input[aria-label="Nova quantidade da BOM"]'));
 await pressIn(ui,'input[name="quantity-scope"][value="bom"]');assert.match(document.querySelector('.bom-quantity-confirm').textContent,/2 OP/);
 await typeInto(document.querySelector('input[aria-label="Nova quantidade da BOM"]'),'1,5');await pressIn(ui,'.bom-quantity-save');
 await ui.settle(()=>document.querySelector('.bom-quantity-reload'));
 assert.equal(posts.length,1);assert.equal(posts[0].scope,'bom');assert.equal(posts[0].quantity,1.5);assert.equal(document.querySelector('.bom-quantity-save'),null);
 await pressIn(ui,'.bom-quantity-reload');await ui.settle(()=>document.querySelector('.bom-quantity-save'));
 assert.equal(posts.length,1,'Conferir novamente só lê a quantidade');await pressIn(ui,'.bom-quantity-dialog button','Cancelar');ui.assertHealthy();
});

test('perfil consulta não recebe controles de editar quantidade da BOM',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo'});await ui.settle(()=>ui.container.querySelector('.shortages'));
 assert.equal(ui.container.querySelector('.bom-quantity-edit'),null);ui.assertHealthy();
});

test('Nova descrição usa o valor salvo, valida o texto e aplica só a descrição em toda a BOM',async t=>{
 const posts=[],[op1,op2]=bom.ops;
 let stored={...bom,version:'description-v1',updatedAt:'2026-10-27T12:00:00Z',rows:bom.rows.map(row=>({...row,bomQuantityOverrides:{[op1]:{quantity:8,changeId:'previous-quantity'}}}))};
 const preview=()=>({id:bom.id,name:bom.name,revision:bom.revision,version:stored.version,updatedAt:stored.updatedAt,material:'001-A',description:posts.length?'Descrição corrigida':'Descrição salva mais recente',originalDescription:'Material de teste',unit:'PCS',op:op2,original:3,quantity:3,ops:bom.ops,history:posts.length?[{id:'description',material:'001-A',unit:'PCS',description:'Descrição corrigida',scope:'bom',ops:bom.ops,previous:bom.ops.map(op=>({op,quantity:op===op1?8:3,description:'Descrição anterior'})),at:'2026-10-27T12:01:00Z',by:'admin',reason:'Texto corrigido'}]:[]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks')return Response.json({role:'admin',revision:1,checks:{}});
  if(url.pathname==='/api/data'&&url.searchParams.get('id')===bom.id)return Response.json(stored);
  if(url.pathname==='/api/bom-quantity'){
   if(init?.method==='POST'){
    const body=JSON.parse(init.body);posts.push(body);
    stored={...stored,version:'description-v2',updatedAt:'2026-10-27T12:01:00Z',rows:stored.rows.map(row=>({...row,bomQuantityOverrides:Object.fromEntries(bom.ops.map(op=>[op,{...row.bomQuantityOverrides?.[op],description:body.description,changeId:'description'}]))}))};
    return Response.json({data:stored,preview:preview(),changedOps:bom.ops});
   }
   return Response.json({preview:preview(),canEdit:true});
  }
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.view-tabs button','Pendências por OP');
 const edit='.bom-quantity-edit[aria-label*="'+op2+'"]';await ui.settle(()=>ui.container.querySelector(edit));await ui.click(edit);
 await ui.settle(()=>document.querySelector('textarea[aria-label="Nova descrição do material"]'));
 const field=document.querySelector('textarea[aria-label="Nova descrição do material"]');assert.equal(field.value,'Descrição salva mais recente');assert.equal(field.maxLength,240);assert.equal(field.getAttribute('translate'),'no');
 await typeInto(field,'   ');await pressIn(ui,'.bom-quantity-save');assert.equal(posts.length,0);assert.match(document.querySelector('.bom-quantity-dialog [role="alert"]').textContent,/descrição com até 240/);
 await typeInto(field,'Descrição corrigida');await pressIn(ui,'input[name="quantity-scope"][value="bom"]');await pressIn(ui,'.bom-quantity-save');
 await ui.settle(()=>!document.querySelector('.bom-quantity-dialog')&&ui.container.querySelector(edit)?.closest('tr').textContent.includes('Descrição corrigida'));
 assert.equal(posts.length,1);assert.equal(posts[0].description,'Descrição corrigida');assert.equal(posts[0].scope,'bom');assert.equal(Object.hasOwn(posts[0],'quantity'),false,'Salvar só a descrição não uniformiza quantidades diferentes');
 assert.equal(stored.rows[0].bomQuantityOverrides[op1].quantity,8);assert.equal(stored.rows[0].bomQuantityOverrides[op2].quantity,undefined);
 await ui.click('button[aria-label="Atualizar dados"]');await ui.settle(()=>ui.container.querySelector(edit)?.closest('tr').textContent.includes('Descrição corrigida'));
 await ui.click(edit);await ui.settle(()=>document.querySelector('.bom-quantity-history'));
 assert.match(document.querySelector('.bom-quantity-history').textContent,/Descrição anterior → Descrição corrigida/);
 await typeInto(document.querySelector('textarea[aria-label="Nova descrição do material"]'),'Texto cancelado');await pressIn(ui,'.bom-quantity-dialog button','Cancelar');
 assert.equal(posts.length,1);assert.equal(document.querySelector('.bom-quantity-dialog'),null);ui.assertHealthy();
});

test('Adicionar item à OP verifica vínculos, confirma destinos e atualiza o consumo sem duplicar',async t=>{
 const [op1,op2]=bom.ops;
 let stored={...bom,version:'op-items-v1',updatedAt:'2026-10-26T12:00:00Z',rows:[{...bom.rows[0],applicableOps:[op1]}]};
 const posts=[];
 const preview=()=>({id:stored.id,name:stored.name,revision:stored.revision,version:stored.version,updatedAt:stored.updatedAt,material:'001-A',presentOps:posts.length?[op1,op2]:[op1],missingOps:posts.length?[]:[op2],reference:{description:'Material de teste',unit:'PCS',classification:'C',quantity:3}});
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks')return Response.json({role:'admin',revision:1,checks:{}});
  if(url.pathname==='/api/data'&&url.searchParams.get('id')===stored.id)return Response.json(stored);
  if(url.pathname==='/api/op-items'){
   if(init?.method==='POST'){
    const body=JSON.parse(init.body);posts.push(body);
    stored={...stored,version:'op-items-v2',updatedAt:'2026-10-26T12:01:00Z',rows:[...stored.rows,{id:'added',material:body.material,description:body.description,required:body.quantity,unit:body.unit,classification:body.classification,applicableOps:body.ops,consumption:Object.fromEntries(bom.ops.map(op=>[op,null]))}]};
    return Response.json({data:stored,preview:preview(),addedOps:[op2],existingOps:[]});
   }
   return Response.json({preview:preview(),canEdit:true});
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.op-item-add'));
 await ui.click('.op-item-add');
 await ui.settle(()=>document.querySelector('.op-item-dialog'));
 await typeInto(document.querySelector('input[aria-label="Material a adicionar"]'),'001-A');
 await pressIn(ui,'.op-item-verify');
 assert.match(document.querySelector('.op-item-present').textContent,new RegExp(op1));
 assert.doesNotMatch(document.querySelector('.op-item-present').textContent,new RegExp(op2));
 assert.match(document.querySelector('.op-item-missing').textContent,new RegExp(op2));
 assert.equal(document.querySelector('.op-item-save').disabled,true,'Escolher a OP faz parte da confirmação');
 assert.equal(posts.length,0,'Verificar não adiciona nada');
 await pressIn(ui,'input[aria-label="Adicionar à OP '+op2+'"]');
 await typeInto(document.querySelector('input[aria-label="Quantidade por OP"]'),'5');
 assert.match(document.querySelector('.op-item-confirm').textContent,/Deseja adicionar/);
 await pressIn(ui,'.op-item-save');
 await ui.settle(()=>!document.querySelector('.op-item-dialog')&&posts.length===1&&ui.container.querySelector('.op-rail'));
 assert.deepEqual(posts[0].ops,[op2]);assert.equal(posts[0].quantity,5);assert.equal(posts[0].version,'op-items-v1');
 const select=[...ui.container.querySelectorAll('.op-select')].find(node=>node.textContent.includes(op2));
 await act(async()=>select.click());
 await ui.settle(()=>[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].some(node=>node.textContent.includes('001-A')));
 const row=[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(node=>node.textContent.includes('001-A'));
 assert.match(row.querySelectorAll('td')[2].textContent,/^5/);assert.match(row.querySelectorAll('td')[3].textContent,/^2/);
 assert.match(row.textContent,/Inclusão manual nesta OP/);
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelector('.op-item-add')&&!ui.container.querySelector('.op-item-add').disabled);
 assert.equal(stored.rows.length,2,'Uma atualização mantém somente uma inclusão');
 await ui.click('.op-item-add');await ui.settle(()=>document.querySelector('.op-item-dialog'));
 await typeInto(document.querySelector('input[aria-label="Material a adicionar"]'),'001-A');
 await pressIn(ui,'.op-item-verify');
 assert.match(document.querySelector('.op-item-missing').textContent,/já existe em todas as OPs/);
 assert.equal(document.querySelector('.op-item-save'),null,'Já existente em todas: não oferece uma inclusão duplicada');
 await pressIn(ui,'.op-item-dialog button','Cancelar');
 assert.equal(posts.length,1);ui.assertHealthy();
});

test('Adicionar item à OP exige verificar novamente quando a BOM muda',async t=>{
 const posts=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks')return Response.json({role:'admin',revision:1,checks:{}});
  if(url.pathname==='/api/op-items'){
   if(init?.method==='POST'){posts.push(JSON.parse(init.body));return Response.json({error:'A BOM foi alterada desde a verificação. Verifique as OPs novamente antes de adicionar.',code:'OP_ITEMS_STALE'},{status:409});}
   return Response.json({preview:{id:bom.id,name:bom.name,revision:bom.revision,version:'v1',updatedAt:'2026-10-26',material:'NEW-ITEM',presentOps:[],missingOps:bom.ops,reference:null},canEdit:true});
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.op-item-add'));
 await ui.click('.op-item-add');await ui.settle(()=>document.querySelector('.op-item-dialog'));
 await typeInto(document.querySelector('input[aria-label="Material a adicionar"]'),'NEW-ITEM');await pressIn(ui,'.op-item-verify');
 await typeInto(document.querySelector('input[aria-label="Descrição do item a adicionar"]'),'Peça nova');
 await pressIn(ui,'input[aria-label="Adicionar à OP '+bom.ops[0]+'"]');
 await pressIn(ui,'.op-item-save');
 await ui.settle(()=>document.querySelector('.op-item-dialog [role="alert"]'));
 assert.match(document.querySelector('.op-item-dialog [role="alert"]').textContent,/Verifique as OPs novamente/);
 assert.equal(document.querySelector('.op-item-save'),null);
 assert.equal(document.querySelector('input[aria-label="Material a adicionar"]').value,'NEW-ITEM');
 assert.equal(document.querySelector('.op-item-verify').disabled,false);
 assert.equal(posts.length,1);
 await pressIn(ui,'.op-item-dialog button','Cancelar');ui.assertHealthy();
});

test('perfil consulta não recebe o botão de adicionar item às OPs',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo'});
 await ui.settle(()=>ui.container.querySelector('.shortages'));
 assert.equal(ui.container.querySelector('.op-item-add'),null);ui.assertHealthy();
});

test('Marcar tudo como OK envia listas grandes em partes e ignora itens já atendidos',async t=>{
 const rows=Array.from({length:2600},(_,i)=>({id:String(i),material:'M'+String(i).padStart(4,'0'),description:'Peça',unit:'PCS',classification:'C',required:1,consumption:{'19000002315':0,'19000002316':0}}));
 rows.push({id:'done',material:'001-A',description:'Já atendido',unit:'PCS',classification:'C',required:3,consumption:{}});
 const posts=[],sent=[];let checks={},revision=0;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({...bom,rows});
  if(url.pathname==='/api/checks'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body.keys.length);sent.push(body.keys);for(const key of body.keys)checks[key]=true;revision++;return Response.json({revision,count:Object.keys(checks).length});}
   return Response.json({role:'admin',revision,checks});
  }
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id').startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
   ['001-A','19000002315',-3,261,'BR02'],['001-A','19000002316',-3,261,'BR02'],['11242550-00','19000002315',-15,261,'BR02'],['11242550-00','19000002316',-15,261,'BR02']]);
  return apiResponse(url);
 }});
 window.confirm=()=>true;
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>/Marcar tudo como OK \(5\.200\)/.test(ui.container.querySelector('.manual-bulk')?.textContent||''));
 await ui.click('.manual-bulk');
 await ui.settle(()=>posts.length===2&&/Tudo marcado como OK/.test(ui.container.querySelector('.manual-bulk').textContent));
 assert.deepEqual(posts,[5000,200],'Duas partes; os 2 itens já atendidos pela MB51 não são gravados');
 const all=sent.flat();assert.deepEqual(all,[...all].sort(),'Em ordem de OP: cada parte toca poucas páginas de marcação no banco');
 assert.ok(sent[0][0].startsWith('19000002315|')&&sent[1].every(key=>key.startsWith('19000002316|')),'A primeira OP vai inteira antes da segunda');
 ui.assertHealthy();
});

test('Marcar tudo como OK fica clicável sem itens, com SAP atendido e após marcar',async t=>{
 const posts=[];let checks={},revision=0,confirmations=0;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);for(const key of body.keys)checks[key]=true;return Response.json({revision:++revision});}
   return Response.json({role:'admin',revision,checks});
  }
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id').startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[
   ['001-A','19000002315',-3,261,'BR02'],['001-A','19000002316',-2,261,'BR02'],['11242550-00','19000002315',-15,261,'BR02'],['11242550-00','19000002316',-15,261,'BR02']]);
  return apiResponse(url);
 }});
 window.confirm=()=>{confirmations++;return true;};
 const button=()=>ui.container.querySelector('.manual-bulk');
 await ui.settle(()=>button());
 assert.equal(button().disabled,false,'Disponível antes de atualizar as fontes');
 await ui.click('.manual-bulk');
 assert.match(document.body.textContent,/Clique em Atualizar dados para carregar os itens desta BOM/);
 assert.equal(posts.length,0);
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>/Marcar tudo como OK \(1\)/.test(button()?.textContent||''));
 const complete=[...ui.container.querySelectorAll('.shortage-view-tabs button')].find(node=>node.textContent.startsWith('Atendidos no SAP'));
 await act(async()=>complete.click());
 await ui.settle(()=>/\(0\)/.test(button()?.textContent||''));
 assert.equal(button().disabled,false,'Clicável na aba Atendidos no SAP');
 await ui.click('.manual-bulk');
 assert.match(document.body.textContent,/já estão atendidos no SAP ou pertencem a OPs concluídas/);
 assert.equal(posts.length,0,'Itens atendidos não geram gravações redundantes');
 assert.equal(confirmations,0);
 const missing=[...ui.container.querySelectorAll('.shortage-view-tabs button')].find(node=>node.textContent.startsWith('Diferenças BOM × SAP'));
 await act(async()=>missing.click());
 await ui.settle(()=>/\(1\)/.test(button()?.textContent||''));
 await ui.click('.manual-bulk');
 await ui.settle(()=>posts.length===1&&/Tudo marcado como OK/.test(button().textContent));
 assert.equal(button().disabled,false,'Continua clicável depois de marcar tudo');
 await ui.click('.manual-bulk');
 assert.match(document.body.textContent,/Todos os itens desta seleção já estão marcados como OK/);
 assert.equal(posts.length,1);
 assert.equal(confirmations,1);
 await typeInto(ui.container.querySelector('input[aria-label="Buscar material ou OP"]'),'material-inexistente');
 await ui.settle(()=>/\(0\)/.test(button()?.textContent||''));
 assert.equal(button().disabled,false,'Continua clicável com filtro vazio');
 await ui.click('.manual-bulk');
 assert.match(document.body.textContent,/Nenhum item encontrado nos filtros atuais/);
 assert.equal(posts.length,1);
 ui.assertHealthy();
});

test('Marcar tudo como OK aceita clique durante gravação sem duplicar o pedido',async t=>{
 const posts=[];let checks={},revision=0,confirmations=0,finishWrite;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/checks'){
   if(init?.method==='POST'){
    const body=JSON.parse(init.body);posts.push(body);
    return new Promise(resolve=>{finishWrite=()=>{for(const key of body.keys)checks[key]=true;resolve(Response.json({revision:++revision}));};});
   }
   return Response.json({role:'admin',revision,checks});
  }
  return apiResponse(url);
 }});
 window.confirm=()=>{confirmations++;return true;};
 await ui.click('button[aria-label="Atualizar dados"]');
 const button=()=>ui.container.querySelector('.manual-bulk');
 await ui.settle(()=>button()&&!/\(0\)/.test(button().textContent));
 await ui.click('.manual-bulk');
 await ui.settle(()=>posts.length===1&&button().getAttribute('aria-busy')==='true');
 assert.equal(button().disabled,false,'O botão permanece clicável enquanto salva');
 await ui.click('.manual-bulk');
 assert.match(document.body.textContent,/As marcações estão sendo salvas. Aguarde a conclusão/);
 assert.equal(posts.length,1,'O segundo clique não inicia outra gravação');
 assert.equal(confirmations,1,'O segundo clique não abre outra confirmação');
 await act(async()=>finishWrite());
 await ui.settle(()=>button().getAttribute('aria-busy')==='false');
 ui.assertHealthy();
});

test('Limpar marcações da OP selecionada pede confirmação e preserva as outras OPs; cota de gravação esgotada mostra um aviso único',async t=>{
 const rows=[{id:'1',material:'M0001',description:'Peça',unit:'PCS',classification:'C',required:1,consumption:{'19000002315':0,'19000002316':0}}];
 const posts=[];let checks={'19000002315|M0001|PCS':true,'19000002316|M0001|PCS':true},revision=1,full=false;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/op-status')return Response.json({statuses:{},revision:0,canEdit:true});
  if(url.pathname==='/api/data'&&url.searchParams.get('id')?.startsWith('consumo:'))return Response.json({...bom,rows});
  if(url.pathname==='/api/checks'){
   if(init?.method==='POST'){
    const body=JSON.parse(init.body);posts.push(body);
    if(full)return Response.json({error:'O banco atingiu a cota diária de gravação do Cloudflare D1: a consulta continua, mas importar, marcar e salvar voltam na renovação da cota, às 00:00 UTC (21h em Brasília). Código: D1_DAILY_WRITE_LIMIT · referência teste.',code:'D1_DAILY_WRITE_LIMIT'},{status:503,headers:{'Retry-After':'3600'}});
    for(const key of body.keys){if(body.checked)checks[key]=true;else delete checks[key];}revision++;return Response.json({revision});
   }
   return Response.json({role:'admin',revision,checks});
  }
  if(url.pathname==='/api/automatic'&&url.searchParams.get('id').startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[['11242550-00','19000002315',-15,261,'BR02']]);
  return apiResponse(url);
 }});
 let asked='';window.confirm=message=>{asked=String(message);return true;};
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelector('.op-rail .op-card'));
 const targetOp=[...ui.container.querySelectorAll('.op-rail .op-select')].find(node=>node.querySelector('span')?.textContent.trim()==='OP 19000002315');
 assert.ok(targetOp,'OP 19000002315 disponível');
 await act(async()=>targetOp.click());
 await ui.settle(()=>/Remover OKs desta OP \(1\)/.test(ui.container.querySelector('.op-clear-checks')?.textContent||'')&&!ui.container.querySelector('.op-clear-checks').disabled);
 assert.equal(ui.container.querySelector('.quota-bar'),null,'sem aviso enquanto o banco grava');
 await ui.click('.manual-clear');
 await ui.settle(()=>posts.length===1&&/\(0\)/.test(ui.container.querySelector('.op-clear-checks')?.textContent||''));
 assert.deepEqual(posts,[{id:bom.id,keys:['19000002315|M0001|PCS'],checked:false}]);
 assert.equal(checks['19000002316|M0001|PCS'],true);
 assert.match(asked,/Remover todos os OKs manuais da OP 19000002315/);
 full=true;
 await ui.settle(()=>ui.container.querySelector('.manual-bulk')&&!ui.container.querySelector('.manual-bulk').disabled);
 await ui.click('.manual-bulk');
 await ui.settle(()=>ui.container.querySelector('.quota-bar'));
 assert.match(ui.container.querySelector('.quota-bar').textContent,/Gravação pausada até as 21h/);
 await ui.click('.quota-bar button');
 assert.equal(ui.container.querySelector('.quota-bar'),null,'o aviso pode ser fechado');
 ui.assertHealthy();
});

test('administrador corrige nome e revisão da BOM sem reimportar',async t=>{
 const boms=[bom,{...wrongBom}];
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo&bom='+encodeURIComponent(wrongBom.id),respond:bomsApi({boms})});
 await ui.settle(()=>ui.container.querySelector('.bom-edit')&&!ui.container.querySelector('.bom-edit').disabled);
 await ui.click('.bom-edit');await ui.settle(()=>document.querySelector('[role="dialog"] input'));
 const [name,revision]=document.querySelectorAll('[role="dialog"] input');
 await act(async()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(name,'BC22X');name.dispatchEvent(new Event('input',{bubbles:true}));set.call(revision,'BOM 1339');revision.dispatchEvent(new Event('input',{bubbles:true}));});
 const save=[...document.querySelectorAll('[role="dialog"] button')].find(button=>button.textContent==='Salvar');
 await act(async()=>{save.click();});
 await ui.settle(()=>/BC22X · BOM 1339/.test(ui.container.querySelector('.active-bom')?.textContent||''));
 assert.match(ui.container.querySelector('[data-slot="select-value"]').textContent,/BC22X — BOM 1339 · 1 OP(?!s)/);
 assert.equal(ui.requests.filter(url=>url.startsWith('/api/data?id=')).length,1,'Renomear não recarrega as linhas');
 ui.assertHealthy();
});

test('cadastro de BOM no formato SAP (aba BOM SAP, sem OPs) mostra o erro na janela e salva com OPs coladas',async t=>{
 const x=require('xlsx');const wb=x.utils.book_new();
 x.utils.book_append_sheet(wb,x.utils.aoa_to_sheet([['MATERIAL','DESCRIÇÃO','QTD'],['15875589-00','BATERIA',2]]),'COMPARAÇÃO');
 x.utils.book_append_sheet(wb,x.utils.aoa_to_sheet([['Item lista técnica','Material','Texto breve material','Qtd.necessária','UMB','CLASSIFICAÇÃO'],['0010','15875589-00','BATERIA DE ENERGIA 3',2,'PCS','A'],['0020','001-A','Material de teste',3,'PCS','C']]),'BOM SAP');
 x.utils.book_append_sheet(wb,x.utils.aoa_to_sheet([['Material','UMB','Utilização livre'],['001-A','PCS',9]]),'MB52');
 const bytes=x.write(wb,{type:'buffer',bookType:'xlsx'});
 const saved=[];const boms=[bom];
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/data'&&init?.method==='POST'){const body=JSON.parse(init.body);saved.push(body);const stored={...body,version:'g-new',updatedAt:'2026-09-30T17:00:00Z'};boms.push(stored);return Response.json(stored);}
  if(url.pathname==='/api/data'&&!url.searchParams.get('id'))return Response.json(boms.map(item=>({...item,rows:undefined})));
  if(url.pathname==='/api/data'&&url.searchParams.get('id')!==bom.id){const found=boms.find(item=>item.id===url.searchParams.get('id'));if(found)return Response.json(found);}
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.bom-add .text-button'));
 const input=ui.container.querySelector('input[type=file]');
 const file=new window.File([bytes],'BOM BC22S02_1363.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 if(!file.arrayBuffer)file.arrayBuffer=async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 await ui.click('.bom-add .text-button','Cadastrar nova BOM');
 Object.defineProperty(input,'files',{value:[file],configurable:true});
 await act(async()=>{input.dispatchEvent(new window.Event('change',{bubbles:true}));});
 await ui.settle(()=>document.querySelector('.import-dialog [data-slot="select-value"]'));
 assert.match(document.querySelector('.import-dialog [data-slot="select-value"]').textContent,/^BOM SAP · 2 materiais · sem OPs/,'Abre na aba da BOM, não na primeira');
 const dialogInputs=[...document.querySelectorAll('.import-dialog input')];assert.equal(dialogInputs[0].value,'BC22S02');assert.equal(dialogInputs[1].value,'BOM 1363');
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,450));});
 await ui.settle(()=>document.querySelector('.import-error'));
 assert.match(document.querySelector('.import-error').textContent,/não tem números de OP no cabeçalho/);
 const confirm=()=>[...document.querySelectorAll('.import-dialog button')].find(button=>button.textContent==='Confirmar importação');
 assert.equal(confirm().disabled,true);
 const textarea=document.querySelector('.import-ops textarea');
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,'19000005001\n19000005002');textarea.dispatchEvent(new window.Event('input',{bubbles:true}));});
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,450));});
 await ui.settle(()=>!confirm().disabled);
 assert.equal(document.querySelector('.import-error'),null);
 assert.match(document.querySelector('.import-preview').textContent,/2 linhas prontas.*2 OPs identificadas.*BC22S02 — BOM 1363/);
 await act(async()=>{confirm().click();});
 await ui.settle(()=>saved.length===1&&!document.querySelector('.import-dialog'));
 assert.deepEqual(saved[0].ops,['19000005001','19000005002']);assert.equal(saved[0].name,'BC22S02');assert.equal(saved[0].revision,'BOM 1363');
 assert.equal(saved[0].rows.length,2);assert.equal(saved[0].rows[0].consumption['19000005001'],null);
 assert.ok(!('mb51Evidence' in saved[0])&&!('scrap' in saved[0]),'Nada da BOM aberta vai junto');
 await ui.settle(()=>new URL(location.href).searchParams.get('bom')===saved[0].id);
 ui.assertHealthy();
});

test('Tudo OK deixa todas as OPs verdes e todos os itens OK com uma gravação; Reabrir desfaz',async t=>{
 let statuses={},revision=0;const posts=[],checkPosts=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'admin'});
  if(url.pathname==='/api/op-status'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);for(const op of body.ops||[body.op])statuses={...statuses,[op]:{status:body.status,updatedAt:'2026-09-30'}};revision++;}
   return Response.json({statuses,revision,canEdit:true});
  }
  if(url.pathname==='/api/checks'){if(init?.method==='POST'){checkPosts.push(JSON.parse(init.body));return Response.json({revision:2});}return Response.json({role:'admin',revision:1,checks:{}});}
  return apiResponse(url);
 }});
 window.confirm=()=>true;
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelector('.shortages .all-ok'));
 assert.match(ui.container.querySelector('.shortages .all-ok').textContent,/Tudo OK \(2 OPs\)/);
 const tab=[...ui.container.querySelectorAll('.shortage-view-tabs button')].find(button=>/Diferenças BOM × SAP/.test(button.textContent));
 await act(async()=>{tab.click();});
 await ui.settle(()=>ui.container.querySelectorAll('.shortage-scroll tbody tr').length===3);
 assert.match(ui.container.querySelector('.manual-bulk').textContent,/Marcar tudo como OK \(3\)/);
 await ui.click('.shortages .all-ok');
 await ui.settle(()=>posts.length===1&&/Reabrir todas as OPs \(2\)/.test(ui.container.querySelector('.shortages .all-ok').textContent));
 assert.deepEqual(posts[0],{id:bom.id,ops:['19000002315','19000002316'],status:'complete'},'Uma gravação para todas as OPs');
 const rows=[...ui.container.querySelectorAll('.shortage-scroll tbody tr')];
 assert.equal(rows.length,3);
 assert.ok(rows.every(row=>row.classList.contains('op-complete-row')),'Todas as linhas verdes');
 assert.ok(rows.every(row=>/OK · OP concluída/.test(row.querySelector('.manual-toggle').textContent)&&row.querySelector('.manual-toggle').getAttribute('aria-pressed')==='true'),'Todos os itens aparecem como OK');
 assert.ok([...ui.container.querySelectorAll('.op-rail .op-card')].every(card=>card.classList.contains('status-complete')),'Todas as OPs verdes');
 assert.equal(checkPosts.length,0,'Nenhuma gravação por material');
 assert.match(ui.container.querySelector('.manual-bulk').textContent,/\(0\)/,'Nada mais para marcar item a item');
 await ui.click('.shortages .all-ok');
 await ui.settle(()=>posts.length===2&&/Tudo OK/.test(ui.container.querySelector('.shortages .all-ok').textContent));
 assert.equal(posts[1].status,'not_started');
 assert.ok([...ui.container.querySelectorAll('.shortage-scroll tbody tr')].every(row=>!row.classList.contains('op-complete-row')));
 ui.assertHealthy();
});

test('perfil consulta não vê o botão Tudo OK',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=grafico'});
 await ui.settle(()=>ui.container.querySelector('.op-progress-toolbar'));
 assert.equal(ui.container.querySelector('.all-ok'),null);
 ui.assertHealthy();
});

// MB51-63/64 · a aba SCRAP FORM não lê a planilha (a aba BAIXA CC fica só no Sheets): Scrap Forms | Baixa em CC.
test('SCRAP FORM abre direto nos formulários e nunca lê a aba BAIXA CC',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas',respond:url=>url.pathname==='/api/scrap-forms'?Response.json({forms:[],canEdit:false,canDelete:false,role:'viewer'}):apiResponse(url)});
 await ui.settle(()=>ui.container.querySelector('.scrap-forms .empty'));
 assert.equal(ui.container.querySelector('h1').textContent,'Scrap Form');
 assert.equal(ui.container.querySelector('.main-nav [aria-selected="true"]').textContent,'Scrap Form');
 assert.equal(ui.container.querySelector('.scrap-tabs'),null,'Sem a visão da planilha');
 const tabs=[...ui.container.querySelectorAll('.scrap-doc-tabs [role="tab"]')];
 assert.deepEqual(tabs.map(tab=>tab.querySelector('b').textContent),['Scrap Forms','Baixa em CC · FO.FI.C.007']);
 assert.equal(tabs[0].getAttribute('aria-selected'),'true');
 assert.ok(ui.requests.includes('/api/scrap-forms?doc=cc'),'Lista das baixas lida do banco');
 await ui.click('.scrap-doc-tabs [role="tab"]','Baixa em CC · FO.FI.C.007');
 await ui.settle(()=>/Nenhum FO\.FI\.C\.007 ainda/.test(ui.container.querySelector('.scrap-forms .empty')?.textContent||''));
 assert.equal(ui.requests.some(url=>url.startsWith('/api/automatic')),false,'Nenhuma leitura do Google Sheets');
 ui.assertHealthy();
});

// MB51-62 · SCRAP FORM: preencher, gerar o PDF com campos de assinatura, anexar o assinado e conferir.
const scrapFixture=name=>new Uint8Array(fs.readFileSync(path.join(__dirname,'fixtures','scrap',name)));
const sha256=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
const scrapItem={date:'2026-09-24',material:'11272431-00',quantity:1,name:'UNID DE CONTROLE ELETR EBS 5S',defect:'Componente queimado durante o debug.',cause:'F',vin:'1076',op:'19000002673',unitPrice:1054.87,classification:'B'};
const scrapApprovers={production:'Pessoa Produção',quality:'Pessoa Qualidade',logistics:'Pessoa Logística',pcp:'Luis Gomes',finance:'Pessoa Financeiro'};
function scrapServer({role='admin',forms=[],cc=[],canUploadSigned=true}={}){
 const state={forms:structuredClone(forms),cc:structuredClone(cc),posts:[]};
 const strip=({files,...form})=>({...form,files:files.map(({bytes,...meta})=>meta)});
 const signedStatus=(form,isCc)=>{
  const required=isCc?['requester','manager','scm','finance']:['production','quality','logistics'];
  if(!isCc&&form.data.formDate>='2026-10-01')required.push('pcp');
  if(!isCc&&form.data.items.some(item=>item.classification!=='C'))required.push('finance');
  return required.every(slot=>form.signatures.some(signature=>signature.slot===slot&&!signature.pending&&['valid','imported'].includes(signature.check)))?'signed':'signing';
 };
 const respond=async(url,init)=>{
  if(url.pathname==='/api/scrap-forms'){
   if(url.searchParams.has('lookup'))return Response.json({materials:{'11272431-00':{description:'UNID DE CONTROLE ELETR EBS 5S',unit:'PCS',boms:[{bom:'BC22X — 1268',classification:'B',description:'UNID DE CONTROLE ELETR EBS 5S'}]}}});
   if(url.searchParams.has('file')){
    const form=[...state.forms,...state.cc].find(entry=>entry.id===url.searchParams.get('file'));
    const file=form?.files.find(entry=>entry.version===Number(url.searchParams.get('version')));
    return file?new Response(file.bytes,{headers:{'Content-Type':'application/pdf'}}):Response.json({error:'Arquivo não encontrado.'},{status:404});
   }
   if(!init?.method)return Response.json({forms:(url.searchParams.get('doc')==='cc'?state.cc:state.forms).map(strip),canEdit:role!=='viewer',canUploadSigned,canDelete:role==='admin',role});
   const body=JSON.parse(init.body);state.posts.push(body);
   const isCc=body.doc==='cc',list=isCc?state.cc:state.forms;
   const now=new Date('2026-09-24T12:00:00Z').toISOString();
   if(body.action==='create'||body.action==='import'){
    const seq=String(list.length+1).padStart(4,'0'),id=(isCc?'7a2c1b4d':'5d1f6a3e')+'-0000-4000-8000-00000000'+seq;
    const form={id,number:(isCc?'CC-2026-':'SCRAP-2026-')+seq,status:'draft',data:body.data,signatures:[],fileVersion:0,files:[],revision:1,createdAt:now,updatedAt:now,createdBy:role,signedAt:null,sentAt:null};
    if(body.action==='import'){
     const bytes=new Uint8Array(Buffer.from(body.pdf,'base64'));
     form.data={...body.data,source:body.name};form.signatures=body.signatures;form.fileVersion=1;
     form.files=[{version:1,kind:'signed',name:body.name,size:bytes.length,sha256:sha256(bytes),createdAt:now,createdBy:role,bytes}];
     form.status=signedStatus(form,isCc);
    }
    list.unshift(form);return Response.json({form:strip(form)});
   }
   const form=list.find(entry=>entry.id===body.id);
   if(!form)return Response.json({error:'Formulário não encontrado.'},{status:404});
   if(body.revision!==undefined&&body.revision!==form.revision)return Response.json({error:'Outra pessoa alterou este formulário.'},{status:409});
   if(body.action==='update'){form.data=body.data;form.revision++;}
   if(body.action==='upload'){
    const bytes=new Uint8Array(Buffer.from(body.pdf,'base64'));
    const version=form.files.length+1;
    form.files.push({version,kind:body.kind,name:body.name,size:bytes.length,sha256:sha256(bytes),createdAt:now,createdBy:role,bytes});
    form.fileVersion=version;form.revision++;
    if(body.kind==='generated'){form.status='signing';form.signatures=[];}
    else{
     // Como o Worker: devolução sem senha com ID digital desconhecido fica a confirmar.
     form.signatures=role==='viewer'?body.signatures.map(entry=>entry.check==='valid'?{...entry,pending:true}:entry):body.signatures;
     form.status=signedStatus(form,isCc);form.signedAt=form.status==='signed'?now:null;
    }
   }
   if(body.action==='confirm'){
    const target=form.signatures.find(entry=>entry.field===body.field&&entry.pending);
    if(!target)return Response.json({error:'Esta assinatura já foi confirmada ou não existe mais. Atualize a lista.'},{status:409});
    form.signatures=form.signatures.map(entry=>entry===target?(({pending,...rest})=>rest)(entry):entry);form.revision++;
    form.status=signedStatus(form,isCc);
   }
   if(body.action==='posting'){const {action,id,revision,doc,...rest}=body;form.data={...form.data,...rest};form.revision++;}
   if(body.action==='sent')form.sentAt=now;
   return Response.json({form:strip(form)});
  }
  if(url.pathname==='/api/session')return Response.json({role});
  if(url.pathname==='/api/data'&&!url.searchParams.get('id'))return Response.json([{...bom,rows:undefined,ops:['19000002673','19000002674']}]);
  return apiResponse(url);
 };
 return {state,respond};
}

test('SCRAP FORM: Baixar Excel exporta a lista filtrada e os itens como dados do Excel',async t=>{
 const signatures=['production','quality','logistics','pcp'].map(slot=>({
  slot,field:slot,signer:scrapApprovers[slot],check:'valid',signedAt:null,coversWholeFile:false,detail:'',
 }));
 const fixture=(suffix,date,status,items)=>({
  id:'5d1f6a3e-0000-4000-8000-00000000'+suffix,number:'SCRAP-2026-'+suffix,status,
  data:{formDate:date,items,approvers:scrapApprovers,costCenter:'00123',sapDocument:'00004567',pr:'0001',prDate:date,po:'0002',notes:''},
  signatures:status==='signing'?signatures:[],fileVersion:0,files:[],revision:1,
  createdAt:date,updatedAt:date,createdBy:'admin',signedAt:null,sentAt:null,
 });
 const forms=[
  fixture('0003','2026-10-12','draft',[scrapItem]),
  fixture('0002','2026-10-10','signing',[
   {...scrapItem,material:'00123456-00',quantity:2},
   {...scrapItem,material:'00123457-00',unitPrice:null},
  ]),
  fixture('0001','2026-09-24','signing',[scrapItem]),
 ];
 let downloaded=null;
 excelDownloadHandler=(book,name)=>{
  downloaded={name,book:xlsx.read(xlsx.write(book,{type:'buffer',bookType:'xlsx'}),{type:'buffer',cellNF:true})};
 };
 t.after(()=>{excelDownloadHandler=null;});
 const server=scrapServer({role:'viewer',forms});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas',respond:server.respond});
 const rows=()=>[...ui.container.querySelectorAll('.scrap-list .scrap-row')];
 const button=()=>[...ui.container.querySelectorAll('.scrap-forms .stock-projects-actions button')].find(el=>el.textContent==='Baixar Excel');
 await ui.settle(()=>rows().length===3&&button()&&!button().disabled);
 await ui.click('.scrap-forms .stock-projects-actions button','Baixar Excel');
 await ui.settle(()=>downloaded&&button()&&!button().disabled);
 assert.equal(xlsx.utils.sheet_to_json(downloaded.book.Sheets.Formulários).length,3);
 downloaded=null;

 await typeInto(ui.container.querySelector('select[aria-label="Mês do formulário"]'),'2026-10');
 await typeInto(ui.container.querySelector('select[aria-label="Situação do formulário"]'),'finance');
 await ui.settle(()=>rows().length===1&&rows()[0].textContent.includes('SCRAP-2026-0002'));
 await ui.click('.scrap-forms .stock-projects-actions button','Baixar Excel');
 await ui.settle(()=>downloaded&&button()&&!button().disabled);
 assert.equal(downloaded.name,'Scrap_Forms_2026-10.xlsx');
 assert.deepEqual(downloaded.book.SheetNames,['Formulários','Itens']);
 const summary=downloaded.book.Sheets.Formulários;
 const items=downloaded.book.Sheets.Itens;
 const records=xlsx.utils.sheet_to_json(summary,{defval:null});
 assert.equal(records.length,1);
 assert.equal(records[0]['Nº Scrap Form'],'SCRAP-2026-0002');
 assert.equal(records[0]['Situação'],'Falta Financeiro');
 assert.match(records[0]['Assinaturas pendentes'],/Financeiro/);
 assert.equal(records[0]['Centro de custo'],'00123');
 assert.equal(records[0]['Valor registrado (R$)'],2109.74);
 assert.equal(records[0]['Itens sem valor'],1);
 assert.equal(summary.B2.t,'n');
 assert.equal(summary.B2.w,'10/10/2026');
 const materials=xlsx.utils.sheet_to_json(items,{defval:null});
 assert.deepEqual(materials.map(row=>[row['Nº Scrap Form'],row['P/N'],row['Quantidade'],row['Total do item (R$)']]),[
  ['SCRAP-2026-0002','00123456-00',2,2109.74],['SCRAP-2026-0002','00123457-00',1,null],
 ]);
 assert.equal(materials[0].OP,'19000002673');
 assert.equal(materials[0].VIN,'1076');
 assert.ok(summary['!autofilter']&&items['!autofilter']);
 await typeInto(ui.container.querySelector('input[aria-label="Buscar formulários"]'),'sem correspondência');
 await ui.settle(()=>!rows().length&&button().disabled);
 assert.equal(server.state.posts.length,0);
 assert.equal(ui.requests.some(request=>request.includes('?file=')),false);
 ui.assertHealthy();
});

const wait=ms=>act(async()=>{await new Promise(resolve=>setTimeout(resolve,ms));});
async function typeInto(element,value){
 const proto=element.tagName==='SELECT'?window.HTMLSelectElement.prototype:element.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;
 await act(async()=>{Object.getOwnPropertyDescriptor(proto,'value').set.call(element,value);element.dispatchEvent(new window.Event(element.tagName==='SELECT'?'change':'input',{bubbles:true}));});
}
async function pressIn(ui,selector,label){
 const button=[...document.querySelectorAll(selector)].find(node=>label?node.textContent.trim()===label:true);
 assert.ok(button,`Botão ausente: ${selector} ${label||''}`);
 await act(async()=>{button.dispatchEvent(new window.MouseEvent('click',{bubbles:true,button:0}));});
 await ui.settle();
}
/** Fecha o diálogo antes do fim do teste: o Radix agenda eventos de foco ao desmontar. */
async function closeDialog(ui){
 await pressIn(ui,'.scrap-dialog .scrap-footer button','Fechar');
 await ui.settle(()=>!document.querySelector('.scrap-dialog'));
 await wait(20);
}
async function attach(input,bytes,name){
 const {File}=require('node:buffer');
 Object.defineProperty(input,'files',{configurable:true,value:[new File([bytes],name,{type:'application/pdf'})]});
 await act(async()=>{input.dispatchEvent(new window.Event('change',{bubbles:true}));});
}

for(const kind of ['scrap','cc'])test(`DEVOLUÇÃO PDF ${kind}: Consulta encontra o botão, escolhe e salva o assinado sem baixar antes nem editar dados`,async t=>{
 const {simplePdf,signPdf}=require('./helpers/synthetic-signed-pdf.cjs');
 const number=kind==='cc'?'CC-2026-0099':'SCRAP-2026-0099',field=kind==='cc'?'Assinatura_Solicitante':'Assinatura_Producao';
 const generated=await simplePdf(number,field),signed=await signPdf(generated,field);
 const form={id:'5d1f6a3e-0000-4000-8000-000000000099',number,status:'signing',data:kind==='cc'?ccData:{formDate:'2026-10-16',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',notes:''},signatures:[],fileVersion:1,
  files:[{version:1,kind:'generated',name:'synthetic.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-10-16T12:00:00Z',createdBy:'admin',bytes:generated}],revision:2,createdAt:'2026-10-16T12:00:00Z',updatedAt:'2026-10-16T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({role:'viewer',...(kind==='cc'?{cc:[form]}:{forms:[form]})});
 const ui=await mount(t,{url:`https://portal.test/?modulo=baixas&${kind}=${form.id}`,respond:server.respond});
 await ui.settle(()=>document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'));
 assert.equal(ui.requests.some(request=>request.includes('?file=')),false,'Não exige download anterior');
 const input=document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]');
 let opened=false;input.click=()=>{opened=true;};
 await pressIn(ui,'.scrap-dialog .scrap-actions button','Anexar PDF assinado');assert.equal(opened,true,'Botão abre a seleção de arquivo');
 assert.equal([...document.querySelectorAll('.scrap-dialog button')].some(button=>/Reabrir|Apagar|Salvar rascunho|Salvar dados|Gerar PDF|Salvar Doc SAP|Salvar PR e PO/.test(button.textContent)),false,'Consulta não ganha edição');
 await attach(input,signed,'synthetic-signed.pdf');
 await ui.settle(()=>/1 assinatura/.test(document.querySelector('.scrap-review')?.textContent||''));
 await pressIn(ui,'.scrap-review button','Salvar esta versão');
 await ui.settle(()=>/Versão 2 guardada/.test(document.querySelector('.scrap-message')?.textContent||''));
 assert.equal(server.state.posts.length,1);assert.equal(server.state.posts[0].action,'upload');assert.equal(server.state.posts[0].kind,'signed');
 assert.equal(server.state.posts[0].signatures[0].check,'valid');
 assert.deepEqual((kind==='cc'?server.state.cc:server.state.forms)[0].data,form.data);
 // ID digital novo para o portal: guardado, mas só conta depois da confirmação do Analista/ADM.
 assert.equal(document.querySelectorAll('.scrap-slot.pending').length,1);assert.equal(document.querySelectorAll('.scrap-slot.signed').length,0);
 assert.match(document.querySelector('.scrap-message').textContent,/usa um ID digital novo para o portal/);
 assert.equal([...document.querySelectorAll('.scrap-slot button')].some(button=>/Confirmar ID digital/.test(button.textContent)),false,'Consulta não confirma');
 await closeDialog(ui);ui.assertHealthy();
});

test('DEVOLUÇÃO PDF: o navegador permite enviar um PDF legível que precisa de conferência',async t=>{
 const {simplePdf}=require('./helpers/synthetic-signed-pdf.cjs');
 const number='SCRAP-2026-0098',field='Assinatura_Producao',now='2026-10-16T12:00:00Z';
 const generated=await simplePdf(number,field),received=await simplePdf('SCRAP-2026-0099',field);
 const form={id:'5d1f6a3e-0000-4000-8000-000000000098',number,status:'signing',
  data:{formDate:'2026-10-16',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',notes:''},
  signatures:[],fileVersion:1,files:[{version:1,kind:'generated',name:'synthetic.pdf',size:generated.length,sha256:sha256(generated),createdAt:now,createdBy:'admin',bytes:generated}],
  revision:2,createdAt:now,updatedAt:now,createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({role:'viewer',forms:[form]});
 let submission;
 const respond=(url,init)=>{
  if(url.pathname==='/api/scrap-forms'&&init?.method==='POST'){
   submission=JSON.parse(init.body);
   const files=form.files.map(({bytes,...metadata})=>metadata);
   return Response.json({form:{...form,files},pdfReview:{name:'para-conferencia.pdf',sha256:sha256(received),size:received.length,reason:'PDF de outro formulário.',createdAt:now}});
  }
  return server.respond(url,init);
 };
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&scrap='+form.id,respond});
 await ui.settle(()=>document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'));
 await attach(document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'),received,'para-conferencia.pdf');
 await ui.settle(()=>document.querySelector('.scrap-review-warn'));
 assert.equal(document.querySelector('.scrap-message.error'),null);
 await pressIn(ui,'.scrap-review button','Enviar para conferência');
 await ui.settle(()=>/PDF recebido para conferência/.test(document.querySelector('.scrap-message')?.textContent||''));
 assert.equal(submission.keepForReview,true);
 assert.deepEqual(Buffer.from(submission.pdf,'base64'),Buffer.from(received));
 assert.match(document.querySelector('.scrap-pdf-version').textContent,/Versão atual: v1/);
 assert.equal(document.querySelectorAll('.scrap-slot.signed').length,0);
 await closeDialog(ui);ui.assertHealthy();
});

test('SCRAP FORM: verifica e baixa a versão mais recente sem regravar o PDF assinado',async t=>{
 await build({entryPoints:[rootDir+'/lib/scrap-pdf.ts'],bundle:true,platform:'node',format:'cjs',outfile:temp+'/current-scrap-pdf.cjs',logLevel:'error'});
 const pdf=require(temp+'/current-scrap-pdf.cjs'),{signPdf}=require('./helpers/synthetic-signed-pdf.cjs');
 const number='SCRAP-2026-0096',data={formDate:'2026-11-09',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',notes:''};
 const generated=await pdf.buildScrapPdf({ signatureFields: true,number,data}),signed=await signPdf(generated,'Assinatura_Producao','Pessoa Produção');
 const form={id:'5d1f6a3e-0000-4000-8000-000000000096',number,status:'signing',data,signatures:[],fileVersion:1,
  files:[{version:1,kind:'generated',name:'original.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-10-22T12:00:00Z',createdBy:'admin',bytes:generated}],revision:2,createdAt:'2026-10-22T12:00:00Z',updatedAt:'2026-10-22T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({role:'viewer',forms:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&scrap='+form.id,respond:server.respond});
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-slots'));
 assert.equal(ui.requests.some(request=>request.includes('?file=')),false,'Abertura não exige download');
 const current=server.state.forms[0];
 current.signatures=(await pdf.readScrapPdf(signed)).signatures;
 current.files.push({version:2,kind:'signed',name:'signed.pdf',size:signed.length,sha256:sha256(signed),createdAt:'2026-10-22T13:00:00Z',createdBy:'admin',bytes:signed});current.fileVersion=2;current.revision++;
 await pressIn(ui,'.scrap-dialog button','Verificar PDF para assinatura');
 await ui.settle(()=>document.querySelector('.scrap-signing-report'));
 assert.match(document.querySelector('.scrap-signing-report').textContent,/Disponível/);
 assert.match(document.querySelector('.scrap-signing-report').textContent,/Já assinado/);
 assert.match(document.querySelector('.scrap-pdf-version').textContent,/v2.*signed.pdf/);
 assert.ok(ui.requests.includes('/api/scrap-forms?file='+form.id+'&version=2'));
 assert.equal(ui.requests.some(request=>request.includes('?file=')&&request.includes('version=1')),false,'Nunca usa o PDF obsoleto');
 const saved=[];t.mock.method(URL,'createObjectURL',blob=>{saved.push(blob);return 'blob:pdf-signing-test';});
 t.mock.method(URL,'revokeObjectURL',()=>{});t.mock.method(window.HTMLAnchorElement.prototype,'click',()=>{});
 await pressIn(ui,'.scrap-dialog button','Baixar PDF para assinar');
 await ui.settle(()=>saved.length===1);
 assert.deepEqual(new Uint8Array(await saved[0].arrayBuffer()),signed,'O download mantém exatamente os bytes assinados');
 current.status='draft';current.fileVersion=0;current.revision++;
 await pressIn(ui,'.scrap-dialog button','Baixar PDF para assinar');
 await ui.settle(()=>/rascunho/.test(document.querySelector('.scrap-message')?.textContent||''));
 assert.equal(saved.length,1,'Um formulário reaberto não baixa o PDF obsoleto');
 assert.equal(server.state.posts.length,0,'A verificação e o download são somente leitura');
 assert.ok(document.querySelector('.scrap-adobe-help'));
 await closeDialog(ui);ui.assertHealthy();
});

test('DEVOLUÇÃO PDF legado: Consulta preserva três aprovações importadas ao anexar a assinatura nova',async t=>{
 const {signPdf}=require('./helpers/synthetic-signed-pdf.cjs'),{PDFDocument}=require('pdf-lib');
 const approvers=[['production','Assinatura_Producao','Test Production'],['quality','Assinatura_Qualidade','Test Quality'],['logistics','Assinatura_Logistica','Test Logistics']];
 let source=scrapFixture('gerado.pdf');
 for(const [,field,signer] of approvers)source=await signPdf(source,field,signer);
 const doc=await PDFDocument.load(source,{updateMetadata:false});
 source=new Uint8Array(await doc.save({useObjectStreams:false,updateFieldAppearances:false}));
 const returned=await signPdf(source,'Assinatura_Financeiro','Test Finance');
 const signatures=approvers.map(([slot,field,signer])=>({slot,field,signer,signedAt:null,check:'imported',coversWholeFile:false,detail:'Assinatura do PDF original (importado).'}));
 const form={id:'5d1f6a3e-0000-4000-8000-000000000095',number:'SCRAP-2026-0001',status:'signing',data:{formDate:'2026-10-22',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',notes:'Keep my approvals',source:'original-importado.pdf'},signatures,fileVersion:1,
  files:[{version:1,kind:'signed',name:'original-importado.pdf',size:source.length,sha256:sha256(source),createdAt:'2026-10-22T12:00:00Z',createdBy:'admin',bytes:source}],revision:2,createdAt:'2026-10-22T12:00:00Z',updatedAt:'2026-10-22T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({role:'viewer',forms:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&scrap='+form.id,respond:server.respond});
 await ui.settle(()=>document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'));
 await attach(document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'),returned,'financeiro-assinado.pdf');
 await ui.settle(()=>document.querySelector('.scrap-review'));
 assert.match(document.querySelector('.scrap-review').textContent,/Aprovações da importação preservadas/);
 await pressIn(ui,'.scrap-review button','Salvar esta versão');
 await ui.settle(()=>document.querySelectorAll('.scrap-slot.pending').length===1);
 assert.equal(document.querySelectorAll('.scrap-slot.signed').length,3);
 assert.equal(server.state.forms[0].signatures.filter(s=>s.check==='imported').length,3);
 assert.equal(server.state.forms[0].files.length,2);assert.deepEqual(server.state.forms[0].files[0].bytes,source);
 assert.deepEqual(server.state.forms[0].data,form.data);
 assert.equal(server.state.posts.length,1);assert.equal(server.state.posts[0].action,'upload');
 assert.equal(server.state.posts[0].signatures.filter(s=>s.check==='valid').length,1);
 await closeDialog(ui);ui.assertHealthy();
});

test('DEVOLUÇÃO PDF continuidade: download e retorno mantêm o original e as três aprovações',async t=>{
 await build({entryPoints:[rootDir+'/lib/scrap-pdf.ts'],bundle:true,platform:'node',format:'cjs',outfile:temp+'/continuation-pdf.cjs',logLevel:'error'});
 const pdf=require(temp+'/continuation-pdf.cjs'),{signPdf}=require('./helpers/synthetic-signed-pdf.cjs'),{PDFDocument}=require('pdf-lib');
 const approvers=[['production','Assinatura_Producao','Test Production'],['quality','Assinatura_Qualidade','Test Quality'],['logistics','Assinatura_Logistica','Test Logistics']];
 const data={formDate:'2026-10-22',items:[scrapItem],approvers:{production:'Test Production',quality:'Test Quality',logistics:'Test Logistics',finance:'Test Finance'},costCenter:'',sapDocument:'',notes:'Keep my approvals',source:'original-importado.pdf'};
 let source=await pdf.buildScrapPdf({ signatureFields: true,number:'SCRAP-2026-0001',data});
 for(const [,field,signer] of approvers)source=await signPdf(source,field,signer);
 const doc=await PDFDocument.load(source,{updateMetadata:false});source=new Uint8Array(await doc.save({useObjectStreams:false,updateFieldAppearances:false}));
 const signatures=(await pdf.readScrapPdf(source)).signatures.map(s=>({...s,check:'imported'}));
 const form={id:'5d1f6a3e-0000-4000-8000-000000000097',number:'SCRAP-2026-0001',status:'signing',data,signatures,fileVersion:1,
  files:[{version:1,kind:'signed',name:'original-importado.pdf',size:source.length,sha256:sha256(source),createdAt:'2026-10-22T12:00:00Z',createdBy:'admin',bytes:source}],revision:2,createdAt:'2026-10-22T12:00:00Z',updatedAt:'2026-10-22T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({role:'viewer',forms:[form]}),ui=await mount(t,{url:'https://portal.test/?modulo=baixas&scrap='+form.id,respond:server.respond});
 await ui.settle(()=>document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'));
 const saved=[];t.mock.method(URL,'createObjectURL',blob=>{saved.push(blob);return 'blob:continuation';});t.mock.method(URL,'revokeObjectURL',()=>{});
 await pressIn(ui,'.scrap-dialog button','Baixar PDF para assinar');await ui.settle(()=>saved.length===1);
 const prepared=new Uint8Array(await saved[0].arrayBuffer());assert.equal(await pdf.isSigningContinuation(prepared),true);
 assert.match(document.querySelector('.scrap-dialog').textContent,/PDF preparado para o Adobe/);
 assert.equal(server.state.posts.length,0,'Baixar não altera registros');
 const returned=await require('./helpers/synthetic-signed-pdf.cjs').signManualPdf(prepared,'finance','Test Finance');
 await attach(document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'),returned,'financeiro-assinado.pdf');
 await ui.settle(()=>document.querySelector('.scrap-review'));assert.match(document.querySelector('.scrap-review').textContent,/original está intacto nos anexos/);
 await pressIn(ui,'.scrap-review button','Salvar esta versão');await ui.settle(()=>document.querySelectorAll('.scrap-slot.pending').length===1);
 assert.equal(document.querySelectorAll('.scrap-slot.signed').length,3);
 assert.deepEqual(server.state.forms[0].data,form.data);assert.deepEqual(server.state.forms[0].files[0].bytes,source);
 assert.equal(server.state.forms[0].files.length,2);assert.equal(server.state.posts.length,1);assert.equal(server.state.posts[0].action,'upload');
 assert.equal(server.state.forms[0].signatures.filter(s=>s.check==='imported').length,3);
 await closeDialog(ui);ui.assertHealthy();
});

test('SCRAP FORM: ADM confirma o ID digital novo e a assinatura passa a contar',async t=>{
 const {simplePdf}=require('./helpers/synthetic-signed-pdf.cjs');
 const generated=await simplePdf('SCRAP-2026-0098','Assinatura_Producao');
 const signature=(slot,field,signer,extra={})=>({field,slot,signer,signedAt:'2026-10-20T12:00:00.000Z',check:'valid',coversWholeFile:false,detail:'Assinatura válida.',...extra});
 const form={id:'5d1f6a3e-0000-4000-8000-000000000098',number:'SCRAP-2026-0098',status:'signing',data:{formDate:'2026-10-16',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',notes:''},
  signatures:[signature('production','Assinatura_Producao','Pessoa Produção'),signature('quality','Assinatura_Qualidade','Pessoa Qualidade',{pending:true,certificate:'a'.repeat(64)})],fileVersion:2,
  files:[{version:1,kind:'generated',name:'g.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-10-16T12:00:00Z',createdBy:'admin',bytes:generated},{version:2,kind:'signed',name:'s.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-10-20T12:00:00Z',createdBy:'viewer',bytes:generated}],
  revision:3,createdAt:'2026-10-16T12:00:00Z',updatedAt:'2026-10-20T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({forms:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&scrap='+form.id,respond:server.respond});
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-slot.pending'));
 assert.match(document.querySelector('.scrap-dialog .scrap-slot.pending').textContent,/Pessoa Qualidade.*ID digital a confirmar/);
 assert.equal(document.querySelectorAll('.scrap-pill.pending').length>=1,true,'Selo do quadro mostra a confirmação pendente');
 let asked='';window.confirm=message=>{asked=String(message);return true;};
 await pressIn(ui,'.scrap-slot button','Confirmar ID digital');
 await ui.settle(()=>!document.querySelector('.scrap-dialog .scrap-slot.pending'));
 assert.match(asked,/Confirmar o ID digital de Pessoa Qualidade/);
 const post=server.state.posts.find(entry=>entry.action==='confirm');
 assert.deepEqual({field:post.field,id:post.id,revision:post.revision},{field:'Assinatura_Qualidade',id:form.id,revision:3});
 assert.equal(document.querySelectorAll('.scrap-dialog .scrap-slot.signed').length,2);
 assert.match(document.querySelector('.scrap-message').textContent,/ID digital de Pessoa Qualidade confirmado/);
 await closeDialog(ui);ui.assertHealthy();
});

test('SCRAP FORM: preenche pela BOM, aponta o que falta e gera o PDF sem campos automáticos e mantém os quadros de aprovação',async t=>{
 const server=scrapServer();
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas',respond:server.respond});
 await ui.settle(()=>ui.container.querySelector('.scrap-forms .empty'));
 assert.equal(ui.container.querySelector('h1').textContent,'Scrap Form');
 assert.match(ui.container.querySelector('.scrap-forms .empty').textContent,/Nenhum Scrap Form ainda/);
 await ui.click('.scrap-forms button','Novo Scrap Form');
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-item'));
 const approval=document.querySelector('.scrap-dialog [aria-label="Responsáveis"]');
 const date=approval.querySelector('input[type="date"]');
 const pcp=()=>[...approval.querySelectorAll('label')].find(label=>/4ª Gerente de PCP/.test(label.textContent));
 await typeInto(date,'2026-09-30');
 assert.equal(pcp(),undefined);
 assert.match(approval.textContent,/4ª Financeiro/);
 await typeInto(date,'2026-10-01');
 assert.equal(pcp().querySelector('input').value,'Luis Gomes');
 await typeInto(date,'2026-11-09');
 assert.equal(pcp().querySelector('input').value,'Luis Gomes');
 const field=name=>document.querySelector(`.scrap-dialog .scrap-item .${name} input, .scrap-dialog .scrap-item .${name} select`);
 await typeInto(field('f-pn'),'11272431-00');
 await wait(650);
 await ui.settle(()=>field('f-name').value==='UNID DE CONTROLE ELETR EBS 5S');
 assert.equal(field('f-class').value,'B','Classe vem da BOM');
 assert.match(document.querySelector('.scrap-hints').textContent,/BC22X — 1268: B/);
 // Sem defeito/causa/VIN/OP/preço: salva o rascunho e mostra o que falta.
 await pressIn(ui,'.scrap-dialog button','Gerar PDF para assinatura');
 await ui.settle(()=>document.querySelector('.scrap-problems'));
 assert.match(document.querySelector('.scrap-problems').textContent,/Item 1: informe descrição do defeito, causa \(A–H\), N° VIN, ordem de produção, preço unitário/);
 assert.ok(document.querySelector('.scrap-dialog .f-cause.missing'),'Campo pendente destacado');
 assert.equal(server.state.posts[0].action,'create');assert.equal(server.state.posts[0].data.items[0].classification,'B');
 assert.equal(server.state.forms[0].status,'draft');
 await typeInto(field('f-defect'),'Componente queimado durante o debug.');
 await typeInto(field('f-cause'),'F');
 await typeInto(field('f-vin'),'1076');
 await typeInto(field('f-op'),'19000002673');
 await typeInto(field('f-price'),'1.054,87');
 assert.match(document.querySelector('.scrap-item header').textContent,/R\$\s1\.054,87/);
 await pressIn(ui,'.scrap-dialog button','Gerar PDF para assinatura');
 await ui.settle(()=>/Aguardando assinatura/.test(document.querySelector('.scrap-dialog [data-slot="dialog-title"], .scrap-dialog h2')?.textContent||''));
 const update=server.state.posts.find(post=>post.action==='update');
 assert.equal(update.data.items[0].unitPrice,1054.87);assert.equal(update.data.items[0].cause,'F');
 const upload=server.state.posts.find(post=>post.action==='upload');
 assert.equal(upload.kind,'generated');
 const pdf=Buffer.from(upload.pdf,'base64').toString('latin1');
 assert.ok(pdf.startsWith('%PDF-'));
 assert.ok(pdf.includes('(SCRAP-2026-0001)'));
 assert.equal(pdf.includes('/AcroForm'),false);assert.equal(pdf.includes('/Subtype /Widget'),false);assert.equal(pdf.includes('/FT /Sig'),false);
 assert.match(upload.name,/^Scrap Form SCRAP-2026-0001 \d{2}\.\d{2}\.\d{4} - para assinatura\.pdf$/);
 assert.match(document.querySelector('.scrap-message').textContent,/PDF SCRAP-2026-0001 gerado/);
 assert.equal(document.querySelectorAll('.scrap-slot.missing').length,5);
 assert.match(document.querySelectorAll('.scrap-slot')[3].textContent,/4ª.*Gerente de PCP.*Luis Gomes/i);
 assert.match(document.querySelectorAll('.scrap-slot')[4].textContent,/5ª.*Financeiro.*Rosymara Santos/i);
 assert.match(document.querySelector('.scrap-send').textContent,/Enviar para assinatura/);
 assert.ok(document.querySelector('.scrap-items-table'),'Emitido: itens só para leitura');
 await closeDialog(ui);
 ui.assertHealthy();
});

test('SCRAP FORM: anexar o PDF devolvido confere as assinaturas, guarda a versão e libera o envio do PDF final',async t=>{
 const generated=scrapFixture('gerado.pdf');
 const form={id:'5d1f6a3e-0000-4000-8000-000000000001',number:'SCRAP-2026-0001',status:'signing',data:{formDate:'2026-09-24',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',notes:''},signatures:[],fileVersion:1,
  files:[{version:1,kind:'generated',name:'Scrap Form SCRAP-2026-0001.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-09-24T12:00:00Z',createdBy:'admin',bytes:generated}],revision:2,createdAt:'2026-09-24T12:00:00Z',updatedAt:'2026-09-24T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({forms:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&scrap='+form.id,respond:server.respond});
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-slots'));
 assert.match(ui.container.querySelector('.scrap-row').textContent,/SCRAP-2026-0001.*Falta Produção, Qualidade, Logística, Financeiro/);
 // Qualquer PDF entra: até o próprio PDF emitido, sem assinatura, pode ser salvo (sem erros na tela).
 const input=document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]');
 await attach(input,generated,'mesmo.pdf');
 await ui.settle(()=>document.querySelector('.scrap-review'));
 assert.match(document.querySelector('.scrap-review').textContent,/0 assinatura\(s\).*ainda falta/);
 assert.equal(document.querySelector('.scrap-review .scrap-review-block, .scrap-review .scrap-review-warn'),null,'Nenhum erro nem aviso');
 assert.equal([...document.querySelectorAll('.scrap-review button')].find(button=>/Salvar esta versão/.test(button.textContent)).disabled,false);
 await attach(input,scrapFixture('assinado-completo.pdf'),'assinado.pdf');
 await ui.settle(()=>/4 assinatura/.test(document.querySelector('.scrap-review')?.textContent||''));
 const review=document.querySelector('.scrap-review').textContent;
 assert.match(review,/Itens, valores e nomes são os mesmos do PDF emitido pelo portal/);
 assert.match(review,/todos os quadros obrigatórios ficam assinados/);
 assert.match(review,/Pessoa Logística · Logística/);
 await pressIn(ui,'.scrap-review button','Salvar esta versão');
 await ui.settle(()=>document.querySelector('.scrap-send.signed'));
 const upload=server.state.posts.find(post=>post.action==='upload');
 assert.equal(upload.kind,'signed');assert.equal(upload.signatures.length,4);assert.ok(upload.signatures.every(entry=>entry.check==='valid'));
 assert.equal(document.querySelectorAll('.scrap-slot.signed').length,4);
 assert.match(document.querySelector('.scrap-message').textContent,/Todos os quadros assinados/);
 assert.match(document.querySelector('.scrap-send-preview').textContent,/Scrap Form nº SCRAP-2026-0001 assinado \(24\/09\/2026\)/);
 assert.match(document.querySelector('.scrap-email-preview').getAttribute('srcdoc'),/Encaminho, em anexo, o <b>Formulário de Scrap A-B nº SCRAP-2026-0001<\/b>, de <b>24\/09\/2026<\/b>, devidamente assinado por todos os responsáveis/);
 assert.match(ui.container.querySelector('.scrap-row').textContent,/Assinado.*Ainda não enviado/);
 await closeDialog(ui);
 ui.assertHealthy();
});

test('Conferir um PDF mostra assinatura inválida de arquivo regravado; perfil Consulta não edita',async t=>{
 const form={id:'5d1f6a3e-0000-4000-8000-000000000002',number:'SCRAP-2026-0002',status:'signing',data:{formDate:'2026-09-24',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',notes:''},signatures:[],fileVersion:1,files:[],revision:2,createdAt:'2026-09-24T12:00:00Z',updatedAt:'2026-09-24T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({role:'viewer',forms:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas',respond:server.respond});
 await ui.settle(()=>ui.container.querySelector('.scrap-row'));
 assert.equal([...ui.container.querySelectorAll('button')].some(button=>/Novo Scrap Form/.test(button.textContent)),false);
 await ui.click('.scrap-forms button','Conferir um PDF');
 await ui.settle(()=>document.querySelector('.scrap-check-dialog input[type="file"]'));
 await attach(document.querySelector('.scrap-check-dialog input[type="file"]'),scrapFixture('alterado.pdf'),'antigo.pdf');
 await ui.settle(()=>document.querySelector('.scrap-check-dialog .scrap-review'));
 assert.match(document.querySelector('.scrap-check-dialog .scrap-review').textContent,/4 assinatura\(s\) inválida\(s\)/);
 assert.match(document.querySelector('.scrap-check-dialog .scrap-signing-report').textContent,/Assinatura\(s\) anterior\(es\) inválida\(s\)/);
 assert.match(document.querySelector('.scrap-check-dialog .scrap-signing-report').textContent,/preservando integralmente/);
 await pressIn(ui,'.scrap-check-dialog button','Fechar');
 await wait(20);
 await ui.click('.scrap-row');
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-slots'));
 assert.ok(document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'),'Consulta pode devolver o PDF assinado');
 assert.equal([...document.querySelectorAll('.scrap-dialog button')].some(button=>/Reabrir|Apagar|Salvar rascunho/.test(button.textContent)),false);
 assert.equal(server.state.posts.length,0);
 await closeDialog(ui);
 ui.assertHealthy();
});

// MB51-64 · Baixa em CC (FO.FI.C.007): puxa os itens dos Scrap Forms assinados, gera o PDF com 4 quadros obrigatórios e confere as assinaturas.
const ccFixture=name=>new Uint8Array(fs.readFileSync(path.join(__dirname,'fixtures','cc',name)));
const ccApprovers={requester:'Pessoa Solicitante',manager:'Pessoa Gestor',scm:'Pessoa SCM',finance:'Pessoa Financeiro'};
const ccData={period:'2026-09',items:[{company:'BR00',plant:'BR02',wh:'7000',material:'11272431-00',description:'UNID DE CONTROLE ELETR EBS 5S',quantity:-1,unitCost:1054.87,costCenter:'BR000411',costCenterDescription:'Operational - Chassis'}],mainReason:'Scrapped materials approved in Scrap Form SCRAP-2026-0001. Parts damaged or defective in production, not repairable.',reason:'Scrap',action:'Write off the scrapped quantities from warehouse 7000 through cost center BR000411 - Operational - Chassis.',approvers:ccApprovers,scrapForms:['SCRAP-2026-0001'],sapDocument:'',notes:''};
const signedScrap={id:'5d1f6a3e-0000-4000-8000-000000000001',number:'SCRAP-2026-0001',status:'signed',data:{formDate:'2026-09-24',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',pr:'',prDate:'',po:'',notes:''},signatures:[],fileVersion:2,files:[],revision:3,createdAt:'2026-09-24T12:00:00Z',updatedAt:'2026-09-25T12:00:00Z',createdBy:'admin',signedAt:'2026-09-25T12:00:00Z',sentAt:null};

test('BAIXA EM CC: puxa os itens do Scrap Form assinado e gera o FO.FI.C.007 com os quatro quadros de assinatura',async t=>{
 const server=scrapServer({forms:[signedScrap]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&doc=cc',respond:server.respond});
 await ui.settle(()=>/Criar baixa com eles/.test(ui.container.querySelector('.cc-ready')?.textContent||''));
 assert.equal(ui.container.querySelector('.scrap-doc-tabs [aria-selected="true"] b').textContent,'Baixa em CC · FO.FI.C.007');
 assert.equal(ui.container.querySelector('.cc-ready strong').textContent,'1');
 await ui.click('.scrap-forms button','Nova baixa em CC');
 await ui.settle(()=>document.querySelector('.cc-dialog .cc-pick-row'));
 assert.match(document.querySelector('.cc-pick-row').textContent,/SCRAP-2026-0001.*24\/09\/2026.*R\$\s1\.054,87/);
 await pressIn(ui,'.cc-pick-row input');
 await pressIn(ui,'.cc-dialog button','Incluir itens dos selecionados (1)');
 await ui.settle(()=>document.querySelector('.cc-dialog .cc-link'));
 const field=name=>document.querySelector(`.cc-dialog .scrap-item .${name} input`);
 assert.equal(field('f-pn').value,'11272431-00');
 assert.equal(field('f-name').value,'UNID DE CONTROLE ELETR EBS 5S');
 assert.equal(field('f-qty').value,'-1','Saída do estoque = quantidade negativa');
 assert.equal(field('f-price').value,'1.054,87');
 assert.equal(field('f-cc').value,'BR000411');
 assert.equal(field('f-ccname').value,'Operational - Chassis');
 assert.match(document.querySelector('.cc-dialog .scrap-item header').textContent,/-R\$\s1\.054,87/);
 assert.match(document.querySelector('.cc-remarks .cc-main textarea').value,/Scrap Form SCRAP-2026-0001/);
 assert.equal(document.querySelector('.cc-dialog .cc-pick-row'),null,'O formulário incluído sai da lista');
 await pressIn(ui,'.cc-dialog button','Gerar PDF para assinatura');
 await ui.settle(()=>/CC-2026-0001 · Aguardando assinatura/.test(document.querySelector('.cc-dialog h2')?.textContent||''));
 const create=server.state.posts.find(post=>post.action==='create');
 assert.equal(create.doc,'cc');assert.deepEqual(create.data.scrapForms,['SCRAP-2026-0001']);assert.equal(create.data.items[0].quantity,-1);
 const upload=server.state.posts.find(post=>post.action==='upload');
 assert.equal(upload.doc,'cc');assert.equal(upload.kind,'generated');
 const pdf=Buffer.from(upload.pdf,'base64').toString('latin1');
 assert.ok(pdf.includes('(CC-2026-0001)'));assert.equal(pdf.includes('/AcroForm'),false);assert.equal(pdf.includes('/Subtype /Widget'),false);assert.ok(pdf.includes('/WBYDSignatureBoxes'));
 assert.match(upload.name,/^FO\.FI\.C\.007 CC-2026-0001 \S+-\d{4} - para assinatura\.pdf$/);
 assert.equal(document.querySelectorAll('.cc-dialog .scrap-slot.missing').length,4,'Os quatro quadros são obrigatórios');
 assert.ok(document.querySelector('.cc-dialog .cc-items-table'),'Emitido: itens só para leitura');
 assert.equal(server.state.posts.filter(post=>post.doc!=='cc').length,0,'Nada é gravado no Scrap Form');
 await closeDialog(ui);
 assert.match(ui.container.querySelector('.cc-row').textContent,/CC-2026-0001.*BR000411.*SCRAP-2026-0001.*Falta Solicitante, Gestor, Warehouse, Financeiro/);
 await pressIn(ui,'.scrap-doc-tabs [role="tab"]','Scrap Forms');
 await ui.settle(()=>ui.container.querySelector('.scrap-row .scrap-row-link'));
 assert.equal(ui.container.querySelector('.scrap-row .scrap-row-link').textContent,'Baixa CC-2026-0001');
 ui.assertHealthy();
});

test('BAIXA EM CC: o PDF devolvido só fica assinado com Solicitante, Gestor, Warehouse e Financeiro',async t=>{
 const generated=ccFixture('gerado.pdf');
 const form={id:'7a2c1b4d-0000-4000-8000-000000000001',number:'CC-2026-0001',status:'signing',data:ccData,signatures:[],fileVersion:1,
  files:[{version:1,kind:'generated',name:'FO.FI.C.007 CC-2026-0001 Setembro-2026 - para assinatura.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-09-24T12:00:00Z',createdBy:'admin',bytes:generated}],revision:2,createdAt:'2026-09-24T12:00:00Z',updatedAt:'2026-09-24T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({forms:[signedScrap],cc:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&cc='+form.id,respond:server.respond});
 await ui.settle(()=>document.querySelector('.cc-dialog .scrap-slots'));
 assert.match(ui.container.querySelector('.cc-row').textContent,/CC-2026-0001.*Setembro\/2026.*Falta Solicitante, Gestor, Warehouse, Financeiro/);
 assert.equal(ui.container.querySelector('.cc-ready strong').textContent,'0','O Scrap Form já está nesta baixa');
 const input=document.querySelector('.cc-dialog input[aria-label="PDF assinado"]');
 await attach(input,ccFixture('assinado-parcial.pdf'),'parcial.pdf');
 await ui.settle(()=>/2 assinatura/.test(document.querySelector('.scrap-review')?.textContent||''));
 let review=document.querySelector('.scrap-review').textContent;
 assert.match(review,/Itens, valores e nomes são os mesmos do PDF emitido pelo portal/);
 assert.match(review,/ainda falta: Pessoa SCM \(Warehouse\), Pessoa Financeiro \(Financeiro\)/);
 assert.match(review,/Pessoa Gestor · Gestor/);
 await pressIn(ui,'.scrap-review button','Salvar esta versão');
 await ui.settle(()=>/Versão 2 guardada/.test(document.querySelector('.scrap-message')?.textContent||''));
 assert.equal(document.querySelectorAll('.cc-dialog .scrap-slot.signed').length,2);
 await attach(input,ccFixture('assinado-completo.pdf'),'completo.pdf');
 await ui.settle(()=>/4 assinatura/.test(document.querySelector('.scrap-review')?.textContent||''));
 review=document.querySelector('.scrap-review').textContent;
 assert.match(review,/todos os quadros obrigatórios ficam assinados/);
 assert.doesNotMatch(review,/cópia mais antiga/,'Mantém as assinaturas já guardadas');
 await pressIn(ui,'.scrap-review button','Salvar esta versão');
 await ui.settle(()=>document.querySelector('.cc-dialog .scrap-send.signed'));
 const uploads=server.state.posts.filter(post=>post.action==='upload');
 assert.equal(uploads.length,2);assert.ok(uploads.every(post=>post.doc==='cc'));
 assert.deepEqual(uploads[1].signatures.map(entry=>entry.slot),['requester','manager','scm','finance']);
 assert.equal(document.querySelectorAll('.cc-dialog .scrap-slot.signed').length,4);
 assert.match(document.querySelector('.scrap-send-preview').textContent,/FO\.FI\.C\.007 nº CC-2026-0001 assinado – Ajuste de inventário de Setembro\/2026/);
 // E-mail pronto: rascunho .eml com o texto formal e o PDF assinado anexado.
 const saved=[];t.mock.method(URL,'createObjectURL',blob=>{saved.push(blob);return 'blob:teste';});t.mock.method(URL,'revokeObjectURL',()=>{});
 const recipient=[...document.querySelectorAll('.cc-dialog .scrap-send label')].find(label=>/Para/.test(label.textContent)).querySelector('input');
 await typeInto(recipient,'financeiro@empresa.test');
 const signer=[...document.querySelectorAll('.cc-dialog .scrap-send label')].find(label=>/Assinar o e-mail como/.test(label.textContent)).querySelector('input');
 assert.equal(signer.value,'Pessoa Solicitante','Assina como o Solicitante');
 await pressIn(ui,'.cc-dialog .scrap-send button','E-mail pronto com PDF');
 await ui.settle(()=>saved.some(blob=>blob.type==='message/rfc822'));
 const eml=Buffer.from(await saved.find(blob=>blob.type==='message/rfc822').arrayBuffer()).toString('latin1');
 assert.match(eml,/^X-Unsent: 1\r\nTo: financeiro@empresa\.test\r\nSubject: =\?UTF-8\?B\?/);
 const parts=[...eml.matchAll(/Content-Type: (text\/plain|text\/html|application\/pdf)[^\r]*\r\n(?:[^\r]+\r\n)*\r\n([A-Za-z0-9+\/=\r\n]+?)\r\n(?:\r\n)?--/g)].map(match=>[match[1],Buffer.from(match[2].replace(/\r\n/g,''),'base64')]);
 const text=parts.find(([type])=>type==='text/plain')[1].toString('utf8'),html=parts.find(([type])=>type==='text/html')[1].toString('utf8');
 assert.match(text,/^Prezados, (bom dia|boa tarde|boa noite)\.\n\nEncaminho, em anexo, o formulário FO\.FI\.C\.007 – Inventory Adjustment nº CC-2026-0001/);
 assert.match(text,/Solicito, por gentileza, a efetivação do ajuste no SAP/);
 assert.match(text,/Atenciosamente,\nPessoa Solicitante$/);
 assert.match(html,/<b>FO\.FI\.C\.007 – Inventory Adjustment nº CC-2026-0001<\/b>/);
 assert.deepEqual(parts.find(([type])=>type==='application/pdf')[1],Buffer.from(ccFixture('assinado-completo.pdf')),'PDF assinado anexado');
 assert.match(eml,/filename="FO\.FI\.C\.007 CC-2026-0001 Setembro-2026 - ASSINADO\.pdf"/);
 assert.match(document.querySelector('.cc-dialog .scrap-send').textContent,/E-mail pronto baixado/);
 await ui.settle(()=>server.state.posts.some(post=>post.action==='sent'));
 const sap=[...document.querySelectorAll('.cc-dialog .cc-posting label')].find(label=>/Documento SAP/.test(label.textContent)).querySelector('input');
 await typeInto(sap,'4900012345');
 await pressIn(ui,'.cc-dialog .cc-posting button','Salvar');
 await ui.settle(()=>server.state.posts.some(post=>post.action==='posting'));
 const posting=server.state.posts.find(post=>post.action==='posting');
 assert.equal(posting.doc,'cc');assert.equal(posting.sapDocument,'4900012345');
 await ui.settle(()=>/Doc\. SAP 4900012345/.test(ui.container.querySelector('.cc-row').textContent));
 await closeDialog(ui);
 ui.assertHealthy();
});

// MB51-71 · Aba aberta antes de uma atualização: nunca gera PDF com o código antigo.
const draftCc={id:'7a2c1b4d-0000-4000-8000-000000000003',number:'CC-2026-0003',status:'draft',data:ccData,signatures:[],fileVersion:0,files:[],revision:1,createdAt:'2026-10-07T09:00:00Z',updatedAt:'2026-10-07T09:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
test('BAIXA EM CC: com versão nova publicada, Gerar PDF recarrega a página em vez de usar o código antigo',async t=>{
 const server=scrapServer({cc:[draftCc]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&cc='+draftCc.id,respond:(url,init)=>url.pathname==='/api/version'?Response.json({version:'MB51-00'}):server.respond(url,init)});
 await ui.settle(()=>[...document.querySelectorAll('.cc-dialog button')].some(button=>/Gerar PDF para assinatura/.test(button.textContent)));
 await pressIn(ui,'.cc-dialog button','Gerar PDF para assinatura');
 await ui.settle(()=>/recarregando para gerar o PDF na versão nova/.test(document.querySelector('.cc-dialog .scrap-message')?.textContent||''));
 assert.equal(server.state.posts.filter(post=>post.action==='upload').length,0,'Nenhum PDF gerado pela versão antiga');
 // A faixa avisa quando a aba volta a ficar em foco.
 await act(async()=>{window.dispatchEvent(new window.Event('focus'));});
 await ui.settle(()=>document.querySelector('.update-banner'));
 assert.match(document.querySelector('.update-banner').textContent,/O portal foi atualizado.*Atualizar agora/);
 await closeDialog(ui);
});
test('BAIXA EM CC: depois de recarregar (gerar=1) o PDF é gerado sozinho, uma vez',async t=>{
 const server=scrapServer({cc:[draftCc]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&cc='+draftCc.id+'&gerar=1',respond:server.respond});
 await ui.settle(()=>server.state.posts.some(post=>post.action==='upload'&&post.kind==='generated'));
 assert.equal(new URL(location.href).searchParams.get('gerar'),null,'O endereço perde o gerar=1');
 await ui.settle(()=>/CC-2026-0003 · Aguardando assinatura/.test(document.querySelector('.cc-dialog h2')?.textContent||''));
 assert.equal(server.state.posts.filter(post=>post.action==='upload').length,1);
 await closeDialog(ui);
 ui.assertHealthy();
});

// MB51-68 · Baixa em CC a partir de uma planilha (ex.: LOSS 7000.xlsx): todos os itens de uma vez, PDF com páginas de continuação.
function lossWorkbook(count){
 const x=require('xlsx');const book=x.utils.book_new();
 const rows=[['Material','Texto breve material','Centro','Depósito','UM básica','Utilização livre','Val.utiliz.livre','Comentários']];
 for(let i=1;i<=count;i++)rows.push([`2000${String(i).padStart(4,'0')}-00`,`PECA PERDIDA ${i}`,'BR02','7000','PC',i,i*10.5,'LOSS']);
 rows.push([null,null,null,null,null,count*(count+1)/2,null,null]);
 x.utils.book_append_sheet(book,x.utils.aoa_to_sheet(rows),'Sheet1');
 return x.write(book,{type:'buffer',bookType:'xlsx'});
}
async function attachSheet(input,bytes,name){
 const {File}=require('node:buffer');
 Object.defineProperty(input,'files',{configurable:true,value:[new File([bytes],name,{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})]});
 await act(async()=>{input.dispatchEvent(new window.Event('change',{bubbles:true}));});
}
test('BAIXA EM CC: Importar Excel preenche todos os itens, aplica o centro de custo e gera o PDF com páginas de continuação',async t=>{
 const server=scrapServer();
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&doc=cc',respond:server.respond});
 await ui.settle(()=>[...ui.container.querySelectorAll('.scrap-forms button')].some(button=>button.textContent.trim()==='Nova baixa em CC'));
 await ui.click('.scrap-forms button','Nova baixa em CC');
 await ui.settle(()=>document.querySelector('.cc-dialog input[aria-label="Planilha ou PDF de itens da baixa"]'));
 assert.ok([...document.querySelectorAll('.cc-dialog button')].some(button=>button.textContent.trim()==='Importar Excel ou PDF'));
 const input=document.querySelector('.cc-dialog input[aria-label="Planilha ou PDF de itens da baixa"]');
 // Planilha sem a coluna Material: erro claro, nada muda.
 const x=require('xlsx');const wrong=x.utils.book_new();x.utils.book_append_sheet(wrong,x.utils.aoa_to_sheet([['Peça','Qtd'],['1',2]]),'A');
 await attachSheet(input,x.write(wrong,{type:'buffer',bookType:'xlsx'}),'errada.xlsx');
 await ui.settle(()=>/coluna Material/.test(document.querySelector('.cc-dialog .scrap-message.error')?.textContent||''));
 assert.equal(document.querySelectorAll('.cc-dialog .scrap-item').length,1);
 await attachSheet(input,lossWorkbook(45),'LOSS 7000.xlsx');
 await ui.settle(()=>/45 itens importados de "LOSS 7000\.xlsx"/.test(document.querySelector('.cc-dialog .scrap-message.ok')?.textContent||''));
 const message=document.querySelector('.cc-dialog .scrap-message.ok').textContent;
 assert.match(message,/1 linha\(s\) sem material ou quantidade ficaram de fora/,'Linha de total da planilha');
 assert.match(message,/O PDF vai ter 2 páginas, com as assinaturas no fim/);
 assert.equal(document.querySelector('.cc-dialog .scrap-item'),null,'Lista longa vira tabela compacta (o item vazio sai)');
 const rows=()=>[...document.querySelectorAll('.cc-dialog .cc-edit-table tbody tr')];
 assert.equal(rows().length,45);
 const cell=(row,label)=>rows()[row].querySelector(`input[aria-label="${label} do item ${row+1}"]`).value;
 assert.equal(cell(0,'Material'),'20000001-00');
 assert.equal(cell(0,'Quantidade'),'-1','Estoque livre vira saída');
 assert.equal(cell(0,'Custo unitário'),'10,50');
 assert.equal(cell(24,'Quantidade'),'-25');
 assert.equal(cell(24,'Centro de custo'),'BR000411');
 assert.match(document.querySelector('.cc-dialog [aria-label="Itens da baixa"] .scrap-section-head').textContent,/Itens \(45\).*-R\$\s10\.867,50/);
 assert.equal(document.querySelector('.cc-remarks input').value,'LOSS');
 assert.equal(document.querySelector('.cc-remarks .cc-main textarea').value,'Materials listed as LOSS in warehouse 7000.');
 // Centro de custo de todos de uma vez (a Action acompanha).
 const bulk=[...document.querySelectorAll('.cc-dialog .cc-bulk input')];
 await typeInto(bulk[0],'1600');await typeInto(bulk[1],'BR000999');await typeInto(bulk[2],'Perdas de inventario');
 await pressIn(ui,'.cc-dialog .cc-bulk button','Aplicar aos 45 itens');
 assert.equal(cell(13,'Centro de custo'),'BR000999');
 assert.equal(cell(13,'Descrição do centro de custo'),'Perdas de inventario');
 assert.equal(cell(13,'WH'),'1600');
 assert.match(document.querySelector('.cc-remarks .cc-action textarea').value,/from warehouse 1600 through cost center BR000999 - Perdas de inventario\./);
 // Tirar uma linha e editar outra direto na tabela.
 await pressIn(ui,'.cc-dialog .cc-edit-table button[aria-label="Remover item 45"]');
 assert.equal(rows().length,44);
 await typeInto(rows()[0].querySelector('input[aria-label="Quantidade do item 1"]'),'-2');
 await pressIn(ui,'.cc-dialog button','Gerar PDF para assinatura');
 await ui.settle(()=>/CC-2026-0001 · Aguardando assinatura/.test(document.querySelector('.cc-dialog h2')?.textContent||''));
 const create=server.state.posts.find(post=>post.action==='create');
 assert.equal(create.data.items.length,44);
 assert.equal(create.data.items[0].quantity,-2);
 assert.ok(create.data.items.every(item=>item.costCenter==='BR000999'&&item.quantity<0));
 const upload=server.state.posts.find(post=>post.action==='upload');
 const {PDFDocument}=require('pdf-lib');
 const doc=await PDFDocument.load(Buffer.from(upload.pdf,'base64'));
 assert.equal(doc.getPageCount(),2,'40 itens na 1ª página, 4 na 2ª com as assinaturas');
 assert.deepEqual(doc.getPages().map(page=>page.node.Annots()?.size()??0),[0,4],'Assinaturas embaixo do último item');
 assert.ok(document.querySelector('.cc-dialog .cc-items-table'),'Emitido: tabela só para leitura');
 assert.equal(document.querySelectorAll('.cc-dialog .cc-items-table tbody tr').length,44);
 await closeDialog(ui);
 ui.assertHealthy();
});

test('BAIXA EM CC: Baixa pelo Excel ou PDF na lista já abre a baixa preenchida, pronta para gerar o PDF',async t=>{
 const server=scrapServer();
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&doc=cc',respond:server.respond});
 await ui.settle(()=>[...ui.container.querySelectorAll('.scrap-forms button')].some(button=>button.textContent.trim()==='Baixa pelo Excel ou PDF'));
 assert.equal(document.querySelector('.cc-dialog'),null);
 await attachSheet(ui.container.querySelector('input[aria-label="Planilha ou PDF para nova baixa"]'),lossWorkbook(8),'LOSS 7000.xlsx');
 await ui.settle(()=>/8 itens importados de "LOSS 7000\.xlsx"/.test(document.querySelector('.cc-dialog .scrap-message.ok')?.textContent||''));
 assert.match(document.querySelector('.cc-dialog .scrap-message.ok').textContent,/clique em Gerar PDF para assinatura/);
 assert.equal(document.querySelectorAll('.cc-dialog .scrap-item').length,8,'Lista curta: um cartão por item');
 assert.equal(document.querySelector('.cc-dialog .scrap-item .f-pn input').value,'20000001-00');
 assert.equal(document.querySelector('.cc-remarks input').value,'LOSS');
 await pressIn(ui,'.cc-dialog button','Gerar PDF para assinatura');
 await ui.settle(()=>/CC-2026-0001 · Aguardando assinatura/.test(document.querySelector('.cc-dialog h2')?.textContent||''));
 const create=server.state.posts.find(post=>post.action==='create');
 assert.equal(create.data.items.length,8);assert.equal(create.data.reason,'LOSS');
 await closeDialog(ui);
 ui.assertHealthy();
});

// MB51-213 · Relatório de Avarias (FO.QA.A.049) em PDF → itens da baixa, com o custo da MM60.
const damagePdf=name=>new Uint8Array(require('node:fs').readFileSync(require('node:path').join(__dirname,'fixtures/avarias',name)));
const damageMm60=url=>url.pathname==='/api/ana-source'&&url.searchParams.get('sheet')==='MM60'?gviz(['Material','Preço','Moeda'],[['99000001-00',10,'BRL'],['99000002-00',20,'BRL'],['99000003-00',5,'BRL'],['99000004-00',.5,'BRL'],['99000006-01',1,'BRL']]):null;
test('BAIXA EM CC: o PDF do Relatório de Avarias preenche itens, custos da MM60 e Remarks',async t=>{
 const server=scrapServer();
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&doc=cc',respond:(url,init)=>damageMm60(url)||server.respond(url,init)});
 await ui.settle(()=>ui.container.querySelector('input[aria-label="Planilha ou PDF para nova baixa"]'));
 await attach(ui.container.querySelector('input[aria-label="Planilha ou PDF para nova baixa"]'),damagePdf('rev02.pdf'),'RA-0099-2026.pdf');
 await ui.settle(()=>/6 itens lidos do Relatório de Avarias RA-0099-2026/.test(document.querySelector('.cc-dialog .scrap-message.ok')?.textContent||''));
 const message=document.querySelector('.cc-dialog .scrap-message.ok').textContent;
 assert.match(message,/Qtd\. -378 · -R\$\s250,00\./);
 assert.match(message,/Sem custo na MM60, digite: BR99000005\./);
 assert.match(message,/confira WH 7000 e BR000411/);
 const cards=[...document.querySelectorAll('.cc-dialog .scrap-item')];
 assert.equal(cards.length,6);
 assert.equal(cards[3].querySelector('.f-pn input').value,'99000004-00');
 assert.equal(document.querySelector('.cc-remarks .cc-main textarea').value,'Damaged materials listed in the Quality damage report RA-0099-2026, identified and segregated.');
 // WH de todos de uma vez, também em lista curta.
 await typeInto(document.querySelector('.cc-dialog .cc-bulk input'),'1600');
 await pressIn(ui,'.cc-dialog .cc-bulk button','Aplicar aos 6 itens');
 await pressIn(ui,'.cc-dialog button','Salvar rascunho');
 await ui.settle(()=>server.state.posts.some(post=>post.action==='create'));
 const items=server.state.posts.find(post=>post.action==='create').data.items;
 assert.deepEqual(items.map(item=>[item.material,item.quantity,item.unitCost,item.wh]),[['99000001-00',-3,10,'1600'],['99000002-00',-1,20,'1600'],['99000003-00',-2,5,'1600'],['99000004-00',-356,.5,'1600'],['BR99000005',-4,null,'1600'],['99000006-01',-12,1,'1600']]);
 await closeDialog(ui);
 ui.assertHealthy();
});
test('BAIXA EM CC: relatório com valores usa o custo dele e só completa com a MM60',async t=>{
 const server=scrapServer();
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&doc=cc',respond:(url,init)=>damageMm60(url)||server.respond(url,init)});
 await ui.settle(()=>ui.container.querySelector('input[aria-label="Planilha ou PDF para nova baixa"]'));
 await attach(ui.container.querySelector('input[aria-label="Planilha ou PDF para nova baixa"]'),damagePdf('rev01-valores.pdf'),'10-2026.pdf');
 await ui.settle(()=>/5 itens lidos do Relatório de Avarias 99\/2026/.test(document.querySelector('.cc-dialog .scrap-message.ok')?.textContent||''));
 const message=document.querySelector('.cc-dialog .scrap-message.ok').textContent;
 assert.match(message,/-R\$\s5\.900,27\./,'Custo com duas casas (5.875,27) + 5 × 5,00 da MM60');
 assert.match(message,/Com o custo em duas casas, o total ficou R\$\s0,38 diferente do arquivo\./);
 assert.match(message,/Sem valor no relatório, custo da MM60: 99000003-00\. Sem custo na MM60, digite: BR99000005\./);
 window.confirm=()=>true;
 await closeDialog(ui);
 ui.assertHealthy();
});
test('CUSTO UNITÁRIO: sempre duas casas ao digitar e no rascunho antigo; transcrição de PDF não muda',async t=>{
 const base={status:'draft',signatures:[],fileVersion:0,files:[],revision:1,createdAt:'2026-09-24T12:00:00Z',updatedAt:'2026-09-24T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const priced=(unitCost,extra={})=>({...ccData,approvers:ccApprovers,items:[{...ccData.items[0],quantity:-356,unitCost}],...extra});
 const old={...base,id:'7a2c1b4d-0000-4000-8000-000000000031',number:'CC-2026-0031',data:priced(.1989)};
 const imported={...base,id:'7a2c1b4d-0000-4000-8000-000000000032',number:'CC-2026-0032',status:'signing',fileVersion:1,files:[{version:1,kind:'signed',name:'antigo.pdf',size:1,sha256:'x',createdAt:base.createdAt,createdBy:'admin'}],data:priced(1.2345,{source:'antigo.pdf'})};
 const server=scrapServer({cc:[old,imported]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&doc=cc',respond:server.respond});
 const open=async number=>{await ui.settle(()=>[...ui.container.querySelectorAll('.scrap-forms button')].some(button=>button.textContent.includes(number)));await act(async()=>{[...ui.container.querySelectorAll('.scrap-forms button')].find(button=>button.textContent.includes(number)).click();});await ui.settle(()=>document.querySelector('.cc-dialog .f-price input'));};
 const price=()=>document.querySelector('.cc-dialog .f-price input');
 const leave=async()=>{await act(async()=>{price().focus();price().blur();});};
 await open('CC-2026-0031');
 assert.equal(price().value,'0,20');
 assert.match(document.querySelector('.cc-dialog .scrap-item header').textContent,/-R\$\s71,20/);
 await typeInto(price(),'2373,4929');
 assert.equal(price().value,'2373,4929','Não atrapalha enquanto digita');
 await leave();
 assert.equal(price().value,'2.373,49');
 await pressIn(ui,'.cc-dialog button','Salvar rascunho');
 await ui.settle(()=>server.state.posts.some(post=>post.action==='update'));
 assert.equal(server.state.posts.at(-1).data.items[0].unitCost,2373.49);
 await closeDialog(ui);
 await open('CC-2026-0032');
 assert.equal(price().value,'1,2345');await leave();assert.equal(price().value,'1,2345');
 await closeDialog(ui);
 ui.assertHealthy();
});
test('ADICIONAR PDFs: Relatório de Avarias não vira formulário vazio; abre uma baixa em CC com os itens',async t=>{
 const server=scrapServer();
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas',respond:(url,init)=>damageMm60(url)||server.respond(url,init)});
 await ui.settle(()=>[...ui.container.querySelectorAll('.scrap-forms button')].some(button=>button.textContent.trim()==='Adicionar PDFs'));
 await ui.click('.scrap-forms button','Adicionar PDFs');
 await ui.settle(()=>document.querySelector('.import-dialog input[aria-label="PDFs para importar"]'));
 await attach(document.querySelector('.import-dialog input[aria-label="PDFs para importar"]'),damagePdf('rev01.pdf'),'Relatorio de avarias.pdf');
 await ui.settle(()=>/Relatório de Avarias: os itens dele/.test(document.querySelector('.import-dialog .import-row')?.textContent||''));
 assert.equal([...document.querySelectorAll('.import-dialog .dialog-actions button')].at(-1).disabled,true,'Nada a guardar como formulário');
 await pressIn(ui,'.import-dialog button','Criar baixa em CC com estes itens');
 await ui.settle(()=>/6 itens lidos do Relatório de Avarias ·/.test(document.querySelector('.cc-dialog .scrap-message.ok')?.textContent||''));
 assert.equal(document.querySelector('.import-dialog'),null);
 assert.equal(server.state.posts.length,0,'Nada gravado sem a pessoa salvar');
 window.confirm=()=>true;
 await closeDialog(ui);
 ui.assertHealthy();
});

// MB51-70 · Anexar aceita qualquer PDF (de outro formulário, sem assinatura, outro número de páginas) sem erro na tela.
test('BAIXA EM CC: anexar qualquer PDF não mostra erro e guarda a versão',async t=>{
 const generated=ccFixture('gerado.pdf');
 const form={id:'7a2c1b4d-0000-4000-8000-000000000004',number:'CC-2026-0004',status:'signing',data:ccData,signatures:[],fileVersion:1,
  files:[{version:1,kind:'generated',name:'FO.FI.C.007 CC-2026-0004 Outubro-2026 - para assinatura.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-10-07T09:25:00Z',createdBy:'admin',bytes:generated}],revision:2,createdAt:'2026-10-07T09:25:00Z',updatedAt:'2026-10-07T09:25:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({cc:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&cc='+form.id,respond:server.respond});
 await ui.settle(()=>document.querySelector('.cc-dialog .scrap-slots'));
 const input=document.querySelector('.cc-dialog input[aria-label="PDF assinado"]');
 // PDF de outro formulário (Scrap Form), sem assinatura.
 await attach(input,scrapFixture('gerado.pdf'),'FO.FI.C.007 CC-2026-0003 Outubro-2026 - UMA PAGINA FINAL.pdf');
 await ui.settle(()=>/UMA PAGINA FINAL/.test(document.querySelector('.scrap-review')?.textContent||''));
 // PDF qualquer, de duas páginas, sem nada do portal.
 const {PDFDocument}=require('pdf-lib');const blank=await PDFDocument.create();blank.addPage();blank.addPage();
 await attach(input,await blank.save(),'qualquer.pdf');
 await ui.settle(()=>/qualquer\.pdf/.test(document.querySelector('.scrap-review')?.textContent||''));
 const review=document.querySelector('.scrap-review');
 assert.equal(review.querySelector('.scrap-review-block, .scrap-review-warn'),null,'Nenhum erro nem aviso');
 assert.doesNotMatch(review.textContent,/não é do|página\(s\)|Assinem|nenhuma assinatura digital|cópia mais antiga/);
 assert.match(review.textContent,/0 assinatura\(s\).*ainda falta: Pessoa Solicitante/);
 await pressIn(ui,'.scrap-review button','Salvar esta versão');
 await ui.settle(()=>/Versão 2 guardada/.test(document.querySelector('.cc-dialog .scrap-message')?.textContent||''));
 const upload=server.state.posts.find(post=>post.action==='upload');
 assert.equal(upload.kind,'signed');assert.deepEqual(upload.signatures,[]);assert.equal(upload.name,'qualquer.pdf');
 assert.match(document.querySelector('.cc-dialog .scrap-history').textContent,/v2 · anexado · qualquer\.pdf/);
 assert.equal(document.querySelector('.cc-dialog h2').textContent,'CC-2026-0004 · Aguardando assinatura');
 await closeDialog(ui);
 ui.assertHealthy();
});

// MB51-65 · Importar os formulários que já existiam (Excel → PDF assinado no Adobe).
const legacyFixture=name=>new Uint8Array(fs.readFileSync(path.join(__dirname,'fixtures','legado',name)));
async function attachMany(input,files){
 const {File}=require('node:buffer');
 Object.defineProperty(input,'files',{configurable:true,value:files.map(([bytes,name])=>new File([bytes],name,{type:'application/pdf',lastModified:1}))});
 await act(async()=>{input.dispatchEvent(new window.Event('change',{bubbles:true}));});
}
test('ADICIONAR PDFs: lê itens e assinaturas e guarda qualquer PDF, até sem assinatura ou emitido pelo portal',async t=>{
 const server=scrapServer();
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas',respond:server.respond});
 await ui.settle(()=>ui.container.querySelector('.scrap-forms .empty'));
 await ui.click('.scrap-forms button','Adicionar PDFs');
 await ui.settle(()=>document.querySelector('.import-dialog input[aria-label="PDFs para importar"]'));
 await attachMany(document.querySelector('.import-dialog input[aria-label="PDFs para importar"]'),[
  [legacyFixture('legado-scrap-assinado.pdf'),'Formulario de SCRAP A-B 22.09.2026 Falta assinar Rosy.pdf'],
  [legacyFixture('legado-scrap.pdf'),'Formulario de SCRAP A-B 22.09.2026 sem assinatura.pdf'],
  [legacyFixture('legado-cc-assinado.pdf'),'Ajuste Inventario Agosto 2026.pdf'],
  [ccFixture('gerado.pdf'),'FO.FI.C.007 do portal.pdf'],
  [legacyFixture('legado-scrap-regravado.pdf'),'Formulario de SCRAP A-B 21.09.2026 regravado.pdf'],
 ]);
 await ui.settle(()=>document.querySelectorAll('.import-row').length===5&&!/Lendo/.test(document.querySelector('.import-dialog .scrap-check-file').textContent));
 const row=name=>[...document.querySelectorAll('.import-row')].find(entry=>entry.textContent.includes(name));
 const signed=row('Falta assinar Rosy').textContent;
 assert.match(signed,/22\/09\/2026 · 2 item\(s\) · R\$\s3\.467,97 · 11272431-00 UNID DE CONTROLE ELETR EBS 5S/);
 assert.match(signed,/Produção: Pessoa Producao ✓/);assert.match(signed,/Qualidade: Pessoa Qualidade ✓/);assert.match(signed,/Logística: Pessoa Logistica ✓/);
 assert.match(signed,/Entra aguardando: falta Financeiro/);
 assert.match(row('sem assinatura').textContent,/Sem assinatura: entra aguardando assinatura, com o PDF guardado/);
 const cc=row('Ajuste Inventario').textContent;
 assert.match(cc,/Agosto\/2026 · 2 item\(s\)/);assert.match(cc,/Solicitante: Pessoa Solicitante ✓/);assert.match(cc,/falta Warehouse, Financeiro/);
 assert.equal(row('Ajuste Inventario').querySelector('select').value,'cc');
 assert.match(row('do portal').textContent,/PDF emitido pelo portal \(CC-2026-0001\), mas esse número não está na lista: entra como formulário novo/);
 assert.equal(row('do portal').querySelector('input[type="checkbox"]').checked,true,'PDF do portal também entra');
 assert.equal(document.querySelector('.import-list .scrap-review-block'),null,'Nenhum erro');
 // Regravado depois de assinado: quem assinou conta, sem aviso.
 const rewritten=row('regravado').textContent;
 assert.match(rewritten,/Produção: Pessoa Producao ✓/);assert.match(rewritten,/Entra aguardando: falta Financeiro/);
 assert.doesNotMatch(document.querySelector('.import-list').textContent,/regravado depois|não confere|alterações depois|autoassinado/);
 await act(async()=>{row('regravado').querySelector('input[type="checkbox"]').click();});
 await ui.settle(()=>!row('regravado').querySelector('input[type="checkbox"]').checked);
 await pressIn(ui,'.import-dialog button','Adicionar 4 PDF(s)');
 await ui.settle(()=>document.querySelectorAll('.import-row.done').length===4);
 const imports=server.state.posts.filter(post=>post.action==='import');
 assert.equal(imports.length,4,'Todos entram pela importação, com o PDF guardado');
 assert.equal(server.state.posts.filter(post=>post.action==='create').length,0,'Nada vira rascunho sem PDF');
 assert.equal(imports[0].doc,'cc','Em ordem de data: agosto antes de setembro');
 const scrapImport=imports.find(post=>post.name==='Formulario de SCRAP A-B 22.09.2026 Falta assinar Rosy.pdf');
 assert.equal(scrapImport.name,'Formulario de SCRAP A-B 22.09.2026 Falta assinar Rosy.pdf');
 assert.deepEqual(scrapImport.signatures.map(entry=>[entry.slot,entry.check]),[['production','imported'],['quality','imported'],['logistics','imported']]);
 assert.equal(scrapImport.data.items.length,2);assert.equal(scrapImport.data.items[0].unitPrice,1233.89);assert.equal(scrapImport.data.items[1].cause,'C');
 assert.deepEqual(Buffer.from(scrapImport.pdf,'base64'),Buffer.from(legacyFixture('legado-scrap-assinado.pdf')),'PDF original, sem alteração');
 const unsigned=imports.find(post=>/sem assinatura/.test(post.name));
 assert.deepEqual(unsigned.signatures,[]);assert.equal(unsigned.data.items.length,2);
 assert.deepEqual(Buffer.from(unsigned.pdf,'base64'),Buffer.from(legacyFixture('legado-scrap.pdf')),'PDF sem assinatura também fica guardado');
 const portal=imports.find(post=>post.name==='FO.FI.C.007 do portal.pdf');
 assert.equal(portal.doc,'cc');assert.equal(portal.data.items[0].material,'11272431-00');assert.equal(portal.data.approvers.requester,'Pessoa Solicitante');
 assert.match(document.querySelector('.import-dialog [role="status"]').textContent,/4 PDF\(s\) guardado\(s\)/);
 await pressIn(ui,'.import-dialog .scrap-footer button','Fechar');
 await ui.settle(()=>!document.querySelector('.import-dialog')&&ui.container.querySelectorAll('.scrap-row').length===2);
 await wait(20);
 const imported=[...ui.container.querySelectorAll('.scrap-row')].find(entry=>/Importado/.test(entry.textContent)&&/Falta Financeiro/.test(entry.textContent));
 assert.match(imported.textContent,/Falta Financeiro/);
 // Corrigir a transcrição sem mexer nas assinaturas.
 await act(async()=>{imported.dispatchEvent(new window.MouseEvent('click',{bubbles:true,button:0}));});
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-slots')&&document.querySelector('.scrap-dialog .scrap-item'));
 assert.match(document.querySelector('.scrap-dialog [data-slot="dialog-description"], .scrap-dialog p').textContent,/importado de "Formulario de SCRAP A-B 22.09.2026 Falta assinar Rosy.pdf"/);
 assert.equal([...document.querySelectorAll('.scrap-dialog .scrap-footer button')].some(button=>/Gerar PDF/.test(button.textContent)),false,'O PDF já existe: não gera outro');
 await typeInto(document.querySelector('.scrap-dialog .scrap-item .f-defect input'),'Fuga de tensão (corrigido)');
 await pressIn(ui,'.scrap-dialog .scrap-footer button','Salvar dados');
 await ui.settle(()=>/Dados corrigidos/.test(document.querySelector('.scrap-message')?.textContent||''));
 assert.equal(server.state.posts.at(-1).action,'update');assert.equal(server.state.posts.at(-1).data.items[0].defect,'Fuga de tensão (corrigido)');
 // A Rosy assina o PDF importado: confere contra o PDF original e fecha o formulário.
 await attach(document.querySelector('.scrap-dialog input[aria-label="PDF assinado"]'),legacyFixture('legado-scrap-completo.pdf'),'assinado-rosy.pdf');
 await ui.settle(()=>/4 assinatura/.test(document.querySelector('.scrap-review')?.textContent||''));
 const review=document.querySelector('.scrap-review').textContent;
 assert.match(review,/Itens, valores e nomes são os mesmos do PDF importado/);
 assert.match(review,/todos os quadros obrigatórios ficam assinados/);
 assert.doesNotMatch(review,/cópia mais antiga/);
 await pressIn(ui,'.scrap-review button','Salvar esta versão');
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-send.signed'));
 assert.equal(document.querySelectorAll('.scrap-dialog .scrap-slot.signed').length,4);
 await closeDialog(ui);
 ui.assertHealthy();
});

// MB51-71 · Baixa em CC: qualquer PDF entra — versão nova do formulário do portal, FO.FI.C.007 antigo de 2 páginas, PDF sem texto.
test('ADICIONAR PDFs na Baixa em CC: versão nova do próprio formulário, PDF longo de outro número e PDF sem texto',async t=>{
 const generated=ccFixture('gerado.pdf');
 const form={id:'7a2c1b4d-0000-4000-8000-000000000001',number:'CC-2026-0001',status:'signing',data:ccData,signatures:[],fileVersion:1,
  files:[{version:1,kind:'generated',name:'FO.FI.C.007 CC-2026-0001 Setembro-2026 - para assinatura.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-09-24T12:00:00Z',createdBy:'admin',bytes:generated}],revision:2,createdAt:'2026-09-24T12:00:00Z',updatedAt:'2026-09-24T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const server=scrapServer({cc:[form]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas&doc=cc',respond:server.respond});
 await ui.settle(()=>ui.container.querySelector('.cc-row'));
 await ui.click('.scrap-forms button','Adicionar PDFs');
 await ui.settle(()=>document.querySelector('.import-dialog input[aria-label="PDFs para importar"]'));
 const {PDFDocument}=require('pdf-lib');const blank=await PDFDocument.create();blank.addPage([842,595]);
 await attachMany(document.querySelector('.import-dialog input[aria-label="PDFs para importar"]'),[
  [ccFixture('assinado-completo.pdf'),'FO.FI.C.007 CC-2026-0001 ASSINADO.pdf'],
  [generated,'FO.FI.C.007 CC-2026-0001 para assinatura.pdf'],
  [new Uint8Array(fs.readFileSync(path.join(__dirname,'fixtures','cc','portal-antigo-57.pdf'))),'FO.FI.C.007 CC-2026-0005 Outubro-2026 - para assinatura.pdf'],
  [await blank.save(),'baixa escaneada.pdf'],
 ]);
 await ui.settle(()=>document.querySelectorAll('.import-row').length===4&&!/Lendo/.test(document.querySelector('.import-dialog .scrap-check-file').textContent));
 const row=name=>[...document.querySelectorAll('.import-row')].find(entry=>entry.textContent.includes(name));
 assert.match(row('ASSINADO').textContent,/Entra como versão nova do CC-2026-0001 · fica Assinado/);
 assert.match(row('para assinatura.pdf').textContent,/Já está guardado no portal \(CC-2026-0001\)/);
 assert.equal(row('para assinatura.pdf').querySelector('input[type="checkbox"]').disabled,true);
 const long=row('CC-2026-0005').textContent;
 assert.match(long,/Outubro\/2026 · 57 item\(s\) · -R\$\s948\.348,81/,'As duas páginas do PDF antigo');
 assert.match(long,/Sem assinatura: entra aguardando assinatura/);
 assert.match(row('escaneada').textContent,/PDF sem texto/);
 assert.equal(row('escaneada').querySelector('select').value,'cc','Sem texto: vale a aba aberta');
 assert.equal(document.querySelector('.import-list .scrap-review-block'),null,'Nenhum erro');
 await pressIn(ui,'.import-dialog button','Adicionar 3 PDF(s)');
 await ui.settle(()=>document.querySelectorAll('.import-row.done').length===3);
 const upload=server.state.posts.find(post=>post.action==='upload');
 assert.equal(upload.id,form.id);assert.equal(upload.doc,'cc');assert.equal(upload.kind,'signed');
 assert.deepEqual(upload.signatures.map(entry=>[entry.slot,entry.check]),[['requester','valid'],['manager','valid'],['scm','valid'],['finance','valid']]);
 const imports=server.state.posts.filter(post=>post.action==='import');
 assert.equal(imports.length,2);assert.ok(imports.every(post=>post.doc==='cc'));
 const old=imports.find(post=>/CC-2026-0005/.test(post.name));
 assert.equal(old.data.items.length,57);assert.equal(old.data.reason,'LOSS');assert.equal(old.data.approvers.finance,'Pessoa Financeiro');
 assert.equal(old.data.items[4].description,'CONJUNTO DE TESTE COM DESCRICAO MUITO LONGA PARA QUEBRAR EM DUAS LINHAS NA CELULA DO FORMULARIO 5','Descrição em duas linhas vem inteira');
 const scanned=imports.find(post=>post.name==='baixa escaneada.pdf');
 assert.deepEqual(scanned.data.items,[]);assert.deepEqual(scanned.signatures,[]);
 await pressIn(ui,'.import-dialog .scrap-footer button','Fechar');
 await ui.settle(()=>!document.querySelector('.import-dialog')&&ui.container.querySelectorAll('.cc-row').length===3);
 assert.match([...ui.container.querySelectorAll('.cc-row')].find(entry=>/CC-2026-0001/.test(entry.textContent)).textContent,/Assinad/);
 ui.assertHealthy();
});

// MB51-67 · PR e PO: no rascunho e no importado vão com os dados; no emitido pelo portal, botão no rodapé.
test('PR e PO: rascunho e importado salvam junto; emitido pelo portal salva pelo rodapé',async t=>{
 const generated=scrapFixture('gerado.pdf');
 const issued={id:'5d1f6a3e-0000-4000-8000-000000000009',number:'SCRAP-2026-0009',status:'signing',data:{formDate:'2026-09-24',items:[scrapItem],approvers:scrapApprovers,costCenter:'',sapDocument:'',pr:'',prDate:'',po:'',notes:''},signatures:[],fileVersion:1,
  files:[{version:1,kind:'generated',name:'x.pdf',size:generated.length,sha256:sha256(generated),createdAt:'2026-09-24T12:00:00Z',createdBy:'admin',bytes:generated}],revision:2,createdAt:'2026-09-24T12:00:00Z',updatedAt:'2026-09-24T12:00:00Z',createdBy:'admin',signedAt:null,sentAt:null};
 const legacy=legacyFixture('legado-scrap-assinado.pdf');
 const imported={...issued,id:'5d1f6a3e-0000-4000-8000-000000000008',number:'SCRAP-2026-0008',data:{...issued.data,source:'antigo.pdf'},signatures:[{field:'Signature3',slot:'production',signer:'Pessoa Producao',signedAt:'2026-09-22T12:00:00.000Z',check:'imported',coversWholeFile:false,detail:''}],
  files:[{version:1,kind:'signed',name:'antigo.pdf',size:legacy.length,sha256:sha256(legacy),createdAt:'2026-09-24T12:00:00Z',createdBy:'admin',bytes:legacy}]};
 const server=scrapServer({forms:[issued,imported]});
 const ui=await mount(t,{url:'https://portal.test/?modulo=baixas',respond:server.respond});
 await ui.settle(()=>ui.container.querySelectorAll('.scrap-row').length===2);
 const posting=label=>[...document.querySelectorAll('.scrap-dialog [aria-label="Reposição e baixa no SAP"] label')].find(entry=>entry.textContent.trim().startsWith(label)).querySelector('input');
 // Novo (rascunho): PR e PO vão com o rascunho.
 await ui.click('.scrap-forms button','Novo Scrap Form');
 await ui.settle(()=>document.querySelector('.scrap-dialog [aria-label="Reposição e baixa no SAP"]'));
 await typeInto(posting('PR'),'6000014878');await typeInto(posting('PO'),'9900029259');
 await pressIn(ui,'.scrap-dialog .scrap-footer button','Salvar rascunho');
 await ui.settle(()=>server.state.posts.some(post=>post.action==='create'));
 const created=server.state.posts.find(post=>post.action==='create');
 assert.equal(created.data.pr,'6000014878');assert.equal(created.data.po,'9900029259');
 await closeDialog(ui);
 // Importado: PR habilita "Salvar dados".
 await act(async()=>{[...ui.container.querySelectorAll('.scrap-row')].find(entry=>/SCRAP-2026-0008/.test(entry.textContent)).dispatchEvent(new window.MouseEvent('click',{bubbles:true,button:0}));});
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-slots'));
 await typeInto(posting('PR'),'6000099999');
 await pressIn(ui,'.scrap-dialog .scrap-footer button','Salvar dados');
 await ui.settle(()=>server.state.posts.some(post=>post.action==='update'&&post.id===imported.id));
 assert.equal(server.state.posts.find(post=>post.action==='update'&&post.id===imported.id).data.pr,'6000099999');
 await closeDialog(ui);
 // Emitido pelo portal: o botão aparece no rodapé quando muda.
 await act(async()=>{[...ui.container.querySelectorAll('.scrap-row')].find(entry=>/SCRAP-2026-0009/.test(entry.textContent)).dispatchEvent(new window.MouseEvent('click',{bubbles:true,button:0}));});
 await ui.settle(()=>document.querySelector('.scrap-dialog .scrap-slots'));
 assert.equal([...document.querySelectorAll('.scrap-dialog .scrap-footer button')].some(button=>/Salvar PR e PO/.test(button.textContent)),false);
 await typeInto(posting('PO'),'9900011111');
 await pressIn(ui,'.scrap-dialog .scrap-footer button','Salvar PR e PO');
 await ui.settle(()=>server.state.posts.some(post=>post.action==='posting'));
 assert.equal(server.state.posts.find(post=>post.action==='posting').po,'9900011111');
 await ui.settle(()=>/PR, PO e baixa no SAP salvos/.test(document.querySelector('.scrap-message')?.textContent||''));
 await closeDialog(ui);
 ui.assertHealthy();
});

test('GRÁFICO: Enviar por e-mail leva os gráficos no corpo, as faltas do Warehouse e a planilha',async t=>{
 const x=require('xlsx');
 // As duas OPs já começaram (aguardando Warehouse): só as marcadas vão no e-mail.
 const waiting={'19000002315':{status:'waiting',updatedAt:'2026-10-07'},'19000002316':{status:'waiting',updatedAt:'2026-10-08'}};
 const ui=await mount(t,{url:'https://portal.test/?modulo=grafico',respond:url=>url.pathname==='/api/op-status'?Response.json({statuses:waiting,revision:1,canEdit:false}):warehouseApi(url)});
 await ui.settle(()=>ui.container.querySelector('.op-progress-heading .grafico-email-open'));
 const boxes=()=>[...document.querySelectorAll('.grafico-email-include input')].slice(0,4);
 const close=async()=>{await pressIn(ui,'.grafico-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.grafico-email-dialog'));await wait(20);};
 // Antes de Atualizar dados: só o status das OPs (sem MB51 não há consumo nem lista de faltas)
 await ui.click('.grafico-email-open');await ui.settle(()=>document.querySelector('.grafico-email-dialog'));
 assert.deepEqual(boxes().map(box=>box.disabled),[false,true,true,true]);
 assert.match(document.querySelector('.grafico-email-note').textContent,/Atualizar dados/);
 assert.match(document.querySelector('.grafico-email-preview summary').textContent,/^Acompanhamento das OPs BOM de teste · Teste 39 \(\d\d\/\d\d\/\d{4}\)$/);
 await close();
 // Depois da MB51 e dos saldos: os dois gráficos, a lista e a planilha
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.click('.grafico-email-open');
 await ui.settle(()=>boxes().length===4&&boxes().every(box=>!box.disabled&&box.checked));
 assert.match(document.querySelector('.grafico-email-include').textContent,/1 material que o 7000 não cobre/);
 const preview=document.querySelector('.grafico-email-preview iframe').getAttribute('srcdoc');
 assert.equal((preview.match(/<img src="data:image\/svg\+xml;base64,/g)||[]).length,2,'prévia com os dois gráficos');
 assert.match(preview,/Materiais a enviar pelo Warehouse/);
  const kpiToggle=[...document.querySelectorAll('.grafico-email-include label')].find(label=>/KPIs e critérios de cálculo/.test(label.textContent)).querySelector('input');
  assert.equal(kpiToggle.checked,true,'KPIs ativados por padrão');
  assert.match(preview,/KPIs do acompanhamento/);
  assert.match(preview,/Atendimento BOM × MB51\/SCRAP/);
  assert.match(preview,/Fontes e atualização dos KPIs/);
  await act(async()=>kpiToggle.click());
  assert.doesNotMatch(document.querySelector('.grafico-email-preview iframe').getAttribute('srcdoc'),/KPIs do acompanhamento/);
  await act(async()=>kpiToggle.click());
 // PNG sem canvas de verdade: o teste só confere o caminho até o .eml
 const png=Buffer.from('89504e470d0a1a0a0000000d4948445200000001','hex');
 const saved=[];t.mock.method(URL,'createObjectURL',blob=>{saved.push(blob);return 'blob:teste';});t.mock.method(URL,'revokeObjectURL',()=>{});
 t.mock.method(window.HTMLCanvasElement.prototype,'getContext',()=>({fillRect(){},scale(){},drawImage(){},fillStyle:''}));
 t.mock.method(window.HTMLCanvasElement.prototype,'toBlob',function(done){done(new Blob([png],{type:'image/png'}));});
 const RealImage=globalThis.Image;globalThis.Image=class{set src(value){this.value=value;setTimeout(()=>this.onload?.(),0);}get src(){return this.value;}};t.after(()=>{globalThis.Image=RealImage;});
 const [to,cc]=document.querySelectorAll('.grafico-email-fields input[type=email]');
 await typeInto(to,'warehouse@empresa.test');await typeInto(cc,'pcp@empresa.test');
 await typeInto([...document.querySelectorAll('.grafico-email-fields label')].find(label=>/Assinar/.test(label.textContent)).querySelector('input'),'Pessoa do PCP');
 await pressIn(ui,'.grafico-email-dialog .scrap-actions button','E-mail pronto (Outlook)');
 await ui.settle(()=>saved.some(blob=>blob.type==='message/rfc822')||document.querySelector('.grafico-email-dialog .scrap-message.error'));
 assert.equal(document.querySelector('.grafico-email-dialog .scrap-message.error')?.textContent,undefined,'sem erro ao montar o e-mail');
 const eml=Buffer.from(await saved.find(blob=>blob.type==='message/rfc822').arrayBuffer()).toString('latin1');
 assert.match(eml,/^X-Unsent: 1\r\nTo: warehouse@empresa\.test\r\nCc: pcp@empresa\.test\r\nSubject: =\?UTF-8\?B\?/);
 assert.deepEqual([...eml.matchAll(/Content-ID: <([^>]+)>/g)].map(match=>match[1]),['grafico-status@wbyd','grafico-consumo@wbyd']);
 const part=type=>{const match=new RegExp(`Content-Type: ${type.replace(/[/.+]/g,'\\$&')}[^\\r]*\\r\\n(?:[^\\r]+\\r\\n)*\\r\\n([A-Za-z0-9+/=\\r\\n]+?)\\r\\n(?:\\r\\n)?--`).exec(eml);assert.ok(match,type);return Buffer.from(match[1].replace(/\r\n/g,''),'base64');};
 assert.deepEqual(part('image/png'),png);
 const text=part('text/plain').toString('utf8'),html=part('text/html').toString('utf8');
  assert.match(text,/KPIs do acompanhamento/);
  assert.match(html,/Atendimento BOM × MB51\/SCRAP/);
 assert.match(text,/^Prezados, (bom dia|boa tarde|boa noite)\.\n\nSegue o acompanhamento das ordens de produção em andamento e concluídas da BOM de teste · Teste 39/);
 assert.match(text,/• Ordens de produção: 2 \(0 concluídas, 2 aguardando Warehouse\)\n/);
 assert.match(text,/• 001-A · Material de teste · Classe C · enviar 1 PCS · saldo 2000: 2 PCS · Transferir do 2000 · OPs 2315, 2316/);
 assert.match(text,/Solicito, por gentileza, a transferência dos materiais listados do depósito 2000 para o 7000\./);
 assert.match(text,/Atenciosamente,\nPessoa do PCP$/);
 assert.match(html,/<img src="cid:grafico-status@wbyd" width="720"/);
 const book=x.read(part('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),{type:'buffer'});
 assert.deepEqual(book.SheetNames,['Total_por_Item','Falta_por_OP','Situacao_por_OP','Itens_por_OP','Criterios']);
 const totals=x.utils.sheet_to_json(book.Sheets.Total_por_Item);
 assert.deepEqual(totals.map(row=>[row.SAP,row['Solicitar ao Warehouse (2000)'],row['Pode transferir do 2000']]),[['001-A',1,1]]);
 assert.match(eml,/Content-Disposition: attachment; filename="Materiais a enviar BOM de teste Teste 39 \d\d-\d\d-\d{4}\.xlsx"/);
 assert.match(eml,/Content-Disposition: inline; filename="Status das OPs\.png"/);
 assert.match(document.querySelector('.grafico-email-done').textContent,/E-mail pronto baixado/);
 await close();
 ui.assertHealthy();
});

test('modo consulta: faixa de aviso, Entrar como ADM e nenhum botão de alterar; ADM vê Acesso e os cadastros',async t=>{
 const as=(session)=>url=>url.pathname==='/api/session'?Response.json(session):apiResponse(url);
 const viewer=await mount(t,{respond:as({role:'viewer',via:'open',mode:'open',adminConfigured:true,canEdit:false})});
 await viewer.settle(()=>viewer.container.querySelector('.readonly-bar'));
 assert.equal(viewer.container.querySelector('.role-badge').textContent,'CONSULTA');
 assert.match(viewer.container.querySelector('.readonly-bar').textContent,/Modo consulta\..*não altera nada/);
 assert.ok(viewer.container.querySelector('a.header-login[href="/entrar"]'),'botão Entrar como ADM');
 assert.equal(viewer.container.querySelector('form[action="/auth/logout"]'),null,'consulta aberta não tem Sair');
 assert.equal([...viewer.container.querySelectorAll('button')].some(b=>/Cadastrar nova BOM|Acesso$/.test(b.textContent.trim())),false,'sem cadastro nem Acesso');
 await viewer.click('[role="tab"]','7000');
 await viewer.settle(()=>viewer.container.querySelector('h1')?.textContent==='Depósito 7000');
 assert.equal([...viewer.container.querySelectorAll('button')].some(b=>b.textContent.includes('Importar Excel')),false,'consulta não importa Excel');
 viewer.assertHealthy();
});

test('ADM: Acesso, Sair e cadastros visíveis; sem senha cadastrada a consulta avisa',async t=>{
 const as=(session)=>url=>url.pathname==='/api/session'?Response.json(session):apiResponse(url);
 const admin=await mount(t,{respond:as({role:'admin',via:'password',mode:'open',adminConfigured:true,canEdit:true})});
 await admin.settle(()=>admin.container.querySelector('.role-badge')?.textContent==='ADM');
 assert.equal(admin.container.querySelector('.readonly-bar'),null);
 assert.ok([...admin.container.querySelectorAll('button')].some(b=>b.textContent.trim()==='Acesso'));
 assert.ok(admin.container.querySelector('form[action="/auth/logout"] button'));
 assert.ok([...admin.container.querySelectorAll('button')].some(b=>b.textContent.includes('Cadastrar nova BOM')));
 admin.assertHealthy();
});

test('consulta sem senha de ADM cadastrada mostra o aviso em vez do botão de entrar',async t=>{
 const ui=await mount(t,{respond:url=>url.pathname==='/api/session'?Response.json({role:'viewer',via:'open',mode:'open',adminConfigured:false}):apiResponse(url)});
 await ui.settle(()=>ui.container.querySelector('.readonly-bar'));
 assert.match(ui.container.querySelector('.readonly-bar').textContent,/ainda não foi cadastrada/);
 assert.equal(ui.container.querySelector('a.header-login'),null);
 ui.assertHealthy();
});

test('CHECK BOMS: esclarecimentos são lidos, revisados e editáveis no e-mail e no Excel sem alterar o histórico',async t=>{
 const notes=[{id:crypto.randomUUID(),seq:1,op:'2315',material:'12943277-00',text:'consumo nao foi lancado na op',author_role:'admin',created_at:'2026-10-26T12:00:00Z'},{id:crypto.randomUUID(),seq:2,op:'2315',material:'',text:'aguardando correcao',author_role:'admin',created_at:'2026-10-26T12:01:00Z'},{id:crypto.randomUUID(),seq:3,op:'2315',material:'OUTRO-PN',text:'Não deve ir neste e-mail.',author_role:'admin',created_at:'2026-10-26T12:02:00Z'}];
 const before=JSON.stringify(notes),posts=[];let release;
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url,init){
  if(url.pathname==='/api/ana-source')return visualAnaSource(url);
  if(url.pathname==='/api/ana-notes')return Response.json({notes,revision:3,nextAfter:null});
  if(url.pathname==='/api/ana-explanations'){posts.push(JSON.parse(init.body));return new Promise(resolve=>{release=()=>resolve(Response.json({revisions:{[notes[0].id]:'O consumo não foi lançado na OP.',[notes[1].id]:'Aguardando a correção.'},unchanged:[]}));});}
  return apiResponse(url);
 }});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-email-button'));await ui.click('.ana-email-button');
 await ui.settle(()=>release&&document.querySelector('.ana-email-explanations'));
 const draft=()=>[...document.querySelectorAll('.ana-email-dialog .scrap-actions button')].find(button=>button.textContent==='E-mail pronto (Outlook)');
 assert.equal(draft().disabled,true,'Não prepara o e-mail antes da leitura e revisão');
 await act(async()=>release());await ui.settle(()=>draft()&&!draft().disabled);
 const preview=()=>document.querySelector('.ana-email-dialog iframe').getAttribute('srcdoc');
 assert.match(preview(),/CHECK BOMS/);assert.match(preview(),/Esclarecimentos e justificativas/);assert.match(preview(),/O consumo não foi lançado na OP/);assert.match(preview(),/Observação geral da OP/);assert.doesNotMatch(preview(),/Não deve ir neste e-mail|consumo nao foi lancado/);
 assert.equal(posts.length,1);assert.deepEqual(new Set(posts[0].ids),new Set(notes.slice(0,2).map(note=>note.id)));
 const editor=document.querySelector('.ana-email-revision-list textarea');
 await typeInto(editor,'O consumo ainda não foi lançado na OP. Aguardando conferência.');
 await ui.settle(()=>preview().includes('Aguardando conferência.'));
 assert.equal(JSON.stringify(notes),before,'O texto original e seu histórico permanecem intactos');
 const saved=[];t.mock.method(URL,'createObjectURL',blob=>{saved.push(blob);return 'blob:check-boms';});t.mock.method(URL,'revokeObjectURL',()=>{});
 await pressIn(ui,'.ana-email-dialog .scrap-actions button','Baixar planilha');await ui.settle(()=>saved.length);
 const book=xlsx.read(Buffer.from(await saved[0].arrayBuffer()),{type:'buffer'});
 assert.match(book.Sheets.Divergencias.O5.v,/Aguardando conferência/);assert.match(book.Sheets.Divergencias.P5.v,/consumo nao foi lancado/);assert.equal(xlsx.utils.sheet_to_json(book.Sheets.Esclarecimentos).length,2);
 await pressIn(ui,'.ana-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.ana-email-dialog'));ui.assertHealthy();
});

test('CHECK BOMS: erro ao ler bloqueia o rascunho; falha de revisão preserva notas e permite revisão manual',async t=>{
 let failRead=true;const note={id:crypto.randomUUID(),seq:1,op:'2315',material:'12943277-00',text:'corrigido na BOM SAP',author_role:'admin',created_at:'2026-10-26T12:00:00Z'};
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url){
  if(url.pathname==='/api/ana-source')return visualAnaSource(url);
  if(url.pathname==='/api/ana-notes')return failRead?Response.json({error:'Falha temporária na leitura dos esclarecimentos.'},{status:503}):Response.json({notes:[note],revision:1,nextAfter:null});
  if(url.pathname==='/api/ana-explanations')return Response.json({error:'Revisão automática indisponível.'},{status:503});
  return apiResponse(url);
 }});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-email-button'));await ui.click('.ana-email-button');
 await ui.settle(()=>document.querySelector('.ana-email-explanations [role=alert]'));
 const draft=()=>[...document.querySelectorAll('.ana-email-dialog .scrap-actions button')].find(button=>button.textContent==='E-mail pronto (Outlook)');
 assert.equal(draft().disabled,true);failRead=false;
 await pressIn(ui,'.ana-email-explanations button','Tentar novamente');
 await ui.settle(()=>document.querySelector('.ana-email-revision-warning'));
 assert.equal(draft().disabled,false);assert.match(document.querySelector('.ana-email-dialog iframe').getAttribute('srcdoc'),/Corrigido na BOM SAP/);assert.match(document.querySelector('.ana-email-revision-warning').textContent,/indisponível/);
 await typeInto(document.querySelector('.ana-email-revision-list textarea'),'');assert.equal(draft().disabled,true);
 await pressIn(ui,'.ana-email-revision-list button','Usar texto original');assert.equal(draft().disabled,false);
 await pressIn(ui,'.ana-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.ana-email-dialog'));ui.assertHealthy();
});

test('CHECK BOMS: filtros rápidos e e-mail das diferenças em português, inglês e mandarim',async t=>{
 const x=require('xlsx');
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond:url=>url.pathname==='/api/ana-source'?visualAnaSource(url):apiResponse(url)});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-chips'));
 const chip=label=>[...ui.container.querySelectorAll('.ana-chip')].find(button=>button.querySelector('span').textContent===label);
 assert.equal(chip('Divergências').querySelector('b').textContent,'1');
 assert.equal(chip('Base incompleta').querySelector('b').textContent,'1');
 assert.equal(chip('Todas').getAttribute('aria-pressed'),'true');
 await ui.click('.ana-chip.chip-divergent');
 assert.equal(ui.container.querySelectorAll('.ana-table tbody tr').length,1);
 assert.equal(ui.container.querySelector('.ana-row').classList.contains('shortage'),true);
 assert.equal(chip('Acima da BOM').disabled,true,'sem itens acima da BOM: filtro desligado');
 assert.equal(ui.container.querySelector('.ana-add-note').textContent,'Ver notas','consulta: o botão da linha só mostra as notas');
 // E-mail: nasce com os três idiomas e só as divergências.
 await ui.click('.ana-email-button');await ui.settle(()=>document.querySelector('.ana-email-dialog iframe'));
 const preview=()=>document.querySelector('.ana-email-dialog iframe').getAttribute('srcdoc');
 assert.match(preview(),/Prezados, /);assert.match(preview(),/Dear all,/);assert.match(preview(),/各位好：/);
 assert.match(preview(),/Abaixo da BOM<br><span[^>]*>Below BOM · 低于BOM/);
 assert.match(preview(),/Escopo<\/td><td[^>]*>filtro da tela: todas as ordens · divergências/);
 assert.match(preview(),/1 de 3/,'1 OP com divergência de 3 no recorte');
 assert.match(document.querySelector('.ana-email-count').textContent,/1 item em 1 OP/);
 const langBox=label=>[...document.querySelectorAll('.ana-email-langs label')].find(item=>item.textContent.startsWith(label)).querySelector('input');
 await act(async()=>{langBox('中文').click();});
 assert.doesNotMatch(preview(),/各位好/);assert.match(preview(),/Dear all,/);
 await act(async()=>{langBox('中文').click();});
 assert.match(preview(),/各位好/);
 const saved=[];t.mock.method(URL,'createObjectURL',blob=>{saved.push(blob);return 'blob:teste';});t.mock.method(URL,'revokeObjectURL',()=>{});
 const [to]=document.querySelectorAll('.ana-email-dialog .grafico-email-fields input[type=email]');
 await typeInto(to,'custos@empresa.test');
 await pressIn(ui,'.ana-email-dialog .scrap-actions button','E-mail pronto (Outlook)');
 await ui.settle(()=>saved.some(blob=>blob.type==='message/rfc822')||document.querySelector('.ana-email-dialog .scrap-message.error'));
 assert.equal(document.querySelector('.ana-email-dialog .scrap-message.error')?.textContent,undefined,'sem erro ao montar o e-mail');
 const eml=Buffer.from(await saved.find(blob=>blob.type==='message/rfc822').arrayBuffer()).toString('latin1');
 assert.match(eml,/^X-Unsent: 1\r\nTo: custos@empresa\.test\r\nSubject: CHECK BOMS\r\n/);
 const part=type=>{const match=new RegExp(`Content-Type: ${type.replace(/[/.+]/g,'\\$&')}[^\\r]*\\r\\n(?:[^\\r]+\\r\\n)*\\r\\n([A-Za-z0-9+/=\\r\\n]+?)\\r\\n(?:\\r\\n)?--`).exec(eml);assert.ok(match,type);return Buffer.from(match[1].replace(/\r\n/g,''),'base64');};
 const html=part('text/html').toString('utf8');
 assert.match(html,/请协助核实以下物料/);assert.match(html,/12943277-00/);
 const book=x.read(part('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),{type:'buffer'});
 const sheet=book.Sheets[book.SheetNames[0]];
 assert.equal(sheet.A4.v,'OP / Order / 生产订单');assert.equal(sheet.B5.v,'12943277-00');
 assert.match(document.querySelector('.ana-email-dialog .grafico-email-done').textContent,/E-mail pronto baixado/);
 // Fecha a janela antes de desmontar (o Radix devolve o foco num setTimeout).
 await pressIn(ui,'.ana-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.ana-email-dialog'));await wait(20);
 ui.assertHealthy();
});

test('GRÁFICO: e-mail só com as OPs marcadas e o chassi/saída da linha do controle de produção',async t=>{
 const x=require('xlsx');
 const lotBom={...bom,revision:'BOM 1363'};
 let control=null;const posts=[];
 const respond=role=>(url,init)=>{
  if(url.pathname==='/api/session')return Response.json({role,via:role==='admin'?'password':'open',mode:'open',adminConfigured:true});
  if(url.pathname==='/api/data'&&(!url.searchParams.get('id')||url.searchParams.get('id').startsWith('consumo:')))return Response.json(url.searchParams.get('id')?lotBom:[{...lotBom,rows:undefined}]);
  if(url.pathname==='/api/op-status')return Response.json({statuses:{'19000002315':{status:'waiting',updatedAt:'2026-10-07'}},revision:1,canEdit:role==='admin'});
  if(url.pathname==='/api/chassis'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);control={fileName:body.fileName,total:body.rows.length,importedAt:'2026-10-13T10:45:00Z',rows:body.rows};return Response.json({canImport:true,control:{fileName:body.fileName,total:body.rows.length,importedAt:control.importedAt}});}
   return Response.json({canImport:role==='admin',control});
  }
  return warehouseApi(url);
 };
 const ui=await mount(t,{url:'https://portal.test/?modulo=grafico',respond:respond('admin')});
 await ui.click('button[aria-label="Atualizar dados"]');
 await ui.settle(()=>ui.container.querySelector('.op-progress-heading .grafico-email-open'));
 await ui.click('.grafico-email-open');await ui.settle(()=>document.querySelector('.grafico-email-control button'));
 const include=()=>document.querySelector('.grafico-email-include').textContent;
 assert.match(include(),/0 concluídas · 1 aguardando Warehouse · 1 não iniciada fica de fora/);
 assert.match(include(),/importe o controle de produção do Rogério/);
 // Sem o controle, o aviso no topo mostra de onde vem a data e o botão de importar
 assert.match(document.querySelector('.grafico-email-callout').textContent,/Data de cada OP.*controle de produção.*OP SAP/);
 assert.equal(document.querySelector('.grafico-email-callout button').textContent,'Importar controle (.xlsx)');
 assert.match(include(),/nenhum material pendente nas OPs aguardando Warehouse/,'só a OP aguardando entra na lista: o 7000 cobre');
 // A importação salva apenas os campos do chassi e os vínculos explícitos.
 const serial=(y,m,d,h=0,mi=0)=>Date.UTC(y,m-1,d,h,mi)/86400000+25569;
 const book=x.utils.book_new();
 x.utils.book_append_sheet(book,x.utils.aoa_to_sheet([['Nome','Salário'],['Pessoa Ficticia',1]]),'Planilha Resumo para RH');
 x.utils.book_append_sheet(book,x.utils.aoa_to_sheet([
  ['Aux','Chassi Número\nVIN Nr','Modelo\nModel','Ordem de Produção\nProd. Order','Linha','Data da Entrada\nAssy Line In','Data Saída\nAssy Line Out','Cliente Final','OP SAP'],
  [1,'TESTE0000000001','BC22LE','DWB1363','1',serial(2026,10,6,15,30),serial(2026,10,7),'Cliente Ficticio','19000002315'],
  [2,'TESTE0000000002','BC22LE','DWB1363','1',serial(2026,10,6,22,30),'','','19000002316'],
  [3,'TESTE0000000099','BC12LE','DWB1447','2','','','']]),'Controle de Chassi');
 const bytes=Buffer.from(x.write(book,{type:'buffer',bookType:'xlsx'}));
 const file=new window.File([bytes],'Controle de produção REV15.xlsx');file.arrayBuffer=async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
 const input=document.querySelector('.grafico-email-control input[type=file]');
 Object.defineProperty(input,'files',{configurable:true,value:[file]});
 await act(async()=>{input.dispatchEvent(new window.Event('change',{bubbles:true}));});
 await ui.settle(()=>posts.length&&document.querySelector('.grafico-email-done'));
 assert.equal(posts[0].fileName,'Controle de produção REV15.xlsx');
 assert.deepEqual(posts[0].rows.map(row=>row[1]),['TESTE0000000001','TESTE0000000002','TESTE0000000099']);
 assert.deepEqual(posts[0].rows.map(row=>row[7]),['19000002315','19000002316',undefined]);
 assert.doesNotMatch(JSON.stringify(posts[0]),/Cliente|Ficticio|Salário/,'cliente e RH não saem do computador');
 assert.match(document.querySelector('.grafico-email-done').textContent,/Controle importado: 3 chassis\. Lote DWB1363: 2 chassis para as 2 OPs desta BOM\./);
 await ui.settle(()=>/lote DWB1363 · 2 chassis · 1 de 1 OPs com chassi/.test(include()));
 assert.equal(document.querySelector('.grafico-email-callout'),null,'com o chassi ligado, o aviso some');
 const preview=document.querySelector('.grafico-email-preview iframe').getAttribute('srcdoc');
 assert.match(preview,/Chassi e saída da linha de cada OP/);
 assert.match(preview,/TESTE0000000001/);
 assert.match(preview,/07\/10\/2026/);
 assert.doesNotMatch(preview,/TESTE0000000002/,'a OP não iniciada (2316) fica de fora do e-mail');
 assert.match(preview,/1 não iniciada fica de fora/);
 await pressIn(ui,'.grafico-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.grafico-email-dialog'));await wait(20);
 ui.assertHealthy();
});

test('GRÁFICO: consulta vê o chassi do controle, mas não importa',async t=>{
 const lotBom={...bom,revision:'BOM 1363'};
 const ui=await mount(t,{url:'https://portal.test/?modulo=grafico',respond(url){
  if(url.pathname==='/api/data')return Response.json(url.searchParams.get('id')?lotBom:[{...lotBom,rows:undefined}]);
  if(url.pathname==='/api/op-status')return Response.json({statuses:{'19000002315':{status:'complete',updatedAt:'2026-10-07'},'19000002316':{status:'waiting',updatedAt:'2026-10-08'}},revision:1,canEdit:false});
  if(url.pathname==='/api/chassis')return Response.json({canImport:false,control:{fileName:'c.xlsx',total:1,importedAt:'2026-10-13T10:45:00Z',rows:[[1,'TESTE0000000001','BC22LE','DWB1363','1','2026-10-06T15:30','2026-10-07','19000002315']]}});
  return warehouseApi(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.op-progress-heading .grafico-email-open'));
 await ui.click('.grafico-email-open');await ui.settle(()=>/lote DWB1363/.test(document.querySelector('.grafico-email-include')?.textContent||''));
 assert.equal(document.querySelector('.grafico-email-control'),null,'sem botão de importar na consulta');
 assert.equal(document.querySelector('.grafico-email-callout'),null);
 assert.match(document.querySelector('.grafico-email-include').textContent,/1 concluídas · 1 aguardando Warehouse/);
 assert.match(document.querySelector('.grafico-email-include').textContent,/1 de 2 OPs com chassi/);
 const preview=document.querySelector('.grafico-email-preview iframe').getAttribute('srcdoc');
 assert.match(preview,/vínculo OP × VIN a confirmar/,'a 2ª OP está sem vínculo');
 await pressIn(ui,'.grafico-email-dialog [data-slot="dialog-close"]');await ui.settle(()=>!document.querySelector('.grafico-email-dialog'));await wait(20);
 ui.assertHealthy();
});

test('BOM × OP: marcar OK tira o item de "Transferir do 2000" e ele continua na lista para auditoria',async t=>{
 const source={...bom,ops:['19000002315'],rows:['A','B'].map((code,i)=>({id:code,material:code+'-1',description:'Peça '+code,unit:'PCS',classification:'C',required:5,consumption:{'19000002315':0}}))};
 let checks={},revision=1;const posts=[];
 const ui=await mount(t,{respond(url,init){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/session')return Response.json({role:'admin',via:'password',mode:'open',adminConfigured:true});
  if(url.pathname==='/api/checks'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);for(const key of body.keys)if(body.checked)checks={...checks,[key]:true};else{const next={...checks};delete next[key];checks=next;}revision++;return Response.json({revision,role:'admin',canMark:true});}
   return Response.json({role:'admin',revision,checks,canMark:true});
  }
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[['A-1','19000002315',-1,261,'BR02'],['B-1','19000002315',-1,261,'BR02']]);
  if(url.pathname==='/api/automatic'&&(id==='7000'||id==='2000'))return gviz(['Material','Texto breve material','UM básica','Centro','Depósito','Utilização livre','Val.utiliz.livre'],['A','B'].map(code=>[code+'-1','Peça '+code,'PCS','BR02',id,id==='7000'?0:80,0]));
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.settle(()=>ui.container.querySelector('.op-select'));
 const row=code=>[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(tr=>tr.querySelector('.code')?.textContent===code);
 await ui.click('.op-select');await ui.settle(()=>row('A-1')&&row('B-1'));
 const chip=key=>ui.container.querySelector(`.stock-filter-tabs .${key} b`)?.textContent;
 assert.equal(chip('transfer_2000'),'2');assert.equal(chip('ok_marked'),'0');
 const total=ui.container.querySelectorAll('.shortage-scroll tbody tr').length;
 await act(async()=>{row('B-1').querySelector('.manual-toggle').click();});
 await ui.settle(()=>posts.length===1&&chip('ok_marked')==='1');
 assert.equal(chip('transfer_2000'),'1','o item OK sai de Transferir do 2000');
 assert.match(row('B-1').querySelector('.stock-2000').textContent,/Não pede ao 2000/);
 assert.equal(row('B-1').querySelector('.stock-proof'),null,'sem a conta do pedido ao 2000');
 assert.equal(ui.container.querySelectorAll('.shortage-scroll tbody tr').length,total,'continua na lista para auditoria');
 await ui.click('.stock-filter-tabs .transfer_2000');
 assert.deepEqual([...ui.container.querySelectorAll('.shortage-scroll tbody tr .code')].map(code=>code.textContent),['A-1']);
 await ui.click('.stock-filter-tabs .ok_marked');
 assert.deepEqual([...ui.container.querySelectorAll('.shortage-scroll tbody tr .code')].map(code=>code.textContent),['B-1']);
 ui.assertHealthy();
});

test('BOM × OP: ADM marca peça KIT (sai do pedido ao 2000), remove peça não usada e restaura',async t=>{
 const source={...bom,ops:['19000002315'],rows:['A','B'].map(code=>({id:code,material:code+'-1',description:'Peça '+code,unit:'PCS',classification:'C',required:5,consumption:{'19000002315':0}}))};
 let flags=[];const posts=[];
 const ui=await mount(t,{respond(url,init){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/session')return Response.json({role:'admin',via:'password',mode:'open',adminConfigured:true});
  if(url.pathname==='/api/checks')return Response.json({role:'admin',revision:1,checks:{},canMark:true});
  if(url.pathname==='/api/part-flags'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);posts.push(body);const current=flags.find(f=>f.material===body.material)||{material:body.material,kit:false,removed:false};const next={...current,...('kit' in body?{kit:body.kit}:{}),...('removed' in body?{removed:body.removed}:{})};flags=[...flags.filter(f=>f.material!==body.material),...(next.kit||next.removed?[next]:[])];}
   return Response.json({flags,canEdit:true});
  }
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro'],[['A-1','19000002315',-1,261,'BR02'],['B-1','19000002315',-1,261,'BR02']]);
  if(url.pathname==='/api/automatic'&&(id==='7000'||id==='2000'))return gviz(['Material','Texto breve material','UM básica','Centro','Depósito','Utilização livre','Val.utiliz.livre'],['A','B'].map(code=>[code+'-1','Peça '+code,'PCS','BR02',id,id==='7000'?0:80,0]));
  return apiResponse(url);
 }});
 window.confirm=()=>true;
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');
 const row=code=>[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(tr=>tr.querySelector('.code')?.textContent.startsWith(code));
 await ui.settle(()=>ui.container.querySelector('.op-select'));
 await ui.click('.op-select');await ui.settle(()=>row('A-1')&&row('B-1'));
 const chip=key=>ui.container.querySelector(`.stock-filter-tabs .${key} b`)?.textContent;
 assert.equal(chip('transfer_2000'),'2');assert.equal(chip('kit'),'0');
 // KIT: continua na lista, sai de "Transferir do 2000"
 await act(async()=>{row('A-1').querySelector('.part-kit').click();});
 await ui.settle(()=>chip('kit')==='1');
 assert.deepEqual(posts[0],{id:source.id,material:'A-1',kit:true});
 assert.equal(chip('transfer_2000'),'1');
 assert.match(row('A-1').querySelector('.code').textContent,/KIT/);
 assert.match(row('A-1').querySelector('.stock-2000').textContent,/KIT · não pede ao 2000/);
 assert.equal(row('A-1').querySelector('.part-kit').getAttribute('aria-pressed'),'true');
 // Remover: a peça some da conferência e vai para Peças removidas
 await act(async()=>{row('B-1').querySelector('.part-remove').click();});
 await ui.settle(()=>!row('B-1')&&ui.container.querySelector('.removed-parts'));
 assert.deepEqual(posts[1],{id:source.id,material:'B-1',removed:true});
 assert.match(ui.container.querySelector('.removed-parts summary').textContent,/Peças removidas desta BOM \(1\)/);
 assert.match(ui.container.querySelector('.removed-parts li').textContent,/B-1.*Peça B.*1 linha\(s\) fora da conferência/);
 assert.equal(chip('transfer_2000'),'0');
 // Restaurar volta a peça
 await act(async()=>{ui.container.querySelector('.removed-parts li button').click();});
 await ui.settle(()=>row('B-1')&&!ui.container.querySelector('.removed-parts'));
 assert.deepEqual(posts[2],{id:source.id,material:'B-1',removed:false});
 assert.equal(chip('transfer_2000'),'1');
 ui.assertHealthy();
});

test('CHECK BOMS: replicar a observação do material "até a OP" escolhida, tirando as que não vão',async t=>{
 const sent=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=ana',respond(url,init){
  if(url.pathname==='/api/session')return Response.json({role:'analyst',via:'password',mode:'open',adminConfigured:true,canWriteAna:true});
  if(url.pathname==='/api/ana-source')return visualAnaSource(url);
  if(url.pathname==='/api/ana-notes'){
   if(init?.method==='POST'){const body=JSON.parse(init.body);sent.push(body);return Response.json({note:{...body,seq:sent.length,created_at:'2026-10-13T21:00:00Z',author_role:'analyst'},replicated:(body.replicate||[]).length,canWrite:true});}
   return Response.json({notes:[],revision:0,canWrite:true,nextBefore:null});
  }
  return apiResponse(url);
 }});
 await ui.click('.ana-actions button','Atualizar conferência');await ui.settle(()=>ui.container.querySelector('.ana-charts'));
 await selectNoteOrder(ui,'2315');await ui.settle(()=>ui.container.querySelector('#ana-note-text'));
 await ui.click('.ana-add-note','Anotar material');await ui.settle(()=>ui.container.querySelector('.ana-replicate'));
 const boxes=()=>[...ui.container.querySelectorAll('.ana-replicate-list input')];
 const ops=()=>[...ui.container.querySelectorAll('.ana-replicate-list li')].map(li=>li.querySelector('b').textContent);
 assert.deepEqual(ops(),['OP 2316','OP 2317'],'só as OPs que têm este material');
 assert.match(ui.container.querySelector('.ana-replicate-list').textContent,/OP 2316.*0 · Sem diferenças.*OP 2317.*— · Base incompleta/,'cada OP mostra a diferença e a situação do material');
 // "Até a OP 2317": marca 2316 e 2317; depois tira a 2317
 const until=ui.container.querySelector('[aria-label="Replicar até a OP"]');
 await act(async()=>{until.value='2317';until.dispatchEvent(new Event('change',{bubbles:true}));});
 assert.deepEqual(boxes().map(box=>box.checked),[true,true]);
 await act(async()=>{boxes()[1].click();});
 assert.deepEqual(boxes().map(box=>box.checked),[true,false]);
 assert.match(ui.container.querySelector('.ana-replicate-note').textContent,/vai para esta OP e para mais 1 OP/);
 await typeAnaNote(ui,'Item novo adicionado na revisão da BOM.');
 await ui.click('.ana-notes form button','Salvar observação');
 await ui.settle(()=>sent.length===1&&ui.container.querySelector('.ana-note-saved'));
 assert.equal(sent[0].op,'2315');assert.equal(sent[0].material,'12943277-00');
 assert.deepEqual(sent[0].replicate.map(item=>item.op),['2316']);
 assert.match(sent[0].replicate[0].id,/^[0-9a-f-]{36}$/);
 assert.match(ui.container.querySelector('.ana-note-saved').textContent,/salva nesta OP e replicada em 1 OP/);
 assert.deepEqual(boxes().map(box=>box.checked),[false,false],'depois de salvar, a seleção limpa');
 ui.assertHealthy();
});


test('sessão de ADM que terminou com a aba aberta avisa para entrar de novo',async t=>{
 let sessions=0;
 const ui=await mount(t,{url:'https://portal.test/?modulo=consumo',respond(url){
  if(url.pathname==='/api/session'){sessions++;return Response.json(sessions===1?{role:'admin',via:'password',mode:'open',adminConfigured:true,canWriteAna:true}:{role:'viewer',via:'open',mode:'open',adminConfigured:true});}
  return apiResponse(url);
 }});
 await ui.settle(()=>/ADM/.test(ui.container.querySelector('.role-badge')?.textContent||''));
 assert.equal(ui.container.querySelector('.session-bar'),null,'sem aviso enquanto a sessão vale');
 // Voltar para a aba no dia seguinte: o servidor já trata como Consulta.
 await act(async()=>{window.dispatchEvent(new window.Event('focus'));});
 await ui.settle(()=>ui.container.querySelector('.session-bar'));
 assert.match(ui.container.querySelector('.session-bar').textContent,/Sua sessão de ADM terminou/);
 assert.ok([...ui.container.querySelectorAll('.session-bar button')].some(button=>button.textContent==='Entrar de novo'));
 ui.assertHealthy();
});

test('aba BOM × VIN (no lugar do DOSSIÊ): vínculo explícito, datas da linha, filtros e Excel',async t=>{
 const x=require('xlsx');let downloaded=null,cooisReads=0;
 excelDownloadHandler=(book,name)=>{downloaded={rows:x.utils.sheet_to_json(book.Sheets['OP x VIN'],{header:1,defval:''}),name};};t.after(()=>{excelDownloadHandler=null;});
 const boms=[
  {id:'consumo:vin-1363',name:'BC22S02',revision:'BOM 1363',version:'v1',ops:['19000090357','19000003057','19000003078','19000090415']},
  {id:'consumo:vin-1447',name:'BC12',revision:'1447',version:'v1',ops:['19000004001','19000004002','19000004003']},
 ];
 // [seq, vin, modelo, lote, linha, entrada, saída por turno, OP SAP?, saída com hora?]
 const rows=[
  [3,'TESTE0000000003','BC22LE','DWB1363','1','2026-10-07T04:30','2026-10-08'],
  [1,'TESTE0000000001','BC22LE','DWB1363','1','2026-10-06T15:30','2026-10-07','19000003057','2026-10-08T00:00'],
  [2,'TESTE0000000002','BC22LE','DWB1363','1','2026-10-06T22:30','','19000003078'],
  [4,'TESTE0000000004','BC22LE','DWB1363','2','',''],
  [5,'TESTE0000000005','BC12LE','DWB1447','1','2026-10-16T00:30','','19000004001'],
 ];
 const ui=await mount(t,{storage:{'wbyd:vin-forecast':'off'},url:'https://portal.test/?modulo=vin&bom=consumo%3Avin-1363',respond(url){
  if(url.pathname==='/api/session')return Response.json({role:'admin',via:'password',mode:'open',adminConfigured:true,canWriteAna:true});
  if(url.pathname==='/api/data'&&!url.searchParams.get('id'))return Response.json(boms);
  if(url.pathname==='/api/chassis')return Response.json({canImport:true,control:{fileName:'Controle_teste.xlsx',importedAt:'2026-10-20T11:00:00Z',total:rows.length,rows}});
  if(url.pathname==='/api/op-status')return Response.json({statuses:url.searchParams.get('id')==='consumo:vin-1363'?{'19000003057':{status:'complete',updatedAt:''}}:{},revision:1,canEdit:true});
  if(url.pathname==='/api/coois'){
   if(++cooisReads===1)return Response.json({error:'COOIS indisponível'},{status:502});
   return gviz(['Ordem','Material','Texto breve material'],boms.flatMap((b,i)=>b.ops.map(op=>[
    Number(op),op==='19000090415'?'19990002-00':'19990001-00',
    'CHASSIS '+(op==='19000090415'?'BC10S01':i?'BC12S02':'BC22S02'),
   ])));
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.textContent.includes('Não foi possível ler a COOIS'));
 assert.ok([...ui.container.querySelectorAll('.bom-vin-table tbody button')].every(button=>button.disabled));
 await ui.click('.bom-vin-actions button','Atualizar COOIS');
 await ui.settle(()=>cooisReads>=2&&ui.container.querySelectorAll('.bom-vin-table tbody tr').length===6);
 assert.equal(ui.container.querySelector('h1').textContent,'BOM × VIN');
 const tabs=[...ui.container.querySelectorAll('.main-nav [role=tab]')].map(tab=>tab.textContent);
 assert.ok(tabs.includes('BOM × VIN')&&!tabs.includes('DOSSIÊ'),tabs.join(' | '));
 assert.equal(ui.container.querySelector('.main-nav [data-state=active]').textContent,'BOM × VIN');
 const table=()=>[...ui.container.querySelectorAll('.bom-vin-table tbody tr')].map(row=>[...row.cells].map(cell=>cell.textContent));
 assert.deepEqual([...ui.container.querySelectorAll('.bom-vin-table th')].slice(0,9).map(cell=>cell.textContent),['Nº','VIN (chassi)','Modelo','Ordem de produção','Linha','Entrada na linha','Saída (data e hora)','Saída por turno','OP SAP']);
 assert.deepEqual(table()[0].slice(0,9),['1','TESTE0000000001','BC22LECOOIS: BC22S02','DWB1363','1','06/10/2026 15:30','08/10/2026 00:00','07/10/2026','19000003057']);
 assert.deepEqual(table().map(row=>[row[1],row[8],row[9],row[10]]),[
  ['TESTE0000000001','19000003057','Saiu da linha em 07/10/2026','Concluída'],
  ['TESTE0000000002','19000003078','Na linha desde 06/10/2026 22:30','Não iniciada'],
  ['TESTE0000000003','—','Saiu da linha em 08/10/2026','Chassi sem OP nesta BOM'],
  ['TESTE0000000004','—','Ainda não entrou na linha','Chassi sem OP nesta BOM'],
  ['—','19000090357','Vínculo OP × VIN a confirmar','Não iniciada'],
  ['—','19000090415','Modelo da OP incompatível com a BOM','Não iniciada'],
 ]);
 const totals=[...ui.container.querySelectorAll('.bom-vin-totals article')].map(card=>card.querySelector('strong').textContent);
 assert.deepEqual(totals,['4','2','1','1','2']);
 assert.match(ui.container.textContent,/O lote DWB1363 tem 4 chassis e a BOM tem 4 OPs/);
 assert.match(ui.container.querySelector('.bom-vin-source').textContent,/Controle_teste\.xlsx/);
 const change=async(selector,value)=>{const field=ui.container.querySelector(selector);await act(async()=>{const set=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set;set.call(field,value);field.dispatchEvent(new window.Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));});};
 await change('select[aria-label="Situação na linha"]','out');
 assert.deepEqual(table().map(row=>row[8]),['19000003057','—']);
 await change('select[aria-label="Situação na linha"]','review');
 assert.deepEqual(table().map(row=>row[8]),['19000090357','19000090415']);
 assert.ok([...ui.container.querySelectorAll('.bom-vin-table tbody button')].every(button=>button.disabled));
 await change('select[aria-label="Situação na linha"]','all');
 await change('input[aria-label="Buscar OP ou VIN"]','0000000002');
 assert.deepEqual(table().map(row=>row[8]),['19000003078']);
 await change('input[aria-label="Buscar OP ou VIN"]','');
 await ui.click('.bom-vin-actions button','Baixar Excel (OP × VIN)');
 await ui.settle(()=>downloaded);
 assert.equal(downloaded.name,'OP x VIN - BC22S02 BOM 1363.xlsx');
 const header=downloaded.rows.findIndex(row=>row[0]==='Nº');
 assert.deepEqual(downloaded.rows[header+1].slice(0,9),[1,'TESTE0000000001','BC22LE','DWB1363','1','06/10/2026 15:30','08/10/2026 00:00','07/10/2026','19000003057']);
 assert.deepEqual(downloaded.rows.find(row=>row[8]==='19000090357').slice(6,10),['','','19000090357','Vínculo OP × VIN a confirmar']);
 assert.deepEqual(downloaded.rows.find(row=>row[8]==='19000090415').slice(1,3),['—','BC10S01']);
 // Outra BOM: o lote DWB1447 tem 1 chassi para 3 OPs.
 await change('select[aria-label="BOM do BOM × VIN"]','consumo:vin-1447');
 await ui.settle(()=>/2 OP\(s\) sem vínculo localizado/.test(ui.container.textContent)&&table()[0]?.[1]==='TESTE0000000005');
 assert.deepEqual(table().map(row=>[row[8],row[1]]),[['19000004001','TESTE0000000005'],['19000004002','—'],['19000004003','—']]);
 ui.assertHealthy();
});

test('BOM × VIN: BC12S01 1587 une somente os chassis com a mesma data e exporta os mesmos pares',async t=>{
 let exported;
 excelDownloadHandler=book=>{exported=xlsx.utils.sheet_to_json(book.Sheets['OP x VIN'],{header:1,defval:''});};
 t.after(()=>{excelDownloadHandler=null;});
 const ops=[...Array.from({length:6},(_,i)=>String(19000003601+i)),...Array.from({length:54},(_,i)=>String(19000004031+i)),...Array.from({length:36},(_,i)=>String(19000004181+i))];
 const metadata={id:'consumo:bc12-1587',name:'BC12S02',revision:'BOM 1587',version:'v1',ops};
 const rows=Array.from({length:13},(_,i)=>[1208+i,`TESTE00000000${1208+i}`,'BC12LE','DWB1587','1','2026-11-05T19:00',i<8?'2026-11-11':'']);
 const ui=await mount(t,{url:'https://portal.test/?modulo=vin&bom=consumo%3Abc12-1587',respond(url){
  if(url.pathname==='/api/data')return Response.json(url.searchParams.get('id')?{...bom,...metadata}: [metadata]);
  if(url.pathname==='/api/chassis')return Response.json({canImport:false,control:{fileName:'Controle_teste.xlsx',importedAt:'2026-11-12T17:09:00Z',total:rows.length,rows}});
  if(url.pathname==='/api/coois')return gviz(['Ordem','Material','Texto breve material','Data de conclusão base'],ops.map(op=>[op,'19990001-00','CHASSIS ELECTRIC BUS BC12S01',Number(op)>=19000004031&&Number(op)<=19000004043?(Number(op)<=19000004038?'2026-11-11':'2026-11-12'):'']));
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelectorAll('.bom-vin-table tbody tr').length===101);
 assert.deepEqual([...ui.container.querySelectorAll('.bom-vin-totals strong')].map(e=>e.textContent),['96','8','8','5','88']);
 assert.match(ui.container.querySelector('.warehouse-heading').textContent,/data de conclusão da OP.*Riese/);
 const linked=[...ui.container.querySelectorAll('.bom-vin-table tbody tr')].filter(row=>row.cells[1].textContent!=='—'&&row.cells[8].querySelector('b').textContent!=='—');
 assert.equal(linked.length,8);
 assert.deepEqual(linked.map(row=>[row.cells[8].querySelector('b').textContent,row.cells[1].textContent]),rows.slice(0,8).map((row,i)=>[String(19000004031+i),row[1]]));
 await ui.click('.bom-vin-actions button','Baixar Excel (OP × VIN)');
 await ui.settle(()=>exported);
 assert.equal(exported.find(row=>row[8]==='19000004043')[1],'—');
 assert.equal(exported.find(row=>row[8]==='19000004181')[1],'—');
 ui.assertHealthy();
});

test('etiquetas de chassi: COOIS preenche PN por OP, seleção segue filtro e troca de BOM',async t=>{
 const boms=[
  {id:'consumo:etiqueta-1363',name:'BC22S02',revision:'BOM 1363',version:'v1',ops:['19000090001','19000090002']},
  {id:'consumo:etiqueta-1447',name:'BC12',revision:'BOM 1447',version:'v1',ops:['19000090003']},
 ];
 const rows=[
  [1,'99L4T84T9V9001010','BC22S02','DWB1363','1','2026-10-01','','19000090001'],
  [2,'99L4T84T9V9001011','BC22S02','DWB1363','1','2026-10-02','','19000090002'],
  [3,'99L4T84T9V9001012','BC12','DWB1447','1','2026-10-03','','19000090003'],
 ];
 const ui=await mount(t,{url:'https://portal.test/?modulo=vin&bom=consumo%3Aetiqueta-1363',respond(url){
  if(url.pathname==='/api/data'&&!url.searchParams.get('id'))return Response.json(boms);
  if(url.pathname==='/api/chassis')return Response.json({canImport:false,control:{fileName:'Controle_ficticio.xlsx',importedAt:'2026-10-20T11:00:00Z',total:3,rows}});
  if(url.pathname==='/api/chassis-labels')return Response.json({canEdit:false,setting:null});
  if(url.pathname==='/api/coois')return gviz(['Ordem','Material','Texto breve material'],[['19000090001','19000001-00','CHASSIS BC22S02'],['19000090002','19000002-00','CHASSIS BC22S02'],['19000090003','19000003-00','CHASSIS BC12S02']]);
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelectorAll('.bom-vin-table tbody tr').length===2);
 await ui.click('button[aria-label="Etiqueta do VIN 99L4T84T9V9001010"]');
 await ui.settle(()=>ui.container.querySelector('.chassis-label-preview'));
 assert.match(ui.container.querySelector('.chassis-label-preview').textContent,/19000001-00/);
 assert.match(ui.container.querySelector('.chassis-label-preview').textContent,/99L4T84T9V9001010/);
 const barcode=()=>ui.container.querySelector('.chassis-vin-barcode');
 assert.equal(barcode().dataset.vin,'99L4T84T9V9001010');assert.equal(barcode().dataset.format,'CODE128');
 assert.ok(barcode().querySelectorAll('rect').length>30,'Prévia contém barras vetoriais, além do VIN legível');
 const originalBars=barcode().innerHTML;
 assert.equal(ui.container.querySelector('.chassis-label-print-actions button').disabled,false);
 assert.equal(ui.container.querySelector('input[aria-label="Part number do chassi"]').disabled,false);
 assert.equal(ui.container.querySelector('input[aria-label="Part number padrão da BOM"]').disabled,true);
 const pnField=ui.container.querySelector('input[aria-label="Part number do chassi"]');
 await act(async()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(pnField),'value').set.call(pnField,'19009999-00');pnField.dispatchEvent(new window.Event('input',{bubbles:true}));});
 assert.match(ui.container.querySelector('.chassis-label-preview').textContent,/19009999-00/);
 assert.doesNotMatch(ui.container.querySelector('.chassis-label-preview').textContent,/19000001-00/);
 assert.equal(barcode().innerHTML,originalBars,'Editar P.N. não altera o VIN codificado');
 await ui.click('input[aria-label="Selecionar todos os VINs válidos do filtro"]');
 assert.match(ui.container.querySelector('.chassis-label-selection>p').textContent,/2 VIN/);
 await ui.click('input[aria-label="Selecionar VIN 99L4T84T9V9001011"]');
 assert.match(ui.container.querySelector('.chassis-label-preview').textContent,/19000002-00/);
 assert.equal(barcode().dataset.vin,'99L4T84T9V9001011');assert.notEqual(barcode().innerHTML,originalBars,'Trocar VIN atualiza as barras');
 const change=async(selector,value)=>{const field=ui.container.querySelector(selector);await act(async()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);field.dispatchEvent(new window.Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));});};
 await change('input[aria-label="Buscar OP ou VIN"]','1011');
 assert.match(ui.container.querySelector('.chassis-label-selection>p').textContent,/0 VIN/);
 assert.equal(ui.container.querySelector('.chassis-label-print-actions button').disabled,true);
 await change('input[aria-label="Buscar OP ou VIN"]','');
 await change('select[aria-label="BOM do BOM × VIN"]','consumo:etiqueta-1447');
 await ui.settle(()=>/19000003-00/.test(ui.container.querySelector('.chassis-label-preview')?.textContent||''));
 assert.match(ui.container.querySelector('.chassis-label-preview').textContent,/BC12S02/);
 assert.match(ui.container.querySelector('.chassis-label-preview').textContent,/BOM 1447/);
 assert.equal(barcode().dataset.vin,'99L4T84T9V9001012');
 assert.doesNotMatch(ui.container.querySelector('.chassis-label-preview').textContent,/19000001-00|19000002-00/);
 ui.assertHealthy();
});

test('etiquetas de chassi: P.N. pode ser preenchido e aplicado aos selecionados sem alterar o cadastro',async t=>{
 const b={id:'consumo:etiqueta-manual-1268',name:'BC22X',revision:'BOM 1268',version:'v1',ops:['19000090101','19000090102']};
 const rows=[[1,'99L4T84T9V9001010','BC22X','DWB1268','1','2026-10-01','','19000090101'],[2,'99L4T84T9V9001011','BC22X','DWB1268','1','2026-10-02','','19000090102']];
 let writes=0;
 const ui=await mount(t,{url:'https://portal.test/?modulo=vin&bom=consumo%3Aetiqueta-manual-1268',respond(url,init){
  if(init?.method==='POST')writes++;
  if(url.pathname==='/api/data'&&!url.searchParams.get('id'))return Response.json([b]);
  if(url.pathname==='/api/chassis')return Response.json({canImport:false,control:{fileName:'Ficticio.xlsx',importedAt:'2026-10-20T11:00:00Z',total:2,rows}});
  if(url.pathname==='/api/chassis-labels')return Response.json({canEdit:false,setting:null});
  if(url.pathname==='/api/coois')return gviz(['Ordem','Texto breve material'],b.ops.map(op=>[op,'CHASSIS BC22X']));
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelectorAll('.bom-vin-table tbody tr').length===2);
 await ui.click('button[aria-label="Etiqueta do VIN 99L4T84T9V9001010"]');
 await ui.settle(()=>ui.container.querySelector('input[aria-label="Part number do chassi"]'));
 const print=()=>ui.container.querySelector('.chassis-label-print-actions button');
 assert.equal(print().disabled,true);
 const field=ui.container.querySelector('input[aria-label="Part number do chassi"]');
 await act(async()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,'1900999900');field.dispatchEvent(new window.Event('input',{bubbles:true}));});
 assert.equal(field.value,'19009999-00');
 assert.equal(print().disabled,false);
 await ui.click('input[aria-label="Selecionar todos os VINs válidos do filtro"]');
 assert.equal(print().disabled,true,'o outro VIN ainda não tem código');
 await ui.click('.chassis-label-editor-actions button','Aplicar aos 2 selecionados');
 assert.equal(print().disabled,false);
 await ui.click('input[aria-label="Selecionar VIN 99L4T84T9V9001011"]');
 assert.equal(ui.container.querySelector('input[aria-label="Part number do chassi"]').value,'19009999-00','correção também pertence ao segundo VIN');
 await ui.click('.chassis-label-editor-actions button','Usar automático');
 assert.equal(ui.container.querySelector('input[aria-label="Part number do chassi"]').value,'');
 await ui.click('input[aria-label="Selecionar VIN 99L4T84T9V9001011"]');
 assert.equal(print().disabled,true,'sem código automático, o VIN restaurado precisa ser preenchido');
 assert.equal(writes,0,'edição da impressão não altera cadastro nem fontes SAP');
 ui.assertHealthy();
});





test('BC22 usa apenas 7001 na BOM por OP e no resumo Warehouse',async t=>{
 const source={...bom,name:'BC22S02',ops:[bom.ops[0]],rows:[{...bom.rows[0],required:3,consumption:{[bom.ops[0]]:0}}]};
 const ui=await mount(t,{respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&id?.startsWith('consumo:'))return gviz(['Material','Ordem','Quantidade','Tipo de movimento','Centro','Depósito'],[['001-A',bom.ops[0],-1,261,'BR02',7001]]);
  if(url.pathname==='/api/automatic'&&id==='7001')return gviz(['Material','UM básica','Centro','Depósito','Utilização livre'],[['001-A','PCS','BR02',7001,1],['001-A','PCS','BR02',7000,999]]);
  if(url.pathname==='/api/automatic'&&id==='2000')return gviz(['Material','UM básica','Centro','Depósito','Utilização livre'],[['001-A','PCS','BR02',2000,10]]);
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.settle(()=>ui.container.querySelector('.op-select'));await ui.click('.op-select');
 await ui.settle(()=>[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].some(row=>row.textContent.includes('transferência de 1 PCS do 2000 para o 7001')));
 const row=[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(row=>row.querySelector('.code')?.textContent==='001-A');
 assert.match(ui.container.querySelector('.shortage-scroll thead').textContent,/7001 · Produção/);
 assert.match(row.querySelector('.stock-7000').textContent,/^1 PCS/);
 assert.match(row.querySelector('.shortage-action').textContent,/2000 para o 7001/);
 assert.equal(ui.requests.some(url=>url==='/api/automatic?id=7000'),false);
 assert.equal(ui.container.querySelector('.main-nav [value="7001"]')?.textContent||[...ui.container.querySelectorAll('.main-nav [role="tab"]')].find(tab=>tab.textContent==='7001')?.textContent,'7001');
 await ui.click('.main-nav [role="tab"]','Warehouse');await ui.settle(()=>ui.container.querySelector('.warehouse-panel'));
 const shared=[...ui.container.querySelectorAll('.warehouse-table tbody tr')].find(row=>row.querySelector('.code')?.textContent==='001-A');
 assert.match(ui.container.querySelector('.warehouse-table thead').textContent,/Saldo 7001/);
 assert.match(shared.querySelector('.warehouse-request').textContent,/1PCS/);ui.assertHealthy();
});

test('BC22 sem leitura 7001 mostra saldo desconhecido e não usa 7000',async t=>{
 const source={...bom,name:'BC22S02',ops:[bom.ops[0]],rows:[{...bom.rows[0],required:4}]};
 const ui=await mount(t,{respond(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/data'&&id?.startsWith('consumo:'))return Response.json(source);
  if(url.pathname==='/api/automatic'&&id==='7001')return Response.json({error:'Aba 7001 ainda não preenchida'},{status:422});
  return apiResponse(url);
 }});
 await ui.click('button[aria-label="Atualizar dados"]');await ui.click('.main-nav [role="tab"]','BOM × OP');
 await ui.settle(()=>ui.container.querySelector('.op-select'));await ui.click('.op-select');
 await ui.settle(()=>ui.container.textContent.includes('Saldo 7001 não confirmado'));
 const row=[...ui.container.querySelectorAll('.shortage-scroll tbody tr')].find(row=>row.querySelector('.code')?.textContent==='001-A');
 assert.match(row.querySelector('.stock-7000').textContent,/^— PCS/);
 assert.equal(ui.requests.some(url=>url==='/api/automatic?id=7000'),false);ui.assertHealthy();
});

test('Atualizar saldos: administrador abre a central SAP sem emitir credenciais automaticamente',async t=>{
 const posted=[];
 const ui=await mount(t,{url:'https://portal.test/?modulo=7001',respond(url,options){
  if(url.pathname==='/api/session')return Response.json({role:'admin',via:'password'});
  if(url.pathname==='/api/stock-updater'){
   if(options?.method==='POST'){posted.push(JSON.parse(options.body));return Response.json({code:'a'.repeat(64),expiresAt:'2026-11-04T18:00:00Z'});}
   return Response.json({connected:false,agentExpiresAt:null,lastSeen:null,job:null});
  }
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.stock-updater-open'));
 await ui.click('.stock-updater-open');await ui.settle(()=>ui.container.querySelector('.sap-updater'));
 assert.match(ui.container.querySelector('.sap-updater-depot.selected').textContent,/7001/);
 assert.equal(ui.container.querySelector('.stats'),null,'The SAP center does not render a depot summary');
 for(const label of ['Consumo · MB51','Saldos · MB52','Atualizar tudo','OPs do BOM × OP','Arquivos exportados'])assert.ok(ui.container.textContent.includes(label));
 await ui.click('.sap-updater-status button','Conectar Windows');
 assert.equal(ui.container.querySelector('.sap-updater-download').getAttribute('href'),'/api/stock-updater/connector');
 assert.deepEqual(posted,[],'Opening the page or setup must not issue credentials or queue jobs');
 await ui.click('.sap-updater-setup button','Gerar código de conexão');
 await ui.settle(()=>ui.container.querySelector('.sap-updater-code input'));
 assert.deepEqual(posted,[{action:'pair-code'}]);assert.equal(ui.container.querySelector('.sap-updater-code input').value,'a'.repeat(64));ui.assertHealthy();

});

test('Atualizar saldos: consulta não vê controle que possa solicitar SAP ou emitir conexão',async t=>{
 const ui=await mount(t,{url:'https://portal.test/?modulo=7000'});await ui.settle(()=>ui.container.querySelector('.context-bar'));
 assert.equal(ui.container.querySelector('.stock-updater-open'),null);assert.equal(ui.requests.some(url=>url.startsWith('/api/stock-updater')),false);ui.assertHealthy();
});

test('Atualizar saldos: escolhe o depósito na central e volta ao saldo gravado',async t=>{
 const originalInterval=global.setInterval;t.mock.method(global,'setInterval',(callback,ms,...args)=>originalInterval(callback,ms===4000?15:ms,...args));
 let queued=false,complete=false,startBody=null;
 const ui=await mount(t,{url:'https://portal.test/?modulo=7001',respond(url,options){
  const id=url.searchParams.get('id');
  if(url.pathname==='/api/session')return Response.json({role:'admin',via:'password'});
  if(url.pathname==='/api/stock-updater'){
   if(options?.method==='POST'){startBody=JSON.parse(options.body);queued=true;return Response.json({connected:true,agentExpiresAt:null,lastSeen:null,job:{id:'test-job',depot:'7001',status:'queued',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),message:'Aguardando Windows'}});}
   if(queued){complete=true;return Response.json({connected:true,agentExpiresAt:null,lastSeen:null,job:{id:'test-job',depot:'7001',status:'complete',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),message:'1 material atualizado',rows:1}});}
   return Response.json({connected:true,agentExpiresAt:null,lastSeen:null,job:null});
  }
  if(url.pathname==='/api/data'&&id==='7001'&&complete)return Response.json({...stock('7001'),stockOrigin:'sap-agent',source:'SAP MB52',updatedAt:'2026-11-04T17:00:00Z',rows:[{...stock('7001').rows[0],quantity:37}]});
  return apiResponse(url);
 }});
 await ui.settle(()=>ui.container.querySelector('.stock-updater-open'));await ui.click('.stock-updater-open');
 await ui.settle(()=>ui.container.querySelector('button[aria-label="Atualizar depósito 7001"]:enabled'));
 assert.equal(startBody,null);
 await ui.click('button[aria-label="Atualizar depósito 7001"]');
 await ui.settle(()=>ui.container.querySelector('.sap-updater-progress.complete'));
 assert.deepEqual(startBody,{action:'start',depot:'7001'});
 await ui.click('.main-nav [role="tab"]','7001');
 await ui.settle(()=>ui.container.querySelector('.stats .featured strong')?.textContent==='1');
 assert.match(ui.container.querySelector('.context-note').textContent,/Saldos consultados no SAP/);assert.match(ui.container.textContent,/37/);ui.assertHealthy();
});



test('BOM × VIN: o histórico sem versão não esconde o vínculo e outras versões ficam acessíveis', async t=>{
 const ops=['19000096001','19000096002','19000096003','19000096004'];
 const meta={...bom,id:'consumo:vin-review',name:'BC12S01',revision:'BOM 1587',ops};
 const rows=[1,2].map(i=>[i,'TESTE000000000'+i,'BC12LE','DWB1587','1','2026-11-01','2026-11-0'+(i+1)]);
 const source=ops.map((op,i)=>[op,'BC12S01',i===0?'2026-11-02':'2026-11-03',i===3?1588:1587]);
 const ui=await mount(t,{storage:{'wbyd:vin-forecast':'off'},url:'https://portal.test/?modulo=vin&bom=consumo%3Avin-review',respond(url){
  if(url.pathname==='/api/data')return Response.json(url.searchParams.get('id')?meta:[meta]);
  if(url.pathname==='/api/chassis')return Response.json({canImport:false,control:{fileName:'Teste.xlsx',importedAt:'2026-11-12T17:09:00Z',total:2,rows}});
  if(url.pathname==='/api/coois')return gviz(['Ordem','Texto breve material','Data de conclusão base','Versão de produção'],[[ops[0],'BC12S01','2026-11-01',''],...source]);
  return apiResponse(url);
 }});
 const table=()=>ui.container.querySelector('.bom-vin-table tbody')?.textContent;
 await ui.settle(()=>table()?.includes(ops[0]));
 assert.deepEqual([...ui.container.querySelectorAll('.bom-vin-totals strong')].map(el=>el.textContent),['3','1','1','0','2']);
 assert.ok(!table().includes(ops[3]));
 await ui.click('.vin-review-tools button','Outras versões 1');
 assert.match(table(),/1588/);
 assert.ok(!table().includes(ops[0]));
 await ui.click('.vin-review-tools button','Conferir por dia 2');
 assert.match(table(),/2 OPs · 1 chassi livre/);
 await ui.click('.vin-focus-toggle','Focar na tabela');
 assert.ok(ui.container.querySelector('.bom-vin.vin-focus'));
 await ui.click('.vin-focus-toggle','Mostrar resumo');
 assert.ok(!ui.container.querySelector('.bom-vin.vin-focus'));
 assert.ok(!table().includes(ops[3]));
 assert.equal(ui.container.querySelector('.vin-inspect'),null);
 await ui.click('.bom-vin-filters button','Todas as colunas');
 assert.equal(ui.container.querySelector('.vin-compact'),null);
 ui.assertHealthy();
});
