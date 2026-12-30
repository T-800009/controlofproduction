import {test} from 'node:test';
import assert from 'node:assert/strict';
import {balancesOf,MB52_HEADERS} from '../lib/mb52-file.ts';
import {stockUpdaterRows} from '../lib/stock-updater.ts';

const head=['Material','Texto breve material','Centro','Depósito','UM básica','Utilização livre','Val.utiliz.livre'];
const line=(material:string,depot:unknown,quantity:unknown,center='BR02',value:unknown=10)=>[material,'Peça de teste',center,depot,'PCS',quantity,value];

test('MB52 enviada: separa os depósitos, ignora outro centro e total, e passa na conferência do servidor',()=>{
 const found=balancesOf([{name:'Sheet1',grid:[['Relatório'],[],head,line('AAA-00','7000',4),line('BBB-00',2000,'1.973,24'),line('CCC-00','1500','5-'),line('DDD-00','7000',1,'BR01'),line('EEE-00','1600',9),['','Total','','','',99,1]]}]);
 assert.deepEqual(found.map(entry=>[entry.depot,entry.rows.length-1]),[['7000',1],['2000',1],['1500',1]]);
 assert.deepEqual(found[0].rows[0],MB52_HEADERS);
 assert.equal(stockUpdaterRows(found[1].rows,'2000')[0].quantity,1973.24);assert.equal(stockUpdaterRows(found[2].rows,'1500')[0].quantity,-5);
});
test('MB52 enviada: na planilha com várias abas vale a aba do próprio depósito',()=>{
 const book=[{name:'CONSUMO',grid:[['x']]},{name:'7000',grid:[head,line('AAA-00','7000',4)]},{name:'7001',grid:[head,line('AAA-00','7000',99),line('AAA-00','7001',7)]}];
 const found=balancesOf(book);assert.deepEqual(found.map(entry=>[entry.depot,entry.rows[1][5]]),[['7000',4],['7001',7]]);
 assert.throws(()=>balancesOf([{name:'a',grid:book[1].grid},{name:'b',grid:book[1].grid}]),/mais de uma aba \(a, b\)/);
});
test('MB52 enviada: recusa MB51, arquivo sem saldo e número em outro formato, em vez de gravar errado',()=>{
 assert.throws(()=>balancesOf([{name:'x',grid:[[...head,'Tipo de movimento'],line('AAA-00','7000',4)]}]),/é uma MB51/);
 assert.throws(()=>balancesOf([{name:'x',grid:[['Material','Quantidade']]}]),/Não achei saldo/);
 assert.throws(()=>balancesOf([{name:'x',grid:[head.filter(name=>name!=='Depósito'),['AAA-00']]}]),/coluna Depósito/);
 for(const bad of ['46.5','1,234.50',null,'abc'])assert.throws(()=>balancesOf([{name:'x',grid:[head,line('AAA-00','7000',bad)]}]),/linha 2/);
 assert.throws(()=>balancesOf([{name:'x',grid:[head,line('','7000',1)]}]),/sem o código/);
});
