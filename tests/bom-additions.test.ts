import test from 'node:test';
import assert from 'node:assert/strict';
import {addFixedBomItems,FIXED_BOM_ITEMS} from '../lib/bom-additions.ts';

test('nenhuma quantidade global cria um componente fora da BOM ou da previsão SAP da OP',()=>{
 const original=[{material:'001-A',unit:'PCS'}];
 const rows=addFixedBomItems(original,['19000000001','19000000002']);
 assert.deepEqual(FIXED_BOM_ITEMS,[]);
 assert.deepEqual(rows,original);
 assert.equal(rows.some(row=>row.material==='11242550-00'),false);
});

test('does not duplicate Tirreno when BOM already contains it',()=>{
 const rows=addFixedBomItems([{material:'11242550-00',unit:'KG',required:15}],['19000000001']);
 assert.equal(rows.filter(row=>row.material==='11242550-00').length,1);
});

