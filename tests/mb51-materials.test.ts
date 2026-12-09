import {test} from 'node:test';
import assert from 'node:assert/strict';
import {joinExcelMB51} from '../lib/excel-mb51.ts';
import {mb51MaterialRows} from '../lib/mb51-materials.ts';
import {movementKey} from '../lib/mb51-evidence.ts';
import {shortageReport} from '../lib/shortages.ts';
import {applyPartFlags,flagsMap} from '../lib/part-flags.ts';
import type {Dataset,Row} from '../lib/materials.ts';

const ops=['19000001001','19000001002'];
const base:Dataset={id:'consumo:materials',name:'Teste',revision:'R1',source:'Synthetic',ops,rows:[
 {id:'a',material:'0001-A',description:'Peça da BOM',unit:'PCS',classification:'C',required:3},
 {id:'manual',material:'MANUAL-1',description:'Inclusão por OP',unit:'PCS',classification:'A',required:2,applicableOps:[ops[1]]}
]};
const posting=(material:string,op:string,quantity:number,doc:string,type=261):Row=>({Material:material,Ordem:op,Quantidade:quantity,'Tipo de movimento':type,Centro:'BR02','UM básica':'PCS','Doc.material':doc,'Item doc.material':1,'Ano doc.material':2026,'Data de lançamento':'Date(2026,9,26)',Depósito:7000,'Texto breve material':'Descrição SAP'});

test('todos os materiais inclui atendidos, diferenças, inclusão por OP e MB51 fora da BOM sem criar demanda',()=>{
 const data={...base,...joinExcelMB51(base.rows,ops,[posting('0001-A',ops[0],3,'490001'),posting('0001-A',ops[1],1,'490002'),posting('MANUAL-1',ops[1],2,'490003'),posting('EXTRA-1',ops[0],4,'490004')])};
 const report=shortageReport(data,null,null);
 const rows=mb51MaterialRows(data,report.allRows);
 assert.equal(rows.length,4);
 assert.deepEqual(rows.filter(row=>!row.mb51Only).map(row=>[row.op,row.material,row.completion]),[[ops[0],'0001-A','complete'],[ops[1],'0001-A','pending'],[ops[1],'MANUAL-1','complete']]);
 const extra=rows.find(row=>row.mb51Only)!;
 assert.deepEqual([extra.material,extra.op,extra.description,extra.required,extra.pending,extra.consumed],['EXTRA-1',ops[0],'Descrição SAP',null,null,4]);
 assert.ok(extra.mb51Search.includes('490004'));
 assert.equal(report.allRows.length,3);assert.equal(report.rows.length,1,'SAP fora da BOM não altera pedidos Warehouse');
 assert.equal(rows.some(row=>row.material==='MANUAL-1'&&row.op===ops[0]),false);
});

test('todos os documentos MIGO são mantidos após o quinto, com estornos e deduplicação por documento/ano/item',()=>{
 const movements=Array.from({length:8},(_,index)=>posting('0001-A',ops[0],1,'49000'+index));
 movements.push({...movements[7]},posting('0001-A',ops[0],2,'490009',262),posting('OUTSIDE-OP','19000001999',5,'490010'),posting('OUTSIDE-PLANT',ops[0],5,'490011'));
 movements.at(-1)!.Centro='BR01';
 const data={...base,...joinExcelMB51(base.rows,ops,movements)};
 const evidence=data.mb51Evidence[movementKey('0001-A',ops[0])];
 assert.deepEqual([evidence.count,evidence.documents.length,evidence.issued,evidence.reversed,evidence.net,evidence.duplicates],[9,9,8,2,6,1]);
 assert.equal(evidence.documents.at(-1)?.quantity,-2);assert.equal(evidence.documents.at(-1)?.year,'2026');
 const rows=mb51MaterialRows(data,shortageReport(data,null,null).allRows);
 assert.ok(rows.find(row=>row.material==='0001-A'&&row.op===ops[0])!.mb51Search.includes('490009'));
 assert.equal(rows.some(row=>row.mb51Only),false,'OPs de outro modelo e outros centros não entram');
 assert.equal(rows.find(row=>row.op===ops[1])!.completion,'review','OP sem movimentos continua para conferência');
});

test('materiais removidos não retornam como extras e unidades inválidas continuam desconhecidas',()=>{
 const movements=[posting('0001-A',ops[0],1,'490001'),{...posting('EXTRA-KG',ops[0],1,'490002'),'UM básica':'KG'},posting('EXTRA-KG',ops[0],1,'490003')];
 const data={...base,...joinExcelMB51(base.rows,ops,movements)};
 const report=applyPartFlags(shortageReport(data,null,null),flagsMap([{material:'0001-A',removed:true,kit:false}]));
 const rows=mb51MaterialRows(data,report.allRows,report.removedParts.map(part=>part.material));
 assert.equal(rows.some(row=>row.material==='0001-A'),false);
 const extra=rows.find(row=>row.material==='EXTRA-KG')!;
 assert.equal(extra.consumed,null);assert.equal(extra.unit,'');
 assert.match(data.mb51Evidence[movementKey(extra.material,extra.op)].issue,/unidades/);
});


test('usuário SAP é preservado por documento e pode ser localizado na busca de materiais',()=>{
 const data={...base,...joinExcelMB51(base.rows,ops,[{...posting('0001-A',ops[0],3,'490001'),'Nome do usuário':'OPERADOR_A'},{...posting('0001-A',ops[0],1,'490002',262),'Nome do usuário':'OPERADOR_B'}])};
 const ev=data.mb51Evidence[movementKey('0001-A',ops[0])];
 assert.deepEqual(ev.documents.map(doc=>doc.user),['OPERADOR_A','OPERADOR_B']);
 const row=mb51MaterialRows(data,shortageReport(data,null,null).allRows).find(row=>row.material==='0001-A'&&row.op===ops[0])!;
 assert.ok(row.mb51Search.includes('operador_a'));assert.ok(row.mb51Search.includes('operador_b'));assert.equal(ev.net,2);
});
