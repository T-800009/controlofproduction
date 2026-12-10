import {test} from 'node:test';
import assert from 'node:assert/strict';
import {markOkRows,shortageReport} from '../lib/shortages.ts';
import {manualCheckKey,warehouseReport} from '../lib/warehouse.ts';
const material={id:'1',material:'001-A',unit:'PCS',classification:'C',required:5,consumption:{'OP1':0,'OP2':1}};
const bom:any={id:'test',name:'Test',revision:'',source:'',rows:[material],ops:['OP1','OP2']};
const stock=(qty:any,unit='PCS',center='BR02'):any=>({rows:[{material:'001-A',quantity:qty,unit,center}]});
test('COOIS completion and missing order records no longer change BOM x MB51',()=>{
 const plain=shortageReport(bom,stock(0),null);
 for(const coois of [[{op:'OP1',completed:true,physicalFinalized:true}],[]]){
  const result=shortageReport({...bom,coois},stock(0),null);
  assert.deepEqual(result.rows,plain.rows);assert.equal(result.sapPending.length,0);assert.equal(result.reviewRows.length,0);
 }
});
test('looks up the current balance independently for each order',()=>{const r=shortageReport(bom,stock(6),stock(10)).rows;assert.equal(r[0].request,0);assert.equal(r[1].available,6);assert.equal(r[1].request,0);assert.match(r[0].action,/Não precisa solicitar ao 2000/);assert.match(r[1].action,/Não precisa solicitar ao 2000/);});
test('1500 does not automatically cover 7000',()=>assert.equal(shortageReport(bom,stock(0),stock(100)).rows[0].request,5));
test('missing, empty or invalid stock stays unknown',()=>{for(const s of [null,{rows:[]},stock(null),stock(2,'KG')])assert.equal(shortageReport(bom,s as any,stock(0)).rows[0].request,null);});
test('stock from other centers does not cover BR02',()=>assert.equal(shortageReport(bom,stock(10,'PCS','BR01'),null).rows[0].request,5));
test('aggregates same SAP and unit across stock locations',()=>{const s=stock(3);s.rows.push({...s.rows[0],quantity:2});assert.equal(shortageReport(bom,s,null).rows[0].request,0)});
test('incomplete consumption requires review and repeated BOM lines are summed once per SAP',()=>{const b={...bom,rows:[{...material,consumption:{OP1:null,OP2:0}}]};assert.equal(shortageReport(b,stock(10),null).unknown,1);const r=shortageReport({...bom,rows:[material,material]},stock(10),null);assert.equal(r.unknown,0);assert.equal(r.rows.length,2);assert.equal(r.rows[0].required,10);assert.equal(r.rows[0].consumed,0);assert.equal(r.rows[0].request,0);assert.equal(r.rows[1].request,0);});
test('SAP leading zeros are preserved and distinct',()=>{const s=stock(10);s.rows[0].material='1-A';assert.equal(shortageReport(bom,s,null).rows[0].request,5);});
test('negative stock is not available; missing 1500 does not hide known 7000',()=>{const r=shortageReport(bom,stock(-2),null).rows[0];assert.equal(r.available,0);assert.equal(r.request,5);assert.equal(r.s1500,null);});
test('BOM x SAP keeps fully consumed materials out of shortages and exposes them as complete',()=>{const b={...bom,rows:[{...material,consumption:{OP1:5,OP2:5}}]};const r=shortageReport(b,stock(0),null);assert.equal(r.rows.length,0);assert.equal(r.completed.length,2);assert.equal(r.completed[0].pending,0);assert.match(r.completed[0].action,/100% concluído/);});
test('SCRAP PROCESS closes a missing BOM piece and is counted only once',()=>{
 const b={...bom,rows:[{...material,required:5,consumption:{OP1:4,OP2:0}}],ops:['OP1']};
 const r=shortageReport({...b,scrap:[{Material:'001-A',OP:'OP1',Quantidade:1}]},stock(0),null);
 assert.equal(r.rows.length,0);
 assert.equal(r.completed.length,1);
 assert.equal(r.completed[0].consumed,4);
 assert.equal(r.completed[0].consumedWithScrap,5);
 assert.equal(r.completed[0].scrapApplied,1);
});
test('duplicate SCRAP rows do not double the quantity',()=>{
 const b={...bom,rows:[{...material,required:5,consumption:{OP1:4}}],ops:['OP1']};
 const r=shortageReport({...b,scrap:[{Material:'001-A',OP:'OP1',Quantidade:1},{Material:'001-A',OP:'OP1',Quantidade:1}]},stock(0),null);
 assert.equal(r.completed.length,1);
 assert.equal(r.completed[0].consumedWithScrap,5);
 assert.equal(r.completed[0].scrapStatus,'scrap-duplicate');
});

test('consumption above the BOM is attended, not a false review',()=>{
 const b={...bom,rows:[{...material,required:1,consumption:{OP1:2}}],ops:['OP1'],coois:undefined};
 const r=shortageReport(b,stock(0),null);
 assert.equal(r.reviewRows.length,0);
 assert.equal(r.rows.length,0);
 assert.equal(r.completed.length,1);
 assert.equal(r.completed[0].overage,true);
});

