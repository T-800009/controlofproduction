// Situação da OP pelos dados e OP lida no SAP sem consumo (dados fictícios).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import type {Dataset,Row} from '../lib/materials.ts';
import {autoStatuses} from '../lib/op-auto-status.ts';
import type {OpStatuses} from '../lib/op-status.ts';
import {orderSituations} from '../lib/order-situation.ts';
import {holdUnstarted,shortageReport,unstartedOps} from '../lib/shortages.ts';
import {warehouseReport} from '../lib/warehouse.ts';

const ops=Array.from({length:6},(_,i)=>`1900000910${i+1}`),parts=Array.from({length:8},(_,i)=>`7777${1000+i}-00`);
let item=0;
const move=(op:string,index:number,quantity=2,type=261)=>({Material:parts[index],Ordem:op,Quantidade:type===261?-quantity:quantity,'Tipo de movimento':type,'UM básica':'PCS',Centro:'BR02',Depósito:'7000','Doc.material':String(4900000000+ ++item),'Ano doc.material':'2026','Item doc.material':'1'});
const all=(op:string,count:number)=>Array.from({length:count},(_,i)=>move(op,i));
const movements=[...all(ops[0],8),...all(ops[1],5),...all(ops[2],2),move(ops[3],0),move(ops[3],0,2,262)];
const bom=parts.map((material):Row=>({id:material,material,description:'PEÇA TESTE',unit:'PCS',classification:'C',required:2,consumption:{}}));
function dataset(read:string[]=ops):Dataset{const base={id:'consumo:t',name:'BC12S99',revision:'1',source:'MB51',ops,rows:bom} as Dataset;return {...base,...joinExcelMB51(bom,ops,movements),mb51ReadOps:read} as Dataset;}
const stock=(id:string,quantity:number)=>({id,name:id,revision:'',source:'',rows:parts.map(material=>({id:material,material,unit:'PCS',balance:quantity}))}) as unknown as Dataset;
const report=(data:Dataset)=>shortageReport(data,stock('7000',1),null,stock('2000',50),null,true);
const status=(value:Record<string,'waiting'|'complete'|'not_started'>):OpStatuses=>Object.fromEntries(Object.entries(value).map(([op,state])=>[op,{status:state,updatedAt:''}]));
const line=(...orders:[string,boolean?][])=>({dataset:'consumo:t',name:'',lot:'',last:null,orders:orders.map(([op,forecast=false])=>({op,vin:'',state:'line' as const,entry:'2026-12-22',exit:'',forecast}))});

test('MB51 completa conclui, consumo de vários materiais começa, lançamento solto não mexe',()=>{
 const rows=report(dataset()).allRows,run=(statuses:OpStatuses={},onLine?:ReturnType<typeof line>)=>autoStatuses({rows,ops,statuses,line:onLine}).map(change=>[change.op,change.status,change.reason]);
 assert.deepEqual(run(),[[ops[0],'complete','MB51: os 8 materiais da BOM foram consumidos'],[ops[1],'waiting','MB51: 5 materiais já consumidos']],'2 materiais ou consumo estornado não começam a OP');
 assert.deepEqual(run(status({[ops[1]]:'waiting',[ops[0]]:'waiting'})),[[ops[0],'complete','MB51: os 8 materiais da BOM foram consumidos']]);
 assert.deepEqual(run(status({[ops[0]]:'complete',[ops[1]]:'complete'})),[],'concluída pela equipe com falta não volta');
 assert.deepEqual(run(status({[ops[0]]:'complete',[ops[1]]:'waiting'}),line([ops[4]],[ops[5],true])),[[ops[4],'waiting','Chassi entrou na linha em 22/12/2026']],'vínculo previsto não muda ninguém');
});
test('OP que o robô leu sem consumo: não é diferença nem dado para conferir enquanto não começa',()=>{
 const data=dataset(),full=report(data);
 assert.deepEqual(unstartedOps(data),[ops[4],ops[5]]);
 assert.equal(full.reviewRows.length,0);assert.equal(full.rows.filter(row=>row.op===ops[4]).length,8);
 const held=holdUnstarted(full,data);
 assert.deepEqual(held.unstarted,[ops[4],ops[5]]);assert.ok(!held.rows.some(row=>row.op===ops[4]));
 assert.equal(held.allRows.length,full.allRows.length);assert.ok(held.allRows.filter(row=>row.op===ops[5]).every(row=>row.completion==='not_started'));
 assert.ok(!warehouseReport(held.allRows).items.some(entry=>entry.ops.includes(ops[4])),'não pede material para OP que não começou');
 assert.equal(warehouseReport(held.allRows).reviewItems,0);
 // Começou (chassi na linha): tudo o que falta passa a valer.
 const started=holdUnstarted(full,data,status({[ops[4]]:'waiting'}));
 assert.deepEqual(started.unstarted,[ops[5]]);assert.equal(started.rows.filter(row=>row.op===ops[4]).length,8);
 const [situation]=orderSituations(started.allRows,[ops[4]],status({[ops[4]]:'waiting'}));
 assert.deepEqual([situation.total,situation.missing.length,situation.review],[8,8,0]);
});
test('sem a leitura do robô, OP sem movimento continua em Conferir dados',()=>{
 const data=dataset([]),full=report(data);
 assert.deepEqual(unstartedOps(data),[]);assert.equal(full.reviewRows.filter(row=>row.op===ops[4]).length,8);
 assert.equal(holdUnstarted(full,data).reviewRows.length,full.reviewRows.length);
 assert.deepEqual(autoStatuses({rows:full.allRows,ops:[ops[4]],statuses:{}}),[]);
});
