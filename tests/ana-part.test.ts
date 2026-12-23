// Part number nas OPs: Sim ou Não pela MB51, com a KOB1 ao lado (dados fictícios).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildAnaBomCheck} from '../lib/ana-bom.ts';
import {anaParts,findParts,partCounts,partOrders,partSheet} from '../lib/ana-part.ts';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import type {Dataset,Row} from '../lib/materials.ts';

const ops=Array.from({length:9},(_,i)=>`1900000900${i+1}`),part='77776543-00',other='77776544-00',outside='99990000-00';
const component=(material:string,description:string,required:number):Row=>({id:material,material,required,description,unit:'PCS',classification:'C',consumption:{}});
let item=0;
const move=(op:string,quantity:number,{material=part,depot='7000',type=261}={})=>({Material:material,Ordem:op,Quantidade:type===261?-quantity:quantity,'Tipo de movimento':type,'UM básica':'PCS',Centro:'BR02',Depósito:depot,'Doc.material':`49000000${String(++item).padStart(2,'0')}`,'Ano doc.material':'2026','Item doc.material':'1'});
const kob=(op:string,quantity:number,material=part)=>({Ordem:op,Material:material,'Qtd.total entrada':quantity,Unidade:'PCS'}),zpp=(op:string)=>({Ordem:op,Material:part,'BOM QTY':2,Unidade:'PCS'});
function check(){
 const data:Dataset={id:'consumo:x',name:'BC12S02',revision:'9000',source:'BOM',ops,rows:[component(part,'Suporte da válvula',2),component(other,'Parafuso flange',1)]};
 const movements=[
  move(ops[0],2),                                  // consumiu tudo, mas a KOB1 está zerada
  move(ops[1],1),                                  // só uma de duas
  move(ops[2],1,{material:other}),                 // a OP tem MB51, este material não
  move(ops[3],2),move(ops[3],2,{type:262}),        // estornado
  move(ops[4],2),move(ops[4],1,{depot:'1500'}),    // consumo normal e uma peça de SCRAP
  move(ops[5],1,{depot:'1500'}),                   // só SCRAP saiu
  move(ops[6],3),                                  // uma a mais
  move(ops[0],1,{material:outside}),
 ];
 const kobRows=[kob(ops[1],1),kob(ops[4],3),kob(ops[6],3),kob(ops[7],2),...ops.slice(0,7).map(op=>kob(op,1,other))];
 return buildAnaBomCheck(kobRows,ops.slice(0,8).map(zpp),data,{...data,...joinExcelMB51(data.rows,ops,movements),updatedAt:'2026-12-23T09:00:00Z',source:'MB51'} as Dataset);
}
const result=check(),parts=anaParts(result.rows),target=parts.find(entry=>entry.material===part)!,orders=partOrders(target,result.orders),of=(index:number)=>orders.find(order=>order.op===ops[index])!;

test('Sim, Parcial, Não e Conferir seguem o líquido da MB51 sem o SCRAP do 1500',()=>{
 assert.deepEqual(orders.map(order=>order.op),ops,'todas as OPs da BOM, em ordem');
 assert.deepEqual([of(0).state,of(0).mb51,of(0).kob1,of(0).note],['yes',2,0,'KOB1 mostra 0.'],'o caso em que a KOB1 dizia "Sem consumo"');
 assert.deepEqual([of(1).state,of(1).missing],['partial',1]);
 assert.deepEqual([of(2).state,of(2).mb51,of(2).missing],['no',0,2]);
 assert.equal(of(3).state,'no');
 assert.deepEqual([of(4).state,of(4).mb51,of(4).used,of(4).scrap],['yes',3,2,1],'o SCRAP não entra no consumido');assert.match(of(4).note,/^Mais 1 de SCRAP do depósito 1500\./);
 assert.deepEqual([of(5).state,of(5).used,of(5).missing],['no',0,2]);assert.match(of(5).note,/^Só saiu SCRAP: 1/);
 assert.equal(of(6).state,'yes');assert.match(of(6).note,/^1 a mais que a BOM\./);
 assert.equal(of(7).state,'yes');assert.match(of(7).note,/Pela KOB1; a MB51 lida não traz esta OP/);
 assert.deepEqual([of(8).state,of(8).mb51],['review',null],'sem leitura não vira Não');
 for(const order of orders)if(order.used!==null&&order.missing)assert.equal(order.used+order.missing,order.required,'previsto = consumido + falta');
 assert.deepEqual(partCounts(orders),{yes:4,partial:1,no:3,review:1,absent:0});
});
test('material fora da BOM aparece só onde foi consumido; nas outras OPs fica Fora da OP',()=>{
 const extra=partOrders(parts.find(entry=>entry.material===outside)!,result.orders);
 assert.equal(extra[0].state,'yes');assert.match(extra[0].note,/sem previsão na BOM/);
 assert.ok(extra.slice(1).every(order=>order.state==='absent'));
});
test('busca: código exato, sem traço, pelo começo, pelo fim e pela descrição sem acento',()=>{
 const find=(query:string)=>findParts(parts,query).map(entry=>entry.material);
 assert.deepEqual(find(' 77776543-00 '),[part]);assert.deepEqual(find('7777654300'),[part]);
 assert.deepEqual(find('777765'),[part,other]);assert.deepEqual(find('6543'),[part]);
 assert.deepEqual(find('valvula suporte'),[part]);assert.deepEqual(find('77'),[],'curto demais');assert.deepEqual(find('00000000'),[]);
});
test('Excel leva a mesma resposta da tela',()=>{
 const sheet=partSheet(target,orders,'BC12S02 · 9000');
 assert.deepEqual([sheet[0]['Consumido?'],sheet[0]['Consumido MB51'],sheet[0]['Consumido KOB1'],sheet[2]['Consumido?'],sheet[2].Falta],['Sim',2,0,'Não',2]);
 assert.match(sheet[0]['Documentos MB51'],/^49000000/);
});