test('SCRAP can close a line when MB51 has no reliable quantity',()=>{
 const b={...bom,rows:[{...material,required:1,consumption:{OP1:null}}],ops:['OP1']};
 const r=shortageReport({...b,scrap:[{Material:'001-A',OP:'OP1',Quantidade:1}]},stock(0),null);
 assert.equal(r.reviewRows.length,0);
 assert.equal(r.completed.length,1);
 assert.equal(r.completed[0].consumedWithScrap,1);
});

for(const classification of ['A','B','C'])test(`${classification}: 7000 covers first; 2000 is only a transfer source`,()=>{
 const source={...bom,ops:['OP1'],rows:[{...material,classification,consumption:{OP1:1}}]};
 const cases=[
  {production:6,warehouse:0,request:0,transfer:0,missing:0,state:'covered_7000'},
  {production:0,warehouse:6,request:4,transfer:4,missing:0,state:'transfer_2000'},
  {production:1,warehouse:3,request:3,transfer:3,missing:0,state:'transfer_2000'},
  {production:1,warehouse:1,request:3,transfer:1,missing:2,state:'short_both'},
  {production:0,warehouse:0,request:4,transfer:0,missing:4,state:'short_both'},
  {production:-5,warehouse:2,request:4,transfer:2,missing:2,state:'short_both'},
 ];
 for(const scenario of cases){
  const line=shortageReport(source,stock(scenario.production),stock(999),stock(scenario.warehouse)).rows[0];
  assert.equal(line.consumed,1);assert.equal(line.pending,4,'Stock must not invent a consumption posting');
  assert.equal(line.s7000,scenario.production);assert.equal(line.s2000,scenario.warehouse);
  assert.equal(line.request,scenario.request);assert.equal(line.transferable2000,scenario.transfer);assert.equal(line.uncoveredBoth,scenario.missing);assert.equal(line.stockSituation,scenario.state);
  assert.equal(line.covered+line.transferable2000+line.uncoveredBoth,4,'Every pending unit has one disposition, without double counting');
  if(scenario.request===0)assert.match(line.action,/Não precisa solicitar ao 2000/);
  if(scenario.warehouse>0&&scenario.production===0)assert.doesNotMatch(line.action,/Não precisa solicitar/);
 }
});

test('unknown source balances stay unknown, except an unnecessary 2000 after sufficient 7000',()=>{
 const first=shortageReport(bom,stock(5),null,null).rows[0];assert.equal(first.request,0);assert.equal(first.uncoveredBoth,0);assert.equal(first.stockSituation,'covered_7000');
 for(const warehouse of [null,stock(null),stock(99,'KG')]){
  const line=shortageReport(bom,stock(2),null,warehouse).rows[0];assert.equal(line.request,3);assert.equal(line.transferable2000,null);assert.equal(line.uncoveredBoth,null);assert.equal(line.stockSituation,'check_stock');
 }
 const line=shortageReport(bom,null,null,stock(99)).rows[0];assert.equal(line.request,null);assert.equal(line.s2000,99);assert.equal(line.stockSituation,'check_stock');
});

test('wrong-depot and wrong-unit balances never become production stock',()=>{
 const warehouse={...stock(100),id:'2000'};assert.equal(shortageReport(bom,warehouse,null,warehouse).rows[0].request,null);
 const mixed=stock(2);mixed.rows.push({...mixed.rows[0],quantity:99,depot:'2000'});assert.equal(shortageReport(bom,mixed,null,stock(1)).rows[0].s7000,2);
 const unitMismatch=shortageReport(bom,stock(100,'KG'),null,stock(100)).rows[0];assert.equal(unitMismatch.s7000,null);assert.equal(unitMismatch.request,null);
});

import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {summarizeOpProgress,progressLabel} from '../lib/op-progress.ts';
test('an OP absent from the MB51 is incomplete, not zero consumption and hundreds of shortages',()=>{
 const source={...bom,ops:['19000002315','19000002316'],rows:[{...material,required:5}]};
 const joined=joinExcelMB51(source.rows,source.ops,[{Material:'001-A',Ordem:'19000002315',Quantidade:-5,'Tipo de movimento':261}]);
 assert.equal(joined.rows[0].consumption['19000002316'],0,'Raw SUMIFS is preserved for auditing');
 assert.deepEqual(joined.mb51OrderCoverage,{'19000002315':1,'19000002316':0});
 const report=shortageReport({...source,...joined},stock(0),null,stock(0));
 assert.equal(report.rows.length,0);assert.equal(report.completed.length,1);assert.equal(report.reviewRows.length,1);
 assert.equal(report.reviewRows[0].request,null);assert.equal(report.reviewRows[0].pending,null);assert.match(report.reviewRows[0].action,/sem movimentos 261\/262/);
 const graph=summarizeOpProgress(report.allRows,source.ops);assert.equal(graph[1].pending,0);assert.equal(graph[1].classes.C.percent,null);assert.equal(progressLabel(graph[1].classes.C),'—');
});

