import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applySapPlan,parseSapPlan,planningMaterialKey} from '../lib/sap-planning.ts';
import {applyBomQuantity} from '../lib/bom-quantity.ts';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {shortageReport,markOkRows} from '../lib/shortages.ts';
import {manualCheckKey} from '../lib/warehouse.ts';
import {readConsumptionMany,clearAutomaticCache,readAnaBomConsumption,readAutomatic} from '../lib/automatic-client.ts';
import {projectDemand} from '../lib/stock-projects.ts';
import type {Dataset,Row} from '../lib/materials.ts';

const one='19000004034',two='19000004035',three='19000004036';
const base:Dataset={id:'consumo:regression',name:'BC12S01',revision:'1587',source:'BOM SAP',ops:[one,two],rows:[
 {id:'1',material:'11242550-00',description:'Tirreno',unit:'KG',classification:'C',required:15},
 {id:'2',material:'19996884-00',description:'Placa',unit:'PCS',classification:'C',required:15}
]};
const zpp=(op:string,material:string,qty:any,unit='KG'):Row=>({Ordem:op,Material:material,'BOM QTY':qty,Unidade:unit,Descrição:material});
const move=(op:string,material:string,qty:number,unit='KG'):Row=>({Ordem:op,Material:material,Quantidade:-qty,'Tipo de movimento':261,Centro:'BR02','UM básica':unit,Depósito:'7000'});
const plan=(rows:Row[],bom=base)=>applySapPlan(bom,parseSapPlan(rows,'2026-11-16T10:00:00Z'));
const joined=(data:Dataset,movements:Row[])=>({...data,...joinExcelMB51(data.rows,data.ops!,movements)});

test('previsão por OP: Tirreno 8 e 15, tubo 18 ausente do cadastro e placas 1 em vez de 15',()=>{
 const source=plan([zpp(one,'11242550-00',8),zpp(two,'11242550-00',15),zpp(one,'12048739-00',18,'M'),zpp(one,'19996884-00',1,'PCS')]);
 const data=joined(source,[move(one,'11242550-00',0),move(two,'11242550-00',1)]);
 const report=shortageReport(data,null,null);
 const pending=(op:string,material:string)=>report.allRows.find(row=>row.op===op&&row.material===material);
 assert.equal(pending(one,'11242550-00')?.required,8);
 assert.equal(pending(two,'11242550-00')?.required,15);
 assert.equal(pending(one,'12048739-00')?.pending,18);
 assert.equal(pending(one,'19996884-00')?.required,1);
 assert.equal(pending(two,'19996884-00'),undefined,'um material fora da previsão real não gera falta na outra OP');
 assert.equal(source.sapPlanning?.addedPairs,1);assert.equal(source.sapPlanning?.quantityDifferences,2);
 assert.equal(base.rows[0].required,15,'não altera o cadastro persistido');
});

test('atualizar novamente preserva a BOM original e as correções manuais como evidência',()=>{
 const original={...base,rows:[{...base.rows[0],bomQuantityOverrides:{[one]:{quantity:20,changeId:'history'}}}]};
 const first=plan([zpp(one,'11242550-00',8),zpp(two,'11242550-00',15)],original);
 const next=plan([zpp(one,'11242550-00',8),zpp(two,'11242550-00',15)],first);
 assert.strictEqual(next.registeredBomRows,original.rows);
 const row=applyBomQuantity(next.rows[0],one);
 assert.equal(row.required,8);assert.equal(row.portalRequired,20);assert.equal(row.originalRequired,15);
 assert.equal(next.rows[0].bomQuantityOverrides[one].changeId,'history');
 assert.equal(next.sapPlanning?.quantityDifferences,first.sapPlanning?.quantityDifferences);
});

test('linhas de componente repetidas somam dentro da OP e não multiplicam pela BOM cadastrada',()=>{
 const b={...base,rows:[base.rows[0],{...base.rows[0],id:'duplicate'}],ops:[one]};
 const data=joined(plan([zpp(one,'11242550-00',2),zpp(one,'11242550-00',3)],b),[move(one,'11242550-00',1)]);
 const report=shortageReport(data,null,null);
 assert.equal(report.rows.length,1);assert.equal(report.rows[0].required,5);assert.equal(report.rows[0].consumed,1);assert.equal(report.rows[0].pending,4);
});

