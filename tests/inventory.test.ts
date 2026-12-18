import test from 'node:test';
import assert from 'node:assert/strict';
import {inventoryItems,countDifference} from '../lib/inventory.ts';
const row=(material:string,quantity:number,value:number,depot:string)=>({material,description:'TESTE '+material,unit:'PC',quantity,value,depot,center:'BR02'}) as any;
test('inventário ordena pelo valor e traz os postos',()=>{
 const items=inventoryItems([
  {depot:'7000',rows:[row('20000001-00',2,1000,'7000'),row('20000001-00',1,500,'7000'),row('20000002-00',5,9000,'7000'),row('20000003-00',0,0,'7000')]},
  {depot:'7001',rows:[row('20000001-00',4,3000,'7001')]},
 ],[{project:'BC12 · teste',rows:[{material:'20000001-00',posto:'P5',rack:'R1',location:''},{material:'20000001-00',posto:'P2',rack:'',location:''}] as any}]);
 assert.deepEqual(items.map(i=>i.key),['7000|20000002-00','7001|20000001-00','7000|20000001-00']);
 const a=items[2];
 assert.equal(a.quantity,3);assert.equal(a.value,1500);assert.equal(a.unitValue,500);
 assert.deepEqual(a.places.map(p=>p.posto),['P2','P5']);
 assert.equal(items[0].places.length,0);
 assert.deepEqual(countDifference(a,2),{quantity:-1,value:-500});
});
import {postoSheetRows} from '../lib/posto-sheet.ts';
test('lê a aba POSTO A POSTO da planilha com título acima do cabeçalho',()=>{
 const rows=postoSheetRows([
  ['Posto a posto unificado'],
  ['Posto','Uso no posto','SAP','Descrição','Qtd BC10 / posto','Qtd BC22 / posto','UM BC22'],
  ['P0','SÓ BC10','20000001-00','PARAFUSO TESTE','4','','Não informada'],
  ['P0,5','COMUM NO POSTO','20000002-00','ARRUELA TESTE','3','6','PCS'],
  ['','','','','','',''],
 ]);
 assert.deepEqual(rows,[
  {material:'20000001-00',posto:'P0',rack:'',location:'SÓ BC10 · Qtd BC10 4'},
  {material:'20000002-00',posto:'P0,5',rack:'',location:'COMUM NO POSTO · Qtd BC10 3 / BC22 6'},
 ]);
 const items=inventoryItems([{depot:'7000',rows:[row('20000002-00',10,100,'7000')]}],[{project:'Planilha',rows},{project:'BOM X',rows:[rows[1]]}]);
 assert.equal(items[0].places.length,1);assert.equal(items[0].places[0].project,'Planilha | BOM X');
});
import {etiquetasPostoSources} from '../lib/posto-sheet.ts';
test('lê o Posto a Posto do site de etiquetas com o endereço mapeado',()=>{
 const sources=etiquetasPostoSources({listas:[
  {projeto:'BC22',itens:[{posto:'P3',codigo:'20000001-00',partNumber:'PN-1',endereco:'Rack 4 nível B',qtde:'2',unidade:'PCS'},{posto:'P4',codigo:'',partNumber:'20000009-00',endereco:'',qtde:''},{posto:'',codigo:'x'}]},
  {projeto:'VAZIO',itens:[]},
 ]});
 assert.deepEqual(sources,[{project:'Etiquetas · BC22',rows:[
  {material:'20000001-00',posto:'P3',rack:'',location:'Rack 4 nível B · Qtd 2 PCS'},
  {material:'20000009-00',posto:'P4',rack:'',location:''},
 ]}]);
});
import {abcClasses} from '../lib/inventory.ts';
test('curva ABC por volume × valor: item barato com muito volume entra no A',()=>{
 const items=inventoryItems([{depot:'7000',rows:[
  row('20000001-00',1,5000,'7000'),   // caro, 1 peça
  row('20000002-00',5000,4000,'7000'),// barato (0,80) com muito volume
  row('20000003-00',2,600,'7000'),
  row('20000004-00',10,300,'7000'),
  row('20000005-00',1,100,'7000'),
 ]}],[]);
 const abc=abcClasses(items);
 assert.equal(abc.get('7000|20000001-00'),'A');
 assert.equal(abc.get('7000|20000002-00'),'A');
 assert.equal(abc.get('7000|20000003-00'),'B');
 assert.equal(abc.get('7000|20000005-00'),'C');
});

import {engineeringPartNumber} from '../lib/inventory.ts';
test('PN engenharia vem do prefixo da descrição antes do "_"',()=>{
 assert.equal(engineeringPartNumber('BC12S01-2105700AC_CONJ TOMADA RECARGA'),'BC12S01-2105700AC');
 assert.equal(engineeringPartNumber('BC10S01-8125230_GERENCIAMENTO BATERIA'),'BC10S01-8125230');
 assert.equal(engineeringPartNumber('Q1841245TF61KHP1.75_PARAFUSO Q1841245TF6'),'Q1841245TF61KHP1.75');
 assert.equal(engineeringPartNumber('RECIPIENTES PARA GASES COMPRIMIDOS SENDO'),'');
 assert.equal(engineeringPartNumber('MANGUEIRA DE BORRACHA EPDM 7MM'),'');
 assert.equal(engineeringPartNumber('PA66_ABRACADEIRA 8X400 _PA66 _PRE'),'');
 assert.equal(engineeringPartNumber('Selante _ J2JJGYW _ Cor original _ 300ML'),'');
});
