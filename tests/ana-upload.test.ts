import {test} from 'node:test';
import assert from 'node:assert/strict';
import {anaUploadRows,anaUploadedCheck} from '../lib/ana-upload.ts';
test('arquivos SAP com título e grupos mantêm separadores e conferem sem COOIS',()=>{
 const kob=anaUploadRows([['Relatório SAP'],[],['Ordem','Material','Qtd.total entrada'],['19000003579','10004930-00',1]],'KOB1');
 const zpp=anaUploadRows([['Pro. No.','SAP No.','BOM QTY'],['19000003579','10004930-00',1],[],['','99999',3]],'ZPP009');
 const result=anaUploadedCheck(kob,zpp);
 assert.equal(result.rows.length,1);assert.equal(result.rows[0].difference,0);assert.equal(result.rows[0].cooisReported,false);
 assert.equal(result.diagnostics.zppWithoutOrder,1);assert.equal(result.sourceCounts.COOIS,0);
});
test('rejeita arquivo de fonte errada, vazio e cabeçalho duplicado',()=>{
 assert.throws(()=>anaUploadRows([['Ordem','Material','BOM QTY'],['123','456',1]],'KOB1'));
 assert.throws(()=>anaUploadRows([['Ordem','Material','Qtd.total entrada']],'KOB1'));
 assert.throws(()=>anaUploadRows([['Ordem','Material','Material','Qtd.total entrada'],['123','456','789',1]],'KOB1'));
});
test('não elimina linhas iguais que podem representar lançamentos legítimos',()=>{
 const kob=anaUploadRows([['Ordem','Material','Qtd.total entrada'],['123','456',1],['123','456',1]],'KOB1');
 const zpp=anaUploadRows([['Ordem','Material','BOM QTY'],['123','456',2]],'ZPP009');
 assert.equal(anaUploadedCheck(kob,zpp).rows[0].difference,0);
});
