// MB51 unificada: arquivo importado + conector + planilha, sem contar o mesmo documento duas vezes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeMb51,documentKey} from '../lib/mb51-merge.ts';
import {joinExcelMB51} from '../lib/excel-mb51.ts';

const op='19000009101';
const sheet=[
 {Ordem:Number(op),Material:'TEST-001',Quantidade:-2,'Tipo de movimento':261,Centro:'BR02','Doc.material':4900000001,'Item doc.material':1,'Data de lançamento':'2026-12-01'},
 {Ordem:Number(op),Material:'TEST-001',Quantidade:-2,'Tipo de movimento':261,Centro:'BR02','Doc.material':4900000001,'Item doc.material':1,'Data de lançamento':'2026-12-01'},
];
const file=[
 {Empresa:'BR00',Centro:'BR02',Ordem:op,Material:'TEST-001','Texto breve material':'PEÇA','Tipo de movimento':'261',Quantidade:-2,'Doc.material':'4900000001','Item doc.material':'0001','Data de lançamento':'2026-12-01'},
 {Empresa:'BR00',Centro:'BR02',Ordem:op,Material:'TEST-002','Texto breve material':'PEÇA 2','Tipo de movimento':'261',Quantidade:-6,'Doc.material':'4900000099','Item doc.material':'1','Data de lançamento':'2026-12-11'},
];

test('mesmo documento em formatos diferentes conta uma vez; o que só está no arquivo novo entra',()=>{
 assert.equal(documentKey(sheet[0]),documentKey(file[0]));
 const merged=mergeMb51([{rows:file,label:'arquivo'},{rows:sheet,label:'planilha'}]);
 assert.equal(merged.rows.length,2);
 assert.deepEqual(merged.perSource.map(p=>p.added),[2,0]);
 const bom=[{material:'TEST-001',unit:'PCS',required:2},{material:'TEST-002',unit:'PCS',required:6}];
 const joined=joinExcelMB51(bom,[op],merged.rows,true);
 assert.deepEqual(joined.rows.map(r=>r.consumption[op]),[2,6]);
});

test('planilha mais nova que o arquivo também soma (a ordem das leituras não esconde lançamentos)',()=>{
 const newer=[...sheet,{Ordem:op,Material:'TEST-003',Quantidade:-1,'Tipo de movimento':262,Centro:'BR02','Doc.material':'4900000200','Item doc.material':'1','Data de lançamento':'2026-12-14'}];
 const merged=mergeMb51([{rows:file,label:'arquivo'},{rows:newer,label:'planilha'}]);
 assert.equal(merged.rows.length,3);
});

test('linhas sem documento valem só da primeira leitura que as tiver; leitura sem colunas vira aviso',()=>{
 const docless=[{Ordem:op,Material:'TEST-001',Quantidade:-1,'Tipo de movimento':261}];
 const merged=mergeMb51([{rows:docless,label:'a'},{rows:docless,label:'b'},{rows:[{X:1}],label:'quebrada'}]);
 assert.equal(merged.rows.length,1);assert.equal(merged.withoutDocument,1);
 assert.match(merged.perSource[2].error||'',/coluna Ordem/);
});
