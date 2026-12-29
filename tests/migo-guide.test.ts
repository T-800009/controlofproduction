import test from 'node:test';
import assert from 'node:assert/strict';
import {addStock,column,guideChecks,guideKey,nextOrder,nothingToPost,takeStock,type GuideCheck,type GuideOrder} from '../lib/migo-guide.ts';

const row=(op:string,material:string,pending:number|null,available:number|null,completion='pending')=>({op,material,description:'Peça '+material,unit:'PCS',required:4,pending,available,completion});
const A='19000009001',B='19000009002',C='19000009003';

test('MIGO guiada: separa o que tem saldo do que o SAP deixa vermelho e não inventa conta',()=>{
 const checks=guideChecks([row(A,'10000001-00',2,2),row(A,'10000002-00',3,2.999),row(A,'10000003-00',1,0),row(A,'10000004-00',1,-5),row(A,'10000005-00',0,9,'complete'),row(A,'10000006-00',null,9,'review'),row(A,'10000007-00',1,null),row(B,'10000001-00',1,2)] as never,'7000');
 const a=checks.get(A)!;
 assert.deepEqual([a.ready.map(item=>item.material),a.red.map(item=>[item.material,item.pending,item.free]),a.review],[['10000001-00'],[['10000002-00',3,2.999],['10000003-00',1,0],['10000004-00',1,0]],2]);
 assert.deepEqual([checks.get(B)!.ready.length,checks.get(C)],[1,undefined]);
 assert.deepEqual([nothingToPost(a),nothingToPost(undefined),nothingToPost({ready:[],red:a.red,review:0}),nothingToPost({ready:[],red:a.red,review:1})],[false,false,true,false],'com dúvida, a OP é aberta');
});
test('MIGO guiada: o que uma OP leva sai do saldo das próximas, e desfazer devolve',()=>{
 const rows=[row(A,'10000001-00',2,3),row(B,'10000001-00',2,3),row(B,'10000002-00',1,5)] as never,first=guideChecks(rows,'7000').get(A);
 const taken=takeStock({},'7000',first);assert.deepEqual(taken,{[guideKey('7000','10000001-00')]:2});
 assert.deepEqual(guideChecks(rows,'7000',addStock([taken])).get(B)!.red.map(item=>[item.material,item.free]),[['10000001-00',1]]);
 assert.equal(guideChecks(rows,'7001',addStock([taken])).get(B)!.red.length,0,'outro depósito é outro saldo');
 assert.equal(guideChecks(rows,'7000',addStock([])).get(B)!.red.length,0);
 assert.deepEqual(addStock([{x:0.1},{x:0.2,y:1}]),{x:0.3,y:1});
});
test('MIGO guiada: a próxima pula a feita, a pulada e a que só tem peça sem saldo, e repete a OP para o Recebedor',()=>{
 const queue:GuideOrder[]=[A,B,C].map(op=>({op,depot:'7000',bom:'BC12S01 1447',dataset:'a'})),empty:GuideCheck={ready:[],red:[{material:'1',description:'',unit:'PCS',pending:1,free:0}],review:0};
 assert.equal(nextOrder(queue,new Set(),()=>undefined)?.op,A,'BOM ainda não lida não é pulada');
 assert.equal(nextOrder(queue,new Set([A]),order=>order.op===B?empty:undefined)?.op,C);
 assert.equal(nextOrder(queue,new Set([A,B,C]),()=>undefined),undefined);
 assert.equal(column(A,3),[A,A,A].join('\r\n'));assert.equal(column(A,0),A);assert.equal(column(A,9999).split('\r\n').length,500);
});
