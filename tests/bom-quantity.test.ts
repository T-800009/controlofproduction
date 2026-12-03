import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bomQuantityForOp} from '../lib/bom-quantity.ts';
import {orderReport} from '../lib/report.ts';
import {shortageReport} from '../lib/shortages.ts';
import {projectDemand,stockProjectsReport} from '../lib/stock-projects.ts';
import {joinExcelMB51} from '../lib/excel-mb51.ts';

const ops=['19000001001','19000001002'];
const row:any={id:'1',material:'001-A',description:'Peça',unit:'PCS',classification:'C',required:2,consumption:{[ops[0]]:1,[ops[1]]:1}};
const corrected={...row,bomQuantityOverrides:{[ops[0]]:{quantity:7,changeId:'correction'}}};
const bom:any={id:'consumo:test',name:'Teste',revision:'R1',source:'Teste',ops,rows:[corrected,{...row,id:'2',required:3}]};
const stock:any={id:'7000',name:'7000',revision:'',source:'',rows:[{material:row.material,unit:row.unit,depot:'7000',center:'BR02',quantity:2}]};

test('a correção substitui o total consolidado uma vez e recalcula a diferença e o Warehouse por OP',()=>{
 const result=shortageReport(bom,stock,null);
 const one=result.allRows.find(r=>r.op===ops[0])!,two=result.allRows.find(r=>r.op===ops[1])!;
 assert.equal(one.required,7);assert.equal(one.originalRequired,5);assert.equal(one.pending,6);assert.equal(one.request,4);
 assert.equal(two.required,5);assert.equal(two.pending,4);assert.equal(two.request,2);assert.equal(two.quantityCorrected,undefined);
 assert.equal(bom.rows[0].required,2);assert.equal(bom.rows[1].required,3);
 assert.equal(orderReport(bom.rows,ops[0])[0].required,7);
 assert.equal(orderReport(bom.rows,ops[1])[0].required,5);
});

test('atualizar os movimentos MB51 mantém a correção e usa o consumo SAP atual',()=>{
 const joined=joinExcelMB51(bom.rows,ops,[{Material:'001-A',Ordem:ops[0],Quantidade:6,'Tipo de movimento':261,Centro:'BR02'}]);
 const result=shortageReport({...bom,rows:joined.rows},stock,null).allRows.find(r=>r.op===ops[0])!;
 assert.equal(result.required,7);assert.equal(result.consumed,6);assert.equal(result.pending,1);
 assert.deepEqual((joined.rows[0] as any).bomQuantityOverrides,corrected.bomQuantityOverrides);
});

test('descrição corrigida é aplicada por OP e permanece após atualizar a MB51 sem alterar a quantidade',()=>{
 const descriptionRow={...corrected,bomQuantityOverrides:{[ops[0]]:{description:'Descrição corrigida',changeId:'description'}}};
 const joined=joinExcelMB51([descriptionRow,{...row,id:'duplicate',required:3}],ops,[{Material:'001-A',Ordem:ops[0],Quantidade:2,'Tipo de movimento':261,Centro:'BR02','Texto breve material':'Texto SAP diferente'}]);
 const data={...bom,rows:joined.rows},report=shortageReport(data,stock,null);
 const one=report.allRows.find(r=>r.op===ops[0])!,two=report.allRows.find(r=>r.op===ops[1])!;
 assert.equal(one.description,'Descrição corrigida');assert.equal(one.originalDescription,'Peça');assert.equal(one.descriptionCorrected,true);
 assert.equal(one.required,5);assert.equal(one.consumed,2);assert.equal(one.quantityCorrected,undefined);
 assert.equal(two.description,'Peça');assert.equal(two.descriptionCorrected,undefined);assert.equal(two.required,5);
 assert.equal(orderReport(joined.rows,ops[0])[0].description,'Descrição corrigida');assert.equal(data.rows[0].description,'Peça');
});

test('quantidade zero é válida e correções não vazam para materiais, unidades ou OPs diferentes',()=>{
 const zero={...corrected,bomQuantityOverrides:{[ops[0]]:{quantity:0,changeId:'zero'}}};
 const report=shortageReport({...bom,rows:[zero,{...row,material:'002-A'}]},stock,null);
 assert.equal(report.completed.find(r=>r.op===ops[0])!.required,0);
 assert.equal(report.allRows.find(r=>r.material==='002-A'&&r.op===ops[0])!.required,2);
 assert.equal(bomQuantityForOp(zero,ops[1]),2);
 assert.equal(bomQuantityForOp({...row,bomQuantityOverrides:{[ops[0]]:{quantity:-1}}},ops[0]),2);
});

test('7000 × projetos considera a quantidade corrigida com e sem leitura MB51',()=>{
 const project:any={...bom,role:'active'};
 const full=projectDemand(project).demands.get(JSON.stringify(['001-A','pcs']))!;
 assert.equal(full.demand,12);assert.equal(full.perOp,null);
 const consumption=shortageReport(bom,stock,null).allRows;
 assert.equal(projectDemand({...project,consumption}).demands.get(JSON.stringify(['001-A','pcs']))!.demand,10);
 const comparison=stockProjectsReport(stock,[project]).items.find(item=>item.material==='001-A')!.bomComparison;
 assert.equal(comparison.matches[0].quantities[0].perOp,null,'Não informa a quantidade original como se fosse comum às OPs');
 const same={...project,rows:bom.rows.map((r:any)=>({...r,bomQuantityOverrides:Object.fromEntries(ops.map(op=>[op,{quantity:7,changeId:'all'}]))}))};
 assert.equal(stockProjectsReport(stock,[same]).items.find(item=>item.material==='001-A')!.bomComparison.matches[0].quantities[0].perOp,7);
});
