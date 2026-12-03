import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectOpItem,rowAppliesToOp} from '../lib/op-items.ts';
import {orderReport} from '../lib/report.ts';
import {shortageReport} from '../lib/shortages.ts';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {projectDemand} from '../lib/stock-projects.ts';
import {consumptionOf,summarizeUsage} from '../lib/usage.ts';
import type {Dataset} from '../lib/materials.ts';

const ops=['19000001001','19000001002','19000001003'];
const line=(id:string,quantity:number,scope?:string[])=>({id,material:'0001-A',description:'Peça de teste',unit:'PCS',classification:'C',required:quantity,consumption:Object.fromEntries(ops.map(op=>[op,null])),...(scope?{applicableOps:scope}:{})});
const base=(rows:any[]):Dataset=>({id:'consumo:op-items-test',name:'Teste',revision:'R1',source:'Synthetic',ops,rows,version:'v1',updatedAt:'2026-10-26'});

test('existência usa o vínculo com a OP, mantém zeros à esquerda e não inventa componentes fixos',()=>{
 const data=base([line('a',2,[ops[0]])]);
 const preview=inspectOpItem(data,'0001a');
 assert.deepEqual(preview.presentOps,[ops[0]]);
 assert.deepEqual(preview.missingOps,[ops[1],ops[2]]);
 assert.equal(preview.material,'0001-A');assert.equal(preview.reference?.quantity,2);
 assert.deepEqual(inspectOpItem(data,'1-A').presentOps,[]);
 assert.deepEqual(inspectOpItem(data,'11242550-00').presentOps,[]);
 assert.deepEqual(inspectOpItem(data,'11242550-00').missingOps,ops);
 assert.deepEqual(inspectOpItem(base([line('global',2)]),'0001-A').missingOps,[]);
 assert.equal(rowAppliesToOp({applicableOps:[]},ops[0]),false);
});

test('consumo e quantidade ficam restritos às OPs de cada inclusão, inclusive após nova leitura MB51',()=>{
 const data=base([line('a',2,[ops[0]]),line('b',5,[ops[1]])]);
 const joined=joinExcelMB51(data.rows,ops,ops.map((op,index)=>({Material:'0001-A',Ordem:op,Quantidade:index===1?-3:-1,'Tipo de movimento':'261',Centro:'BR02',UMB:'PCS'})));
 const report=shortageReport({...data,...joined},null,null);
 assert.deepEqual(report.allRows.map(row=>[row.op,row.required,row.consumed,row.pending]),[[ops[0],2,1,1],[ops[1],5,3,2]]);
 assert.equal(report.allRows.some(row=>row.op===ops[2]),false,'Nenhuma demanda criada na terceira OP');
 assert.equal(orderReport(joined.rows,ops[0])[0].required,2);
 assert.equal(orderReport(joined.rows,ops[1])[0].required,5);
 assert.deepEqual(orderReport(joined.rows,ops[2]),[]);
 const usage=summarizeUsage(joined.rows,ops);
 assert.equal(usage.materials,1);assert.deepEqual(usage.units,[['PCS',4]]);
 assert.equal(consumptionOf(joined.rows[0],ops).raw,1);
 assert.equal(summarizeUsage(joined.rows,[ops[2]]).materials,0);
});

test('Warehouse e 7000 × Projetos não multiplicam uma inclusão pelas outras OPs da BOM',()=>{
 const rows=[line('a',2,[ops[0]]),line('b',5,[ops[1]])];
 const result=projectDemand({id:'test',name:'Teste',revision:'R1',role:'active',ops,rows},new Set(),new Set());
 const item=[...result.demands.values()].find(item=>item.material==='0001-A')!;
 assert.equal(item.demand,7);assert.deepEqual(item.openOps,[ops[0],ops[1]]);
 const closed=projectDemand({id:'test',name:'Teste',revision:'R1',role:'active',ops,rows,statuses:{[ops[0]]:{status:'complete',updatedAt:''}}},new Set(),new Set());
 assert.equal([...closed.demands.values()].find(item=>item.material==='0001-A')?.demand,5);
});