test('grupos nativos Pro. No. ignoram o produto final e não herdam OP através de separador',()=>{
 const parsed=parseSapPlan([
  {'Pro. No.':one,'SAP No.':'BUS','BOM QTY':0,'Planning QTY':1},
  {'Pro. No.':null,'SAP No.':'11242550-00','BOM QTY':8,Unit:'KG'},
  {'Pro. No.':null,'SAP No.':null,'BOM QTY':null},
  {'Pro. No.':null,'SAP No.':'12048739-00','BOM QTY':18,Unit:'M'}
 ],'now');
 assert.equal(parsed.productHeaders,1);assert.equal(parsed.orphanRows,1);
 assert.equal(parsed.orders.get(one)?.size,1);assert.equal(parsed.orders.get(one)?.get('1124255000')?.quantity,8);
});

test('somente a variante numérica de apresentação SAP é reconciliada sem destruir o código',()=>{
 assert.equal(planningMaterialKey('11242550-00'),planningMaterialKey('1124255000'));
 assert.notEqual(planningMaterialKey('A-1'),planningMaterialKey('A1'));
 assert.notEqual(planningMaterialKey('00123456-00'),planningMaterialKey('12345600'));
 const projected=plan([zpp(one,'1124255000',8),zpp(two,'11242550-00',15)]);
 assert.equal(projected.rows.length,1);assert.equal(projected.rows[0].material,'11242550-00');
});

test('OP ausente da ZPP009 e falha da fonte permanecem em conferência mesmo com consumo na MB51',()=>{
 for(const projected of [plan([zpp(one,'11242550-00',8)]),applySapPlan(base,null,'Fonte indisponível')]){
  const report=shortageReport(joined(projected,[move(one,'11242550-00',100),move(two,'11242550-00',100)]),null,null);
  assert.equal(report.completed.filter(row=>row.op===two).length,0);
  assert.ok(report.reviewRows.some(row=>row.op===two));
  for(const row of report.reviewRows){assert.equal(row.pending,null);assert.equal(row.request,null);}
 }
});

test('quantidade inválida, unidades incompatíveis e unidade MB51 ausente nunca viram atendido',()=>{
 const badPlans=[zpp(one,'11242550-00',null),zpp(one,'11242550-00',-8)];
 for(const component of badPlans){const report=shortageReport(joined(plan([component],{...base,ops:[one]}),[move(one,'11242550-00',100)]),null,null);assert.equal(report.completed.length,0);assert.equal(report.reviewRows.length,1);}
 const conflict=plan([zpp(one,'11242550-00',1,'KG'),zpp(one,'11242550-00',1,'L')],{...base,ops:[one]});
 assert.equal(shortageReport(joined(conflict,[move(one,'11242550-00',100)]),null,null).reviewRows.length,1);
 const noUnit=shortageReport(joined(plan([zpp(one,'11242550-00',1)],{...base,ops:[one]}),[move(one,'11242550-00',1,'')]),null,null);
 assert.equal(noUnit.completed.length,0);assert.match(noUnit.reviewRows[0].action,/UM básica/);
});

test('unidade ausente em outra OP não cria conflito no tubo confirmado de 18 M da 4034',()=>{
 const bom={...base,rows:[base.rows[0],{id:'manual-tube',material:'12048739-00',unit:'M',classification:'C',required:18,applicableOps:[one]}]};
 const source=plan([zpp(one,'12048739-00',18,''),zpp(two,'12048739-00',18,''),zpp(one,'11242550-00',8),zpp(two,'11242550-00',8)],bom);
 const report=shortageReport(joined(source,[move(one,'11242550-00',8),move(two,'11242550-00',8)]),null,null);
 const confirmed=report.allRows.find(row=>row.op===one&&row.material==='12048739-00');
 const incomplete=report.allRows.find(row=>row.op===two&&row.material==='12048739-00');
 assert.equal(confirmed?.unit,'M');assert.equal(confirmed?.pending,18);assert.equal(confirmed?.completion,'pending');
 assert.equal(incomplete?.pending,null);assert.equal(incomplete?.completion,'review');assert.equal(incomplete?.request,null);
});

