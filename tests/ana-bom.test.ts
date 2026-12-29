import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildAnaBomCheck,anaBomMaterial} from '../lib/ana-bom.ts';
import {anaAuxiliaryOutcome,anaReviewGroup,anaReviewOutcome,anaReviewQuantities,anaReviewCounts,anaReviewRows,anaReviewDefaultFilter} from '../lib/ana-review.ts';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {readBomAnaCheck} from '../lib/ana-bom-client.ts';
import type {Dataset,Row} from '../lib/materials.ts';

const op='19000003231',missing='19000003232';
const component=(material:string,required=2):Row=>({id:material,material,required,description:'Peça '+material,unit:'PCS',classification:'C',consumption:{[op]:999,[missing]:999}});
const base=(rows:Row[]=[component('12892978-00')]):Dataset=>({id:'consumo:fixture',name:'BC22',revision:'1363',source:'BOM',ops:[op,missing],rows});
const k=(material:string,qty:unknown,order=op,unit='PCS')=>({Ordem:order,Material:material,'Qtd.total entrada':qty,'Unidade':unit});
const z=(material:string,qty:unknown,order=op,unit='PCS')=>({Ordem:order,Material:material,'BOM QTY':qty,'Unidade':unit});
const movement=(material:string,qty:number,type=261,order=op,item='1',unit='PCS')=>({Material:material,Ordem:order,Quantidade:qty,'Tipo de movimento':type,'UM básica':unit,Centro:'BR02','Doc.material':'4900000001','Ano doc.material':'2026','Item doc.material':item});
function sync(data:Dataset,movements:Row[]){return {...data,...joinExcelMB51(data.rows,data.ops!,movements),updatedAt:'2026-11-11T11:00:00Z',source:'Google Sheets · MB51'};}
const find=(result:ReturnType<typeof buildAnaBomCheck>,code:string,order=op)=>result.rows.find(row=>row.material===code&&row.op===order)!;
const productionDoc='4900000010',scrapDoc='4900000011',reversalDoc='4900000012';
const kobPosting=(material:string,quantity:number,document:string,year='2026')=>({
 ...k(material,quantity),'Documento de referência':document,Exercício:year,'Valor/MR':quantity*5,'Moeda do relatório':'BRL',
});
const mb51Posting=(material:string,quantity:number,document:string,depot:string,item:string,type=261,unit='')=>({
 ...movement(material,quantity,type,op,item,unit),'Doc.material':document,Depósito:depot,
});

test('only confirmed Scrap Process is deducted for a BOM component and an unplanned material, including exports without MB51 units',()=>{
 const inBom='12892978-00',outside='1245286600',extra='EXTRA';
 const data=base();
 const result=buildAnaBomCheck(
  [kobPosting('1289297800',2,productionDoc),kobPosting(inBom,1,scrapDoc),kobPosting(outside,1,scrapDoc),kobPosting(extra,1,productionDoc)],
  [z(inBom,2)],data,sync(data,[
   mb51Posting(inBom,2,productionDoc,'7000','1'),
   mb51Posting(inBom,1,scrapDoc,'1500','2'),
   mb51Posting(outside,1,scrapDoc,'SCRAP PROCESS','1'),
   mb51Posting(extra,1,productionDoc,'7000','2'),
  ]),
 );
 const component=find(result,inBom),unplanned=find(result,outside);
 assert.equal(component.actual,3);
 assert.equal(component.portal?.consumed,3);
 assert.equal(component.portal?.mb51UnitConfirmed,false);
 assert.deepEqual(component.portal?.scrapProcess,{quantity:1,productionConsumption:2,originalDifference:1,documents:[scrapDoc+' / 2026']});
 assert.deepEqual(anaReviewQuantities(component),{planned:2,consumed:2,difference:0});
 assert.deepEqual(anaReviewQuantities(unplanned),{planned:0,consumed:0,difference:0});
 assert.equal(anaReviewOutcome(component).label,'Scrap Process');
 assert.equal(anaReviewOutcome(unplanned).label,'Scrap Process');
 const rows=[component,unplanned,find(result,extra)];
 assert.deepEqual(anaReviewCounts(rows),{pending:0,extra:1,complete:0,review:0,neutral:0,scrap:2});
 assert.deepEqual(anaReviewRows(rows,'scrap'),[component,unplanned]);
 assert.deepEqual(anaReviewRows(rows,'complete'),[]);
 assert.deepEqual(anaReviewRows(rows,'extra'),[find(result,extra)]);
 assert.equal(anaReviewDefaultFilter(anaReviewCounts([component,unplanned])),'scrap');
});

