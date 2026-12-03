import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAnaMigos,anaMigoKey,anaMigoComparison } from '../lib/ana-migos.ts';
const pairs=[{op:'19000003533',material:'TEST-001',unit:'PCS'}];
const row=(patch:Record<string,unknown>={})=>({'Ordem':'0019000003533','Material':'TEST-001','Quantidade':-10,'Tipo de movimento':'261','Centro':'BR02','UM básica':'PCS','Doc.material':'490001','Ano doc.material':'2026','Item doc.material':'1','Depósito':'7000','Data de lançamento':'2026-10-28',...patch});
const key=anaMigoKey(pairs[0].op,pairs[0].material);
test('MIGOs por OP/material exatos: 261 menos 262, documentos e duplicatas',()=>{
 const data=buildAnaMigos([row(),row(),row({'Tipo de movimento':'262','Quantidade':2,'Doc.material':'490002'}),row({'Ordem':'19000003534'}),row({'Material':'TEST001'}),row({'Centro':'OTHER'})],pairs);
 const e=data.evidence[key];assert.equal(e.issued,10);assert.equal(e.reversed,2);assert.equal(e.net,8);assert.equal(e.documents.length,2);assert.equal(e.duplicates,1);assert.equal(data.count,2);assert.equal(anaMigoComparison(e,8).state,'match');assert.equal(anaMigoComparison(e,10).delta,-2);
});
test('101/311 aparecem como contexto e não entram no consumo; não infere ligação por PN parecido',()=>{
 const data=buildAnaMigos([row({'Tipo de movimento':'101','Quantidade':1}),row({'Tipo de movimento':'311','Quantidade':20,'Doc.material':'490002'})],pairs);
 const e=data.evidence[key];assert.equal(e.count,2);assert.equal(e.otherCount,2);assert.equal(e.net,null);assert.equal(anaMigoComparison(e,1).state,'absent');
 assert.equal(buildAnaMigos([row({'Material':'TEST001'})],pairs).count,0);
});
test('conflito, unidade, documento sem identidade e quantidade desconhecida suspendem soma',()=>{
 for(const rows of [[row(),row({'Quantidade':11})],[row({'UM básica':'KG'})],[row({'Quantidade':''})],[row({'Doc.material':''})]]){const e=buildAnaMigos(rows,pairs).evidence[key];assert.equal(e.net,null);assert.ok(e.issues.length);assert.equal(anaMigoComparison(e,10).state,'review');}
 const e=buildAnaMigos([row({'UM básica':'UN','Quantidade':'10-'})],pairs).evidence[key];assert.equal(e.net,10);
});
test('ausência e OP semelhante não viram consumo zero confirmado',()=>{
 assert.equal(buildAnaMigos([row({'Ordem':'3533'})],[...pairs,{...pairs[0],op:'19000013533'}]).count,0);assert.equal(anaMigoComparison(undefined,0).state,'absent');assert.equal(anaMigoComparison(undefined,0).delta,null);
 const e=buildAnaMigos([row(),row({'Tipo de movimento':'262','Doc.material':'490002','Quantidade':10})],pairs).evidence[key];assert.equal(e.net,0);assert.equal(anaMigoComparison(e,0).state,'match');
});

test('same numeric SAP separator and unique short OP formats as BOM × OP; no stale key moves a native posting',()=>{
 const pairs=[{op:'19000003579',material:'20175085-00',unit:'PCS'}];
 const input=row({Material:'2017508500',Ordem:'3579','NEW COD':'invalid-key'});
 const data=buildAnaMigos([input],pairs),e=data.evidence[anaMigoKey(pairs[0].op,pairs[0].material)];
 assert.equal(data.count,1);assert.equal(e.net,10);assert.equal(e.documents[0].sourceOp,'3579');assert.equal(e.documents[0].sourceMaterial,'2017508500');
 assert.equal(buildAnaMigos([row({Material:'2017508500',Ordem:'19000009999','NEW COD':'201750850019000003579'})],pairs).count,0);
 const ambiguous=[...pairs,{...pairs[0],material:'2017508500'}];
 assert.equal(buildAnaMigos([row({Material:'20175-08500',Ordem:'3579'})],ambiguous).count,0);
});

test('NEW COD fallback only when both native fields are empty, matching BOM × OP',()=>{
 const input=row({Material:'',Ordem:'','NEW COD':'TEST00119000003533'});
 assert.equal(buildAnaMigos([input],pairs).count,1);
 assert.equal(buildAnaMigos([{...input,Ordem:'19000009999'}],pairs).count,0);
});