test('SCRAP e OK da equipe não inventam consumo SAP nem apagam a falta real',()=>{
 const source=joined(plan([zpp(one,'11242550-00',3)],{...base,ops:[one]}),[move(one,'11242550-00',2)]);
 const report=shortageReport({...source,scrap:[{Material:'11242550-00',OP:one,Quantidade:1}]},null,null);
 assert.equal(report.completed.length,0);assert.equal(report.rows[0].pending,1);assert.equal(report.rows[0].consumedWithScrap,2);assert.equal(report.rows[0].scrapAdjustment,0);
 const marked=markOkRows(report,{[manualCheckKey(report.rows[0])]:true});
 assert.equal(marked.rows[0].pending,1);assert.equal(marked.completed.length,0);
 assert.equal(marked.rows[0].okMark,'manual');assert.equal(marked.rows[0].request,0);
});

test('projetos não injetam Tirreno fixo nem tratam uma leitura incompleta como demanda confirmada',()=>{
 const b={...base,ops:[one],rows:[{id:'tube',material:'12048739-00',unit:'M',classification:'C',required:18}]};
 const source=joined(plan([zpp(one,'12048739-00',18,'M')],b),[move(one,'12048739-00',10,'M')]);
 const report=shortageReport(source,null,null);
 const project:any={id:'bom',name:'BC12',revision:'1',role:'active',ops:[one],rows:source.rows,consumption:report.allRows,statuses:{},checks:{}};
 const actual=projectDemand(project);
 assert.equal(actual.demands.size,1);assert.equal([...actual.demands.values()][0].demand,8);
 const review=projectDemand({...project,consumption:report.allRows.map(row=>({...row,completion:'review',pending:null}))});
 assert.equal([...review.demands.values()][0].demand,null);assert.equal(review.summary.uncertainOps,1);
});

const gviz=(headers:string[],values:unknown[][])=>'google.visualization.Query.setResponse('+JSON.stringify({status:'ok',table:{cols:headers.map(label=>({label})),rows:values.map(row=>({c:row.map(v=>({v}))}))}})+');';

test('OP 4031: MB51 sem coluna UM fecha o que a ZPP009 colada ainda mostra 0; o que não tem MB51 segue pendente',()=>{
 const op='19000004031';
 const parts:[string,string,number,string][]=[
  ['16125192-00','Q1840620T1F70KHP1_PARAFUSO HEXAGONAL',79,'PCS'],
  ['18897312-00','ADESIVO BOTAO EXTINT 83X48',1,'PCS'],
  ['10188747-00','TIRA PLASTICA_MFT-18_KEEL',3,'M'],
  ['10297453-00','FLUI HIDRAUL TITAN ATF 4000',5,'L'],
  ['12048739-00','TUBO DE BORRACHA31,5×23,5',18,'M'],
  ['16125710-00','PARAFUSO DE FLANGE SEXTAVADO',53,'PCS'],
  ['10844307-00','TUBO DE ACO FLUD DIR 14MM',3,'KG'],
  ['12708365-00','TK-8125816_TUBO RIGIDO DE RESFRIAMENTO',2,'PCS'],
  ['12391682-00','K7U-8101663A_TUBO DE BORRACHA',2,'PCS'],
  ['13070463-00','CONECTOR COM RESFRIAMENTO LIQUIDO',2,'PCS'],
 ];
 const registered:Dataset={...base,ops:[op],rows:parts.filter(([material])=>material!=='12048739-00').map(([material,description,required,unit])=>({material,description,required,unit,classification:'C'}))};
 const native=[{'Pro. No.':op,'SAP No.':'BUS','BOM QTY':0,'Planning QTY':1,'Actual input of raw material':0},...parts.map(([material,description,required])=>({'Pro. No.':null,'SAP No.':material,'BOM QTY':required,Description:description,'Actual input of raw material':0}))];
 const projected=plan(native,registered);
 const movements=parts.filter(([material])=>!['18897312-00','12048739-00'].includes(material)).map(([material,,qty])=>({...move(op,material,qty,''),'Doc.material':'4901548698'}));
 const data=joined(projected,movements);
 const stock=(id:string,quantity:number):Dataset=>({id,name:id,source:'SAP MB52',revision:'',rows:parts.map(([material,description,,unit])=>({material,description,unit,center:'BR02',depot:id,quantity}))});
 const report=shortageReport(data,stock('7000',0),null,stock('2000',2000));
 const withoutMb51=['18897312-00','12048739-00'];
 assert.equal(report.rows.length,2);assert.equal(report.reviewRows.length,0);assert.equal(report.completed.length,8);
 for(const [material,,qty,unit] of parts){
  const pending=withoutMb51.includes(material);
  const row=(pending?report.rows:report.completed).find(row=>row.material===material)!;
  assert.ok(row,material);assert.equal(row.unit,unit);assert.equal(row.usesZppActual,true);
  if(pending){assert.equal(row.pending,qty);assert.equal(row.consumedWithScrap,0);assert.equal(row.request,qty);assert.match(row.consumptionSource,/ZPP009/);}
  else{assert.equal(row.pending,0);assert.equal(row.consumedWithScrap,qty);assert.equal(row.mb51AheadOfZpp,true);assert.match(row.consumptionSource,/MB51/);}
 }
 const screw=report.completed.find(row=>row.material==='16125192-00')!;
 assert.equal(screw.consumed,79);assert.equal(screw.zppConsumed,0);assert.equal(screw.sapSourceMismatch,true);
 assert.match(report.rows.find(row=>row.material==='12048739-00')!.sapUnitSource,/MB52.*BR02/);
 const sticker=report.rows.find(row=>row.material==='18897312-00')!;
 const marked=markOkRows(report,{[manualCheckKey(sticker)]:true});
 assert.equal(marked.rows.length,2);assert.equal(marked.rows.find(row=>row.material===sticker.material)!.okMark,'manual');
 assert.equal(registered.rows.length,9);assert.equal(registered.rows.some(row=>row.material==='12048739-00'),false);
});