test('mixed depots, duplicate copies and partial 262 reversals leave the real overage and its value',()=>{
 const material='12892978-00',data=base();
 const scrap=mb51Posting(material,3,scrapDoc,'1500','2',261,'PCS');
 const result=buildAnaBomCheck(
  [kobPosting(material,6,scrapDoc),kobPosting(material,-2,reversalDoc)],[z(material,2)],data,
  sync(data,[mb51Posting(material,3,scrapDoc,'7000','1',261,'PCS'),scrap,{...scrap,Depósito:'SCRAP PROCESS'},mb51Posting(material,2,reversalDoc,'1500','1',262,'PCS')]),
 );
 const row=find(result,material);
 assert.equal(row.actual,4);
 assert.equal(row.portal?.consumed,4);
 assert.equal(row.portal?.kobDifference,0);
 assert.equal(row.portal?.mb51Evidence?.duplicates,1);
 assert.equal(row.portal?.scrapProcess?.quantity,1);
 assert.deepEqual(anaReviewQuantities(row),{planned:2,consumed:3,difference:1});
 assert.equal(anaReviewGroup(row),'extra');
 assert.deepEqual(anaReviewRows([row],'extra'),[row]);
 assert.deepEqual(anaReviewRows([row],'scrap'),[row]);
 assert.equal(row.differenceValue,5);
});

test('an unrelated reference, fiscal year, or unresolved reversal cannot remove excess consumption',()=>{
 const material='12892978-00',data=base();
 const scrap=mb51Posting(material,1,scrapDoc,'1500','1');
 const reversed=mb51Posting(material,1,reversalDoc,'1500','1',262);
 const cases:[
  label:string,postings:Row[],movements:Row[],
 ][]=[
  ['different reference',[kobPosting(material,3,productionDoc)],[scrap]],
  ['different year',[kobPosting(material,2,productionDoc),kobPosting(material,1,scrapDoc,'2025')],[scrap]],
  ['different quantity',[kobPosting(material,3,scrapDoc)],[scrap]],
  ['missing MB51 item',[kobPosting(material,2,productionDoc),kobPosting(material,1,scrapDoc)],[{...scrap,'Item doc.material':''}]],
  ['unmatched reversal',[kobPosting(material,2,productionDoc),kobPosting(material,1,scrapDoc)],[scrap,reversed]],
  ['conflicting depots',[kobPosting(material,2,productionDoc),kobPosting(material,1,scrapDoc)],[scrap,{...scrap,Depósito:'7000'}]],
  ['incompatible unit',[kobPosting(material,2,productionDoc),kobPosting(material,1,scrapDoc)],[{...scrap,'UM básica':'KG'}]],
 ];
 for(const [label,postings,movements] of cases){
  const row=find(buildAnaBomCheck(postings,[z(material,2)],data,sync(data,movements)),material);
  assert.equal(row.portal?.scrapProcess,undefined,label);
  assert.equal(row.difference,1,label);
  assert.equal(anaReviewGroup(row),'extra',label);
  assert.deepEqual(anaReviewRows([row],'scrap'),[],label);
 }
});

test('fully reversed Scrap Process nets to zero, while a shortage after an actual scrap remains visible',()=>{
 const material='12892978-00',data=base();
 const normal=kobPosting(material,1,productionDoc),scrap=kobPosting(material,1,scrapDoc);
 const movements=[mb51Posting(material,1,productionDoc,'7000','1'),mb51Posting(material,1,scrapDoc,'1500','1')];
 const reversed=find(buildAnaBomCheck(
  [normal,scrap,kobPosting(material,-1,reversalDoc)],[z(material,2)],data,sync(data,[...movements,mb51Posting(material,1,reversalDoc,'1500','1',262)]),
 ),material);
 assert.equal(reversed.portal?.scrapProcess?.quantity,0);
 assert.equal(reversed.difference,-1);
 assert.deepEqual(anaReviewRows([reversed],'scrap'),[reversed]);
 const short=find(buildAnaBomCheck([normal,scrap],[z(material,2)],data,sync(data,movements)),material);
 assert.equal(short.portal?.scrapProcess?.quantity,1);
 assert.equal(short.difference,-1);
 assert.equal(anaReviewGroup(short),'pending');
});

