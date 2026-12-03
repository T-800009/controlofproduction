import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildAnaCheck} from '../lib/ana-check.ts';
import {buildAnaMigos} from '../lib/ana-migos.ts';
import {anaConsumptionAudit} from '../lib/ana-consumption-audit.ts';
const op='19000003579';
test('missing KOB1 material with a real MB51 posting is shown separately, never overwritten or called unconsumed',()=>{
 const source=buildAnaCheck([{Ordem:op,Material:'OTHER','Qtd.total entrada':1}],[{Ordem:op,Material:'20175085-00','BOM QTY':44,Unidade:'PCS'}]);
 const before=JSON.stringify(source),pairs=source.rows.map(r=>({op:r.op,material:r.material,unit:r.unit}));
 const data={...buildAnaMigos([{Ordem:'3579',Material:'2017508500',Quantidade:-22,'Tipo de movimento':'261',Centro:'BR02','UM básica':'PCS','Doc.material':'4900001','Ano doc.material':'2026','Item doc.material':'1'}],pairs),readAt:'2026-10-28'};
 const audit=anaConsumptionAudit(source.rows,data).get(op)!;
 assert.equal(audit.posted,1);assert.equal(audit.withoutKob,1);assert.equal(audit.reversed,0);assert.equal(JSON.stringify(source),before,'KOB1 and its difference/financial amount remain auditable');
 const missing=source.rows.find(r=>r.material==='20175085-00')!;assert.equal(missing.actual,null);assert.equal(missing.difference,-44);
});
test('MB51 reversal and uncertain unit are not forced to complete or positive consumption',()=>{
 const source=buildAnaCheck([{Ordem:op,Material:'TEST','Qtd.total entrada':0}],[{Ordem:op,Material:'TEST','BOM QTY':1,Unidade:'PCS'}]);
 const posting={Ordem:op,Material:'TEST',Quantidade:-1,'Tipo de movimento':'261',Centro:'BR02','UM básica':'PCS','Doc.material':'4900001','Ano doc.material':'2026','Item doc.material':'1'};
 const pairs=source.rows.map(r=>({op:r.op,material:r.material,unit:r.unit}));
 const reversed={...buildAnaMigos([posting,{...posting,Quantidade:1,'Tipo de movimento':'262','Doc.material':'4900002'}],pairs),readAt:''};
 assert.equal(anaConsumptionAudit(source.rows,reversed).get(op)!.reversed,1);
 const unknown={...buildAnaMigos([{...posting,'UM básica':''}],pairs),readAt:''};assert.equal(anaConsumptionAudit(source.rows,unknown).get(op)!.uncertain,1);assert.equal(anaConsumptionAudit(source.rows,null).get(op)!.posted,0);
});