test('consumo ZPP009 mantém sinal, soma por OP e não transforma campo vazio em zero ou fallback MB51',()=>{
 const native=(op:string,actual:unknown)=>({...zpp(op,'11242550-00',5),'Actual input of raw material':actual});
 const source=plan([native(one,'4-'),{...native(one,1),'BOM QTY':0},native(two,0)]);
 // MB51 abaixo da ZPP009 (ou sem unidade) não muda o consumo assinado da ZPP009.
 const report=shortageReport(joined(source,[move(one,'11242550-00',1),move(two,'11242550-00',0)]),null,null);
 const first=report.rows.find(row=>row.op===one)!;
 assert.equal(first.consumedWithScrap,3);assert.equal(first.pending,2);
 assert.equal(report.rows.find(row=>row.op===two)!.pending,5);
 for(const actual of [null,'',NaN]){
  const bad=shortageReport(joined(plan([native(one,actual)],{...base,ops:[one]}),[move(one,'11242550-00',5)]),null,null);
  assert.equal(bad.completed.length,0);assert.equal(bad.reviewRows.length,1);assert.equal(bad.reviewRows[0].pending,null);
 }
 const reversed=shortageReport(joined(plan([native(one,2)],{...base,ops:[one]}),[move(one,'11242550-00',5)]),null,null);
 assert.equal(reversed.reviewRows[0].consumedWithScrap,-2);assert.match(reversed.reviewRows[0].action,/negativo/);
});