test('an actually consumed material stays complete even when both stocks are zero',()=>{
 const source={...bom,ops:['OP1'],rows:[{...material,consumption:{OP1:5}}]};
 const report=shortageReport(source,stock(0),null,stock(0));assert.equal(report.rows.length,0);assert.equal(report.completed[0].request,0);assert.equal(report.completed[0].uncoveredBoth,0);
});

test('item marcado OK (ADM) ou de OP concluída: não pede ao 2000 e conta 100% no gráfico, sem sumir da lista',()=>{
 const b={...bom,rows:[{...material,classification:'C',required:5,consumption:{OP1:0,OP2:1}},{...material,id:'2',material:'002-B',classification:'C',required:2,consumption:{OP1:2,OP2:2}}]};
 const s2000:any={rows:[{material:'001-A',quantity:80,unit:'PCS',center:'BR02'}]};
 const base=shortageReport(b,stock(0),null,s2000);
 assert.deepEqual(base.rows.map(row=>[row.op,row.stockSituation]),[['OP1','transfer_2000'],['OP2','transfer_2000']]);
 const checks={[manualCheckKey(base.rows[1])]:true};
 const statuses:any={OP1:{status:'complete',updatedAt:'2026-10-13'}};
 const marked=markOkRows(base,checks,statuses);
 assert.equal(marked.rows.length,2,'continuam na lista (auditoria)');
 assert.deepEqual(marked.rows.map(row=>[row.op,row.okMark,row.stockSituation,row.request,row.transferable2000]),[['OP1','op','ok_marked',0,0],['OP2','manual','ok_marked',0,0]]);
 assert.equal(marked.rows[0].pending,5,'a diferença SAP continua registrada');
 assert.equal(base.rows[0].okMark,undefined,'o relatório original não muda');
 // gráfico: OP concluída e item OK contam como atendidos → 100%
 const progress=summarizeOpProgress(marked.allRows,['OP1','OP2']);
 assert.deepEqual(progress.map(item=>[item.op,item.classes.C.percent,item.complete]),[['OP1',100,true],['OP2',100,true]]);
 assert.deepEqual(summarizeOpProgress(base.allRows,['OP1','OP2']).map(item=>item.classes.C.percent),[50,50],'sem marcação: 1 de 2 itens');
 // Warehouse continua sem pedir nada desses itens
 assert.equal(warehouseReport(marked.allRows,statuses,checks).items.length,0);
 assert.equal(markOkRows(base,{},{}),base,'sem marcação, o mesmo objeto (sem recalcular)');
});

test('BOM × OP isolada: MB51 261/262 é a única fonte de consumo; saldo e SCRAP não fecham a peça',()=>{
 const op='19000002315', other='19000002316';
 const source={...bom,ops:[op,other],rows:[{...material,required:5}]};
 const movements=[
  {Material:material.material,Ordem:op,Quantidade:5,'Tipo de movimento':261},
  {Material:material.material,Ordem:op,Quantidade:2,'Tipo de movimento':262},
  {Material:material.material,Ordem:other,Quantidade:5,'Tipo de movimento':261}
 ];
 const joined=joinExcelMB51(source.rows,source.ops,movements);
 const data={...source,...joined,scrap:[{Material:material.material,OP:op,Quantidade:2}]};
 const report=shortageReport(data,stock(99),null,stock(99),null,true);
 assert.equal(report.rows.length,1);
 assert.equal(report.rows[0].op,op);
 assert.equal(report.rows[0].consumedWithScrap,3);
 assert.equal(report.rows[0].pending,2);
 assert.equal(report.rows[0].request,0);
 assert.equal(report.completed[0].op,other);
 assert.equal(report.completed[0].pending,0);
});

test('MB51 isolada: uma extração Google de um único material não gera centenas de faltas falsas',()=>{
 const op='19000004012';
 const rows=Array.from({length:50},(_,i)=>({...material,id:String(i),material:'TEST-'+i,required:1}));
 const joined=joinExcelMB51(rows,[op],[{Material:'TEST-0',Ordem:op,Quantidade:1,'Tipo de movimento':261}],true);
 const data={...bom,...joined,mb51SourceByOp:{[op]:{source:'Google Sheets',readAt:'2026-12-10'}}};
 const report=shortageReport(data,stock(100),null,stock(100),null,true);
 assert.equal(report.completed.length,1);
 assert.equal(report.rows.length,0);
 assert.equal(report.reviewRows.length,49);
 assert.deepEqual(report.sparseMb51Orders,[op]);
 assert.equal(report.reviewRows[0].consumed,null);
 assert.equal(report.reviewRows[0].request,null);
 const full=shortageReport({...data,mb51SourceByOp:undefined},null,null,null,null,true);
 assert.equal(full.rows.length,49);
});