test('BOM scope contains every registered OP and material, preserving extra SAP materials and excluding unrelated orders',()=>{
 const data=base(),synced=sync(data,[movement('12892978-00',2)]);
 const result=buildAnaBomCheck([k('12892978-00',2),k('EXTRA',1),k('OUTSIDE',8,'19000009999')],[z('12892978-00',2),z('EXTRA',1),z('OUTSIDE',8,'19000009999')],data,synced);
 assert.deepEqual(result.orders,[op,missing]);assert.equal(result.bomScope.excludedOrders,1);
 const row=find(result,'12892978-00');assert.equal(row.portal?.required,2);assert.equal(row.portal?.consumed,2);assert.equal(anaReviewGroup(row),'complete');
 assert.equal(find(result,'EXTRA').portal?.inBom,false);assert.equal(anaAuxiliaryOutcome(find(result,'EXTRA'))?.label,'Fora da BOM cadastrada');assert.equal(anaReviewGroup(find(result,'EXTRA')),'complete');
 const absent=find(result,'12892978-00',missing);assert.equal(absent.coverage,'missing_both');assert.equal(anaReviewGroup(absent),'review');
 assert.deepEqual(anaReviewQuantities(absent),{planned:null,consumed:null,difference:null});assert.equal(absent.portal?.consumed,null);
 assert.ok(result.rows.every(row=>row.op!=='19000009999'));assert.equal(result.bomScope.kobOrders,1);
});

test('numeric SAP variants reconcile without merging different alphanumeric IDs',()=>{
 const data=base([component('12892978-00'),component('A-1'),component('A1')]);
 const result=buildAnaBomCheck([k('1289297800',2),k('12892978.00',1),k('A-1',2),k('A1',3)],[z('12892978-00',3),z('A-1',2),z('A1',3)],data,sync(data,[movement('12892978-00',3)]));
 assert.equal(result.rows.filter(row=>row.op===op&&anaBomMaterial(row.material)==='1289297800').length,1);
 assert.equal(find(result,'12892978-00').actual,3);
 assert.ok(find(result,'A-1'));assert.ok(find(result,'A1'));assert.notEqual(find(result,'A-1').id,find(result,'A1').id);
 assert.equal(anaReviewGroup(find(result,'A-1')),'complete');assert.match(anaAuxiliaryOutcome(find(result,'A-1'))?.detail||'',/colidem/);
 assert.equal(find(result,'A-1').portal?.mb51Evidence,undefined);assert.equal(find(result,'A1').portal?.mb51Evidence,undefined);
});

test('material detail retains fresh MIGO documents only for its exact OP/material, with reversals and deduplication',()=>{
 const data=base([component('12892978-00'),component('OTHER')]);
 const movements=[movement('12892978-00',-5),movement('12892978-00',-5),movement('12892978-00',1,262,op,'2'),movement('OTHER',9,261,op,'3'),movement('12892978-00',8,261,missing,'4')];
 const result=buildAnaBomCheck([k('12892978-00',5),k('12892978-00',8,missing)],[z('12892978-00',2),z('12892978-00',2,missing)],data,sync(data,movements));
 const row=find(result,'12892978-00'),evidence=row.portal?.mb51Evidence;
 assert.ok(evidence);assert.equal(evidence.op,op);assert.equal(evidence.duplicates,1);assert.equal(evidence.net,4);
 assert.deepEqual(evidence.documents.map(doc=>[doc.document,doc.year,doc.item,doc.type,doc.quantity]),[['4900000001','2026','1','261',5],['4900000001','2026','2','262',-1]]);
 assert.deepEqual(find(result,'12892978-00',missing).portal?.mb51Evidence?.documents.map(doc=>doc.item),['4']);
 assert.deepEqual(find(result,'OTHER').portal?.mb51Evidence?.documents.map(doc=>doc.item),['3']);
 const offline=buildAnaBomCheck([k('12892978-00',5)],[z('12892978-00',2)],data,null);
 assert.equal(find(offline,'12892978-00').portal?.mb51Evidence,undefined);assert.equal(row.difference,3);
});

