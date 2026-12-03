import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildIndependentCheck} from '../lib/ana-independent.ts';
import {anaReviewCounts,anaReviewDefaultFilter,anaReviewDescription,anaReviewGroup,anaReviewOrders,anaReviewOutcome,anaReviewQuantities,anaReviewRows} from '../lib/ana-review.ts';
const result=buildIndependentCheck([
 {Ordem:'19000002315',Material:'10004930-00','Qtd.total entrada':0,'Texto breve material':'G3-3642500_中部探测天线总成'},
 {Ordem:'19000002315',Material:'LESS','Qtd.total entrada':3},
 {Ordem:'19000002315',Material:'EXTRA','Qtd.total entrada':3},
 {Ordem:'19000002315',Material:'NO-BOM','Qtd.total entrada':3},
 {Ordem:'19000002315',Material:'EQUAL','Qtd.total entrada':2},
 {Ordem:'19000002315',Material:'ZERO','Qtd.total entrada':0},
 {Ordem:'19000002316',Material:'ONLY-KOB','Qtd.total entrada':1},
 {Ordem:'19000002317',Material:'REVERSED','Qtd.total entrada':-2},
 {Ordem:'19000002318',Material:'BAD','Qtd.total entrada':'inválido'},
], [
 {Ordem:'19000002315',Material:'10004930-00','BOM QTY':2},
 {Ordem:'19000002315',Material:'LESS','BOM QTY':5},
 {Ordem:'19000002315',Material:'EXTRA','BOM QTY':2},
 {Ordem:'19000002315',Material:'EQUAL','BOM QTY':2},
 {Ordem:'19000002315',Material:'ZERO','BOM QTY':0},
 {Ordem:'19000002317',Material:'REVERSED','BOM QTY':2},
 {Ordem:'19000002318',Material:'BAD','BOM QTY':1},
 {Ordem:'19000002319',Material:'ONLY-ZPP','BOM QTY':1},
]);
const row=(code:string)=>result.rows.find(r=>r.material===code)!;
test('results explain the direction of the difference and keep the original signed calculation',()=>{
 assert.equal(anaReviewOutcome(row('10004930-00')).label,'Falta consumir 2');
 assert.equal(anaReviewOutcome(row('LESS')).label,'Falta consumir 2');
 assert.equal(anaReviewOutcome(row('EXTRA')).label,'1 a mais');
 assert.equal(anaReviewOutcome(row('NO-BOM')).label,'3 sem previsão');
 assert.equal(anaReviewOutcome(row('EQUAL')).label,'Quantidade confere');
 assert.equal(row('LESS').difference,-2);assert.equal(row('NO-BOM').difference,3);
});
test('invalid quantities, absent source orders and negative net quantities cannot appear as confirmed or ordinary pending consumption',()=>{
 for(const code of ['BAD','ONLY-KOB','ONLY-ZPP','REVERSED'])assert.equal(anaReviewGroup(row(code)),'review',code);
 assert.equal(anaReviewOutcome(row('ONLY-KOB')).label,'Conferir extração');
 assert.equal(anaReviewOutcome(row('REVERSED')).label,'Conferir estorno');
 assert.equal(anaReviewOutcome(row('BAD')).label,'Conferir dados');
});
test('quantities distinguish an absent order from a material with zero in a loaded source',()=>{
 assert.deepEqual(anaReviewQuantities(row('ONLY-KOB')),{planned:null,consumed:1,difference:null});
 assert.deepEqual(anaReviewQuantities(row('ONLY-ZPP')),{planned:1,consumed:null,difference:null});
 assert.deepEqual(anaReviewQuantities(row('NO-BOM')),{planned:0,consumed:3,difference:3});
 assert.deepEqual(anaReviewQuantities(row('BAD')),{planned:1,consumed:null,difference:null});
 assert.deepEqual(anaReviewQuantities(row('REVERSED')),{planned:2,consumed:-2,difference:-4});
});
test('order totals reconcile, count materials instead of summing unlike quantities and put orders needing attention first',()=>{
 const orders=anaReviewOrders(result.rows),main=orders.find(r=>r.op==='19000002315')!;
 assert.deepEqual({pending:main.pending,extra:main.extra,complete:main.complete,neutral:main.neutral,review:main.review},{pending:2,extra:2,complete:2,neutral:0,review:0});
 assert.equal(main.total,6);assert.equal(main.attention,4);assert.equal(orders[0].op,main.op);
 for(const op of orders)assert.equal(op.total,op.pending+op.extra+op.complete+op.review+op.neutral);
 assert.equal(orders.reduce((n,r)=>n+r.total,0),result.rows.length);
});
test('valid zero versus zero is a green matched comparison and appears in Sem diferenças',()=>{
 assert.equal(anaReviewGroup(row('ZERO')),'complete');
 assert.equal(anaReviewRows(result.rows,'complete').some(r=>r.material==='ZERO'),true);
 assert.equal(anaReviewRows(result.rows,'all').some(r=>r.material==='ZERO'),true);
 assert.equal(anaReviewRows(result.rows,'all','',true).length,result.rows.length);
});
test('search finds translated descriptions as well as original text, SAP code and OP',()=>{
 assert.match(anaReviewDescription(row('10004930-00')),/ANTENA/);
 assert.deepEqual(anaReviewRows(result.rows,'pending','antenas').map(r=>r.material),['10004930-00']);
 assert.equal(anaReviewRows(result.rows,'pending','中部探测').length,1);
 assert.equal(anaReviewRows(result.rows,'pending','10004930-00').length,1);
 assert.equal(anaReviewRows(result.rows,'pending','1000493000').length,1);
 assert.equal(anaReviewRows(result.rows,'pending','4930').length,1);
 assert.equal(anaReviewRows(result.rows,'pending','19000002315').length,2);
});
test('opening an order selects its first meaningful filter instead of an empty pending list',()=>{
 assert.equal(anaReviewDefaultFilter(anaReviewCounts([row('LESS')])),'pending');
 assert.equal(anaReviewDefaultFilter(anaReviewCounts([row('EXTRA')])),'extra');
 assert.equal(anaReviewDefaultFilter(anaReviewCounts([row('BAD')])),'review');
 assert.equal(anaReviewDefaultFilter(anaReviewCounts([row('EQUAL')])),'complete');
 assert.equal(anaReviewDefaultFilter(anaReviewCounts([row('ZERO')])),'complete');
});