test('ZPP009 colada antes do lançamento: MB51 fecha o item (com ou sem coluna UM); unidade diferente ou estorno não fecha',()=>{
 const op='19000009101',washer='10000001-00';
 const bom:Dataset={...base,ops:[op],rows:[{material:washer,description:'ARRUELA TESTE',unit:'PCS',classification:'C',required:4}]};
 const zppRow=(actual:unknown)=>({'Pro. No.':null,'SAP No.':washer,'BOM QTY':4,Description:'ARRUELA TESTE','Actual input of raw material':actual});
 const native=(actual:unknown)=>[{'Pro. No.':op,'SAP No.':'BUS','BOM QTY':0,'Planning QTY':1,'Actual input of raw material':0},zppRow(actual)];
 const report=(actual:unknown,movements:Row[])=>shortageReport(joined(plan(native(actual),bom),movements),null,null);
 const posted=(qty:number,unit='PCS',type=261)=>({...move(op,washer,type===262?-qty:qty,unit),'Tipo de movimento':type,'Doc.material':'4900000001'});

 // O caso da tela: ZPP009 previsto 4, consumo atual 0; MB51 com 4 PCS.
 const closed=report(0,[posted(4)]);
 assert.equal(closed.rows.length,0);assert.equal(closed.reviewRows.length,0);assert.equal(closed.completed.length,1);
 const done=closed.completed[0];
 assert.equal(done.completion,'complete');assert.equal(done.pending,0);assert.equal(done.request,0);
 assert.equal(done.consumedWithScrap,4);assert.equal(done.consumed,4);assert.equal(done.zppConsumed,0);
 assert.equal(done.usesZppActual,true);assert.equal(done.mb51AheadOfZpp,true);assert.equal(done.sapSourceMismatch,true);
 assert.equal(done.completionSource,'MB51');assert.match(done.consumptionSource,/MB51.*à frente da ZPP009/);
 assert.match(done.action,/MB51 \(261 − 262\) confirma 100%.*ZPP009 colada ainda mostra 0/);

 // Parcial: a MB51 adianta o que já foi lançado; o resto continua pendente.
 const partial=report(0,[posted(3)]);
 assert.equal(partial.rows[0].pending,1);assert.equal(partial.rows[0].completionSource,'MB51');

 // A ZPP009 à frente da MB51 continua decidindo.
 const zppAhead=report('4-',[posted(1)]);
 assert.equal(zppAhead.completed.length,1);assert.equal(zppAhead.completed[0].completionSource,'ZPP009');assert.equal(zppAhead.completed[0].mb51AheadOfZpp,false);

 // Com unidade diferente ou com líquido negativo, a MB51 não fecha.
 for(const movements of [[posted(4,'KG')],[posted(4),posted(4),posted(9,'PCS',262)]]){
  const kept=report(0,movements);
  assert.equal(kept.completed.length,0,JSON.stringify(movements));
  const row=kept.rows[0]||kept.reviewRows[0];
  assert.equal(row.mb51AheadOfZpp,false);assert.notEqual(row.completionSource,'MB51');
 }
 assert.equal(report(0,[posted(4,'')]).completed[0]?.completionSource,'MB51','sem a coluna UM, a quantidade da MB51 já está na UM básica');

 // Estorno líquido na ZPP009 segue para conferência, mesmo com MB51 completa.
 const reversal=report(2,[posted(4)]);
 assert.equal(reversal.completed.length,0);assert.equal(reversal.reviewRows.length,1);assert.match(reversal.reviewRows[0].action,/negativo/);

 // OK do ADM e OP concluída continuam iguais por cima da nova regra.
 const marked=markOkRows(report(0,[posted(3)]),{[manualCheckKey(partial.rows[0])]:true});
 assert.equal(marked.rows[0].okMark,'manual');assert.equal(marked.rows[0].pending,1);
});

test('unidade ausente só usa MB52 BR02 sem conflito; nenhum saldo muda a quantidade consumida',()=>{
 const missing={...base,ops:[one],rows:[]};
 const data=joined(plan([{...zpp(one,'12048739-00',18,''),'Actual input of raw material':0}],missing),[move(one,'OTHER',1)]);
 const stock=(unit:string,center='BR02',id='2000'):Dataset=>({id,name:id,source:'SAP MB52',revision:'',rows:[{material:'12048739-00',unit,center,depot:id,quantity:999}]});
 for(const source of [null,stock('M','BR01'),stock('M','BR02','1500'),{...stock('M'),rows:[...stock('M').rows,...stock('KG').rows]}]){
  const report=shortageReport(data,null,null,source);
  assert.equal(report.rows.length,0);assert.equal(report.reviewRows[0].pending,null);
 }
 const valid=shortageReport(data,null,null,stock('M')).rows[0];
 assert.equal(valid.pending,18);assert.equal(valid.consumedWithScrap,0);assert.equal(valid.unit,'M');
 assert.equal(valid.request,null,'unidade conhecida não inventa saldo no depósito produção');
});

