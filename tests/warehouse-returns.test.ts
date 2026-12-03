import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateReturn, returnState, returnNotice, type ReturnData } from '../lib/warehouse-returns.ts';
const base:ReturnData={material:'TEST-001',unit:'PCS',target:10,physical:null,systemic:null,responsible:'Synthetic Warehouse',receivedBy:'',document:'',physicalDate:'',systemicDate:'',physicalConfirmed:false,systemicConfirmed:false,project:'BC12',op:'19000000001',note:''};
test('zero é quantidade conferida; campo vazio não vira zero; diferença não conclui',()=>{
 assert.equal(returnState(base),'pending');
 assert.equal(returnState({...base,physical:0}),'divergence');
 assert.equal(returnState({...base,physical:10,physicalConfirmed:true}),'systemic');
 assert.equal(returnState({...base,systemic:10,systemicConfirmed:true}),'physical');
 assert.notEqual(returnState({...base,physical:10,systemic:10,physicalConfirmed:true,systemicConfirmed:true}),'complete','não conclui sem documento, datas e recebedor');
 const done=validateReturn({...base,physical:10,systemic:10,physicalConfirmed:true,systemicConfirmed:true,receivedBy:'Synthetic',document:'4900000001/2026',physicalDate:'2026-10-28',systemicDate:'2026-10-28'});
 assert.equal(returnState(done),'complete');assert.equal(returnState({...done,physical:9}),'divergence');
});
test('validação impede quantidade inválida e confirmação sem evidências',()=>{
 for(const target of [-1,0,NaN,Infinity]) assert.throws(()=>validateReturn({...base,target}));
 assert.throws(()=>validateReturn({...base,physical:-1}));assert.throws(()=>validateReturn({...base,physicalConfirmed:true}));
 assert.throws(()=>validateReturn({...base,systemicConfirmed:true,systemic:10}));assert.throws(()=>validateReturn({...base,physicalDate:'2026-02-30'}));
 assert.equal(validateReturn(base).physical,null);
});
test('cobrança mantém recorte, quantidade global e divergência sem atribuir origem ao PN',()=>{
 const text=returnNotice('BC12','19000000001',[{material:'TEST-001',unit:'PCS',target:10}]);
 assert.match(text,/BC12/);assert.match(text,/19000000001/);assert.match(text,/TEST-001 — 10 PCS/);assert.match(text,/excedente global/);assert.match(text,/não comprova a origem/);assert.match(text,/sem aceite automático/);
});
