// Consumo extra por OP × material: BOM do site × MB51. Códigos, OPs e documentos fictícios.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extraConsumption} from '../lib/extra-consumption.ts';
import type {Dataset} from '../lib/materials.ts';
import type {MovementEvidence} from '../lib/mb51-evidence.ts';

const OP='19000099001',OTHER='19000099002';
const base={id:'consumo:teste',name:'BC12S02 teste',revision:'9000',source:'t',ops:[OP,OTHER],rows:[
 {id:'1',material:'99000001-00',description:'PARAFUSO',unit:'PCS',required:10,consumption:{}},
 {id:'2',material:'99000002-00',description:'MOTOR',unit:'PCS',required:1,consumption:{}},
 {id:'3',material:'99000003-00',description:'TUBO',unit:'M',required:2.5,consumption:{}},
]} as unknown as Dataset;
let serial=4900000000;
const doc=(quantity:number,depot='7000',date='10/12/2026')=>({document:String(++serial),year:'2026',item:'1',type:quantity<0?'262':'261',quantity,depot,date,unit:'PCS'});
const evidence=(op:string,material:string,documents:ReturnType<typeof doc>[],unit='PCS',issue=''):MovementEvidence=>({material,op,description:'',issued:0,reversed:0,net:documents.reduce((sum,entry)=>sum+entry.quantity,0),count:documents.length,duplicates:0,issue,depots:[],units:[unit],documents:documents.map(entry=>({...entry,unit}))});
const scan=(...list:MovementEvidence[])=>extraConsumption(base,{...base,mb51Evidence:Object.fromEntries(list.map((entry,index)=>[String(index),entry])),mb51OrderCoverage:{[OP]:1,[OTHER]:1},updatedAt:'2026-12-28T10:00:00Z'} as unknown as Dataset);

test('excesso igual a um lançamento inteiro: estorna o documento mais novo',()=>{
 const first=doc(10,'7000','01/12/2026'),again=doc(10,'7000','05/12/2026');
 const {items}=scan(evidence(OP,'99000001-00',[first,again]));
 assert.equal(items.length,1);
 assert.deepEqual([items[0].op,items[0].required,items[0].consumed,items[0].extra,items[0].inBom,items[0].depot,items[0].block],[OP,10,20,10,true,'7000',undefined]);
 assert.deepEqual(items[0].documents.map(entry=>entry.document),[again.document]);
});
test('excesso é só parte do lançamento: fica para o 262 na ordem, no depósito de origem',()=>{
 const {items}=scan(evidence(OP,'99000001-00',[doc(143)]));
 assert.deepEqual([items[0].extra,items[0].documents,items[0].depot,items[0].block],[133,[],'7000',undefined]);
});
test('material que a BOM não pede: o excesso é todo o consumo, com todos os lançamentos',()=>{
 const {items}=scan(evidence(OP,'99000099-00',[doc(2,'7001','01/12/2026'),doc(3,'7001','02/12/2026')]));
 assert.deepEqual([items[0].inBom,items[0].required,items[0].extra,items[0].documents.length,items[0].depot],[false,0,5,2,'7001']);
});
test('o que já foi estornado e o SCRAP do 1500 não contam como excesso',()=>{
 const wrong=doc(10,'7000','02/12/2026');
 const {items,short}=scan(evidence(OP,'99000001-00',[doc(10,'7000','01/12/2026'),wrong,doc(-10,'7000','03/12/2026')]),evidence(OP,'99000002-00',[doc(1),doc(4,'1500')]),evidence(OTHER,'99000001-00',[doc(4)]));
 assert.deepEqual(items,[]);
 assert.deepEqual([...short].filter(key=>key.endsWith('99000001-00')),[OTHER+'|99000001-00'],'Consumo menor que a BOM libera o material para a MIGO');
});
test('estorno parcial anterior: nunca estorna o documento inteiro de novo',()=>{
 const {items}=scan(evidence(OP,'99000001-00',[doc(10,'7000','01/12/2026'),doc(10,'7000','02/12/2026'),doc(-4,'7000','03/12/2026')]));
 assert.deepEqual([items[0].extra,items[0].documents,items[0].depot],[6,[],'7000']);
});
test('dado duvidoso trava a linha em vez de estornar',()=>{
 const unit=scan(evidence(OP,'99000001-00',[doc(20)],'KG'));
 assert.equal(unit.items.length,0,'Unidade diferente da BOM: consumo não confirmado');
 const split=scan(evidence(OP,'99000001-00',[doc(8,'7000'),doc(9,'7001')])).items[0];
 assert.equal(split.extra,7);assert.equal(split.depot,'7001');
 const spread=scan(evidence(OP,'99000001-00',[doc(12,'7000','01/12/2026'),doc(12,'7001','02/12/2026')])).items[0];
 assert.match(spread.block||'',/depósitos diferentes/);
 const nodoc=scan(evidence(OP,'99000099-00',[{...doc(5),document:''}])).items[0];
 assert.match(nodoc.block||'',/sem um lançamento inteiro/);
});
test('quantidade com casas decimais e sem ruído de ponto flutuante',()=>{
 const {items}=scan(evidence(OP,'99000003-00',[doc(2.5,'7000','01/12/2026'),doc(.1,'7000','02/12/2026'),doc(.2,'7000','03/12/2026')],'M'));
 assert.equal(items[0].extra,.3);assert.equal(items[0].documents.length,2);
});