test('MB51 seleciona SAP por OP e usa Sheets somente nas outras, sem substituir o SAP nem duplicar movimento',async()=>{
 const previous=globalThis.fetch;clearAutomaticCache();
 try{
  globalThis.fetch=async input=>{
   const url=String(input);
   if(url.includes('sheet=ZPP009'))return new Response(gviz(['Ordem','Material','BOM QTY','Unidade'],[[one,'11242550-00',8,'KG'],[two,'11242550-00',15,'KG']]),{headers:{'X-Source-Format':'gviz'}});
   if(url.includes('id=scrap'))return Response.json({error:'A aba SCRAP não está disponível.'},{status:422});
   if(url.includes('source=google'))return new Response(gviz(['Ordem','Material','Quantidade','Tipo de movimento','UM básica','Centro'],[[one,'11242550-00',-99,261,'KG','BR02'],[two,'11242550-00',-5,261,'KG','BR02']]),{headers:{'X-Source-Format':'gviz','X-Source-Read-At':'2026-11-15T00:00:00Z'}});
   return Response.json({rows:[move(one,'11242550-00',3)],orders:[one]},{headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':'2026-11-16T00:00:00Z'}});
  };
  const [result]=await readConsumptionMany([base]);assert.equal(result.error,undefined);
  const row=result.data!.rows.find(row=>row.material==='11242550-00')!;
  assert.equal(row.consumption[one],3);assert.equal(row.consumption[two],5);
  assert.equal(result.data!.mb51SourceByOp?.[one].source,'SAP');assert.equal(result.data!.mb51SourceByOp?.[two].source,'Google Sheets');
  const report=shortageReport(result.data!,null,null);assert.equal(report.rows.find(row=>row.op===one)?.pending,5);assert.equal(report.rows.find(row=>row.op===two)?.pending,10);
 }finally{globalThis.fetch=previous;clearAutomaticCache();}
});

test('falha da leitura secundária mantém a OP SAP válida e não confirma a outra',async()=>{
 const previous=globalThis.fetch;clearAutomaticCache();
 try{
  globalThis.fetch=async input=>{
   const url=String(input);
   if(url.includes('sheet=ZPP009'))return new Response(gviz(['Ordem','Material','BOM QTY','Unidade'],[[one,'11242550-00',8,'KG'],[two,'11242550-00',15,'KG']]),{headers:{'X-Source-Format':'gviz'}});
   if(url.includes('source=google'))throw Error('Fonte secundária indisponível');
   if(url.includes('id=scrap'))return Response.json({error:'A aba SCRAP não está disponível.'},{status:422});
   return Response.json({rows:[move(one,'11242550-00',8)],orders:[one]},{headers:{'X-Source-Format':'portal-mb51'}});
  };
  const [result]=await readConsumptionMany([base]);assert.ok(result.data);
  const report=shortageReport(result.data!,null,null);assert.equal(report.completed.length,1);assert.equal(report.completed[0].op,one);
  assert.equal(report.reviewRows.length,1);assert.equal(report.reviewRows[0].op,two);assert.equal(report.reviewRows[0].request,null);
 }finally{globalThis.fetch=previous;clearAutomaticCache();}
});

test('CHECK BOMS mantém o cadastro original na comparação auxiliar, inclusive quando a ZPP009 diverge',async()=>{
 const previous=globalThis.fetch;clearAutomaticCache();
 try{
  globalThis.fetch=async()=>Response.json({rows:[move(one,'11242550-00',8)],orders:[one,two]},{headers:{'X-Source-Format':'portal-mb51'}});
  const data=await readAnaBomConsumption(base);
  assert.equal(data.rows[0].required,15);assert.equal(data.sapPlanning,undefined);
  assert.equal(data.rows[0].consumption[one],8);
 }finally{globalThis.fetch=previous;clearAutomaticCache();}
});


test('BOM × OP automática não consulta ZPP009, KOB1 ou SCRAP, mesmo com projeção anterior',async()=>{
 const previous=globalThis.fetch;clearAutomaticCache();
 const calls:string[]=[];
 try{
  globalThis.fetch=async input=>{
   const url=String(input);calls.push(url);
   assert.ok(url.includes('/api/automatic?id=consumo'));
   return Response.json({rows:[move(one,'11242550-00',15),move(two,'11242550-00',8)],orders:[one,two]},{headers:{'X-Source-Format':'portal-mb51'}});
  };
  const projected=plan([zpp(one,'11242550-00',8),zpp(one,'12048739-00',18,'M')]);
  const data=await readAutomatic(projected);
  // Conector SAP + aba MB51 do Google + arquivo enviado pelo ADM: as leituras são unidas.
  assert.equal(calls.length,3);assert.ok(calls[1].includes('source=google'));assert.ok(calls[2].includes('source=arquivo'));
  assert.equal(data.sapPlanning,undefined);
  assert.equal(data.scrap,undefined);
  assert.deepEqual(data.rows.map(r=>r.material),base.rows.map(r=>r.material));
  const report=shortageReport(data,null,null,null,null,true);
  assert.equal(report.completed.find(r=>r.op===one&&r.material==='11242550-00')?.required,15);
  assert.equal(report.rows.find(r=>r.op===two&&r.material==='11242550-00')?.pending,7);
 }finally{globalThis.fetch=previous;clearAutomaticCache();}
});
