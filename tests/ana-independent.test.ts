import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildIndependentCheck} from '../lib/ana-independent.ts';
import {readAnaCheck,clearAnaCache} from '../lib/ana-client.ts';
test('classifies the same OP/material quantities as Ana, preserving net reversals and source-only orders',()=>{
 const kob=[{Ordem:'19000002315',Material:'A','Qtd.total entrada':5},{Ordem:'19000002315',Material:'A','Qtd.total entrada':-1},{Ordem:'19000002315',Material:'B','Qtd.total entrada':3},{Ordem:'19000002315',Material:'C','Qtd.total entrada':2},{Ordem:'19000002315',Material:'D','Qtd.total entrada':1},{Ordem:'19000002316',Material:'A','Qtd.total entrada':1}];
 const zpp=[{Ordem:'19000002315',Material:'A','BOM QTY':4},{Ordem:'19000002315',Material:'C','BOM QTY':1},{Ordem:'19000002315',Material:'D','BOM QTY':2},{Ordem:'19000002315',Material:'E','BOM QTY':2},{Ordem:'19000002317',Material:'A','BOM QTY':1}];
 const result=buildIndependentCheck(kob,zpp),rows=new Map(result.rows.filter(r=>r.op==='19000002315').map(r=>[r.material,r]));
 assert.equal(rows.get('A')?.statusLabel,'Sem diferenças');assert.equal(rows.get('B')?.statusLabel,'Consumo sem BOM');assert.equal(rows.get('C')?.statusLabel,'Consumo maior que BOM');assert.equal(rows.get('D')?.statusLabel,'Consumo menor que BOM');assert.equal(rows.get('E')?.statusLabel,'Sem consumo');assert.equal(rows.get('E')?.difference,-2);
 assert.deepEqual(result.orders,['19000002315','19000002316','19000002317']);assert.equal(result.rows.find(r=>r.op==='19000002317')?.statusLabel,'Base incompleta');
});
test('Sheets refresh requests only KOB1 and ZPP009',async()=>{
 const original=globalThis.fetch,urls:string[]=[];clearAnaCache();
 globalThis.fetch=async(input)=>{const url=String(input);urls.push(url);const zpp=url.includes('ZPP009');return new Response(JSON.stringify({valueRanges:(zpp?[['Ordem','1'],['Material','A'],['BOM QTY',2]]:[['Ordem','1'],['Material','A'],['Qtd.total entrada',1]]).map(column=>({values:column.map(v=>[v])}))}),{headers:{'X-Source-Format':'sheets-api'}});};
 try{const result=await readAnaCheck();assert.equal(result.rows[0].difference,-1);assert.deepEqual(urls.sort(),['/api/ana-source?sheet=KOB1','/api/ana-source?sheet=ZPP009']);}finally{globalThis.fetch=original;clearAnaCache();}
});