test('MB51 reversals and duplicate document identities are handled independently from KOB1 signed line totals',()=>{
 const data=base();
 const movements=[movement('12892978-00',-5),movement('12892978-00',-5),movement('12892978-00',1,262,op,'2')];
 const result=buildAnaBomCheck([k('12892978-00',5),k('12892978-00','1-')],[z('12892978-00',2)],data,sync(data,movements));
 const row=find(result,'12892978-00');assert.equal(row.actual,4);assert.equal(row.portal?.consumed,4);assert.equal(row.portal?.kobDifference,0);assert.equal(row.difference,2);
 assert.equal(anaReviewGroup(row),'extra');
 const conflicted=buildAnaBomCheck([k('12892978-00',4)],[z('12892978-00',2)],data,sync(data,[movement('12892978-00',5),movement('12892978-00',8)]));
 assert.equal(find(conflicted,'12892978-00').portal?.consumed,null);assert.equal(anaReviewGroup(find(conflicted,'12892978-00')),'extra');assert.match(anaAuxiliaryOutcome(find(conflicted,'12892978-00'))?.detail||'',/documento/);
});

test('agreement between KOB1 and ZPP009 stays green while different BOM and MB51 quantities remain auxiliary warnings',()=>{
 const data=base();
 const result=buildAnaBomCheck([k('12892978-00',5)],[z('12892978-00',5)],data,sync(data,[movement('12892978-00',2)]));
 const row=find(result,'12892978-00');assert.equal(row.difference,0);assert.equal(row.portal?.zppDifference,3);assert.equal(row.portal?.kobDifference,3);
 assert.equal(anaReviewGroup(row),'complete');assert.equal(anaReviewOutcome(row).label,'Quantidade confere');assert.equal(anaAuxiliaryOutcome(row)?.label,'BOM difere da ZPP009');
 const consumed=buildAnaBomCheck([k('12892978-00',2)],[z('12892978-00',2)],data,sync(data,[movement('12892978-00',1)]));
 assert.equal(anaReviewGroup(find(consumed,'12892978-00')),'complete');assert.equal(anaAuxiliaryOutcome(find(consumed,'12892978-00'))?.label,'MB51 difere da KOB1');
});

test('repeated BOM lines sum expected quantity once and never multiply consumption, including per-OP overrides and item scope',()=>{
 const one=component('12892978-00',1),two=component('12892978-00',2);
 const data=base([one,two,{...component('MANUAL',7),applicableOps:[missing]}]);
 const result=buildAnaBomCheck([k('12892978-00',3)],[z('12892978-00',3)],data,sync(data,[movement('12892978-00',3)]));
 const row=find(result,'12892978-00');assert.equal(row.portal?.required,3);assert.equal(row.portal?.consumed,3);assert.equal(anaReviewGroup(row),'complete');
 assert.equal(find(result,'MANUAL'),undefined);assert.equal(find(result,'MANUAL',missing).portal?.required,7);
 const corrected=base([{...component('12892978-00',2),bomQuantityOverrides:{[op]:{quantity:4,changeId:'manual'}}}]);
 const result2=buildAnaBomCheck([k('12892978-00',4)],[z('12892978-00',4)],corrected,sync(corrected,[movement('12892978-00',4)]));
 assert.equal(find(result2,'12892978-00').portal?.required,4);assert.equal(anaReviewGroup(find(result2,'12892978-00')),'complete');
});

test('invalid and incompatible quantities remain unknown and missing MB51 cannot be replaced with stored consumption',()=>{
 const data=base();
 const missingMb51=buildAnaBomCheck([k('12892978-00',2)],[z('12892978-00',2)],data,null);
 assert.equal(find(missingMb51,'12892978-00').portal?.consumed,null);assert.equal(anaReviewGroup(find(missingMb51,'12892978-00')),'complete');assert.match(anaAuxiliaryOutcome(find(missingMb51,'12892978-00'))?.detail||'',/não foi atualizado/);
 const result=buildAnaBomCheck([k('12892978-00','inválida')],[z('12892978-00',2)],data,sync(data,[movement('12892978-00',2)]));
 assert.equal(find(result,'12892978-00').difference,null);
 const units=buildAnaBomCheck([k('12892978-00',2,op,'KG')],[z('12892978-00',2,op,'KG')],data,sync(data,[movement('12892978-00',2)]));
 assert.equal(find(units,'12892978-00').portal?.kobDifference,null);assert.equal(anaReviewGroup(find(units,'12892978-00')),'complete');assert.match(anaAuxiliaryOutcome(find(units,'12892978-00'))?.detail||'',/Unidade/);
 const invalidSourceUnits=buildAnaBomCheck([k('12892978-00',2,op,'KG')],[z('12892978-00',2,op,'PCS')],data,sync(data,[movement('12892978-00',2)]));
 assert.equal(find(invalidSourceUnits,'12892978-00').difference,null);assert.equal(anaReviewGroup(find(invalidSourceUnits,'12892978-00')),'review');
 const equivalent=buildAnaBomCheck([k('12892978-00',2,op,'UN')],[z('12892978-00',2)],data,sync(data,[movement('12892978-00',2)]));
 assert.equal(anaReviewGroup(find(equivalent,'12892978-00')),'complete');
});

test('material posted only in MB51 stays visible even when absent from KOB1, ZPP009 and the registered BOM',()=>{
 const data=base();const result=buildAnaBomCheck([k('12892978-00',2)],[z('12892978-00',2)],data,sync(data,[movement('12892978-00',2),movement('MB51-ONLY',4,261,op,'2')]));
 const extra=find(result,'MB51-ONLY');assert.equal(extra.portal?.consumed,4);assert.equal(extra.portal?.kobDifference,-4);assert.equal(extra.portal?.inBom,false);
 assert.equal(anaReviewGroup(extra),'review');assert.equal(extra.difference,null);assert.equal(extra.actualSeen,false);assert.equal(extra.bomSeen,false);
});

test('an MB51 without base-unit labels displays its raw net quantity but cannot certify a unit comparison',()=>{
 const data=base(),posting=movement('12892978-00',-2);delete (posting as Row)['UM básica'];
 const result=buildAnaBomCheck([k('12892978-00',2)],[z('12892978-00',2)],data,sync(data,[posting]));
 const row=find(result,'12892978-00');assert.equal(row.portal?.consumed,2);assert.equal(row.portal?.mb51UnitConfirmed,false);assert.equal(row.portal?.kobDifference,null);
 assert.equal(row.portal?.zppDifference,0);assert.equal(anaReviewGroup(row),'complete');assert.equal(anaReviewOutcome(row).label,'Quantidade confere');assert.equal(anaAuxiliaryOutcome(row)?.label,'Conferir unidade MB51');assert.match(anaAuxiliaryOutcome(row)?.detail||'',/UM básica não informada/);
 assert.deepEqual(anaReviewCounts([row]),{pending:0,extra:0,complete:1,review:0,neutral:0,scrap:0});
});

test('client refresh reads the current BOM, fresh Sheets and the same MB51 with no SCRAP or status quantity changes',async t=>{
 const data=base(),requests:string[]=[];const original=globalThis.fetch;
 globalThis.fetch=async input=>{
  const url=new URL(String(input),'https://portal.test');requests.push(url.pathname+url.search);
  if(url.pathname==='/api/data')return Response.json(data);
  if(url.pathname==='/api/automatic')return new Response(JSON.stringify({rows:[movement('12892978-00',2)],orders:[op,missing]}),{headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':'2026-11-11T11:00:00Z'}});
  const isKob=url.searchParams.get('sheet')==='KOB1';const rows=isKob?[k('12892978-00',2)]:[z('12892978-00',2)];
  return new Response(JSON.stringify({valueRanges:Object.keys(rows[0]).map(key=>({values:[[key],...rows.map(row=>[(row as Row)[key]])]}))}),{headers:{'X-Source-Format':'sheets-api','X-Source-Read-At':'2026-11-11T11:00:00Z'}});
 };
 t.after(()=>{globalThis.fetch=original;});
 const result=await readBomAnaCheck(data.id);assert.equal(find(result,'12892978-00').portal?.consumed,2);assert.equal(result.sourceReadAt.KOB1,'2026-11-11T11:00:00Z');
 assert.equal(requests.length,6,'BOM, conector SAP, Google MB51, MB51 enviada em arquivo, ZPP009 e KOB1');assert.ok(!requests.some(url=>/scrap|coois|status/i.test(url)));assert.ok(result.warnings.some(value=>value.includes('1 das 2')));
});
