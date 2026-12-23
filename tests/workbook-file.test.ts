// Planilha cortada no meio e KOB1 no limite de linhas do SAP (dados fictícios).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as xlsx from 'xlsx';
import {anaUploadRows} from '../lib/ana-upload.ts';
import {kob1Cut,kob1CutWarning,KOB1_CUT_PREFIX} from '../lib/kob1-limit.ts';
import {INCOMPLETE_WORKBOOK,isIncompleteWorkbook,openWorkbook} from '../lib/workbook-file.ts';
import {readWorkbook} from '../lib/xlsx-read.ts';

const header=['Ordem','Material','Qtd.total entrada'];
const file=(rows:unknown[][],bookType:xlsx.BookType='xlsx')=>{const book=xlsx.utils.book_new();xlsx.utils.book_append_sheet(book,xlsx.utils.aoa_to_sheet([header,...rows]),'Data');return new Uint8Array(xlsx.write(book,{type:'array',bookType,compression:true}));};
const lines=(count:number)=>Array.from({length:count},(_,i)=>[`1900000${String(9000+i%40)}`,`7777${String(1000+i%900)}-00`,1]);

test('export do SAP cortado no meio vira instrução, e não "Bad compressed size"',async()=>{
 const whole=file(lines(400));
 assert.equal(isIncompleteWorkbook(whole),false);assert.deepEqual((await readWorkbook(whole)).SheetNames,['Data']);
 for(const part of [.05,.5,.95]){
  const cut=whole.slice(0,Math.floor(whole.length*part));
  assert.throws(()=>xlsx.read(cut,{type:'array'}),/Bad (un)?compressed size|Unsupported|Unrecognized|undefined/i,'o leitor sozinho dá o erro técnico');
  assert.equal(isIncompleteWorkbook(cut),true);await assert.rejects(readWorkbook(cut),{message:INCOMPLETE_WORKBOOK});
 }
 const zeroed=new Uint8Array(whole.length);zeroed.set(whole.slice(0,whole.length>>1));
 await assert.rejects(readWorkbook(zeroed),{message:INCOMPLETE_WORKBOOK},'espaço reservado no disco e nunca preenchido');
});
test('.xls, CSV e arquivo com sobra no fim continuam abrindo; outro erro vem com instrução',async()=>{
 for(const type of ['biff8','csv'] as const)assert.equal((await readWorkbook(file(lines(3),type))).SheetNames.length,1);
 const whole=file(lines(3)),padded=new Uint8Array(whole.length+600);padded.set(whole);
 assert.deepEqual((await readWorkbook(padded)).SheetNames,['Data']);
 assert.throws(()=>openWorkbook(()=>{throw Error('Unsupported ZIP encryption');},whole),/Abra no Excel, salve como \.xlsx.*Unsupported ZIP encryption/);
});
test('KOB1 com exatamente 5.000 lançamentos é avisada; a linha de total não conta',()=>{
 const rows=(count:number,total=false)=>anaUploadRows([header,...lines(count),...(total?[['','',count]]:[])],'KOB1');
 assert.equal(rows(5000,true).length,5001);assert.equal(kob1Cut(rows(5000,true)),5000);assert.equal(kob1Cut(rows(5000)),5000);assert.equal(kob1Cut(rows(10000,true)),10000);
 assert.equal(kob1Cut(rows(4999,true)),null);assert.equal(kob1Cut(rows(5001)),null);assert.equal(kob1Cut([]),null);
 assert.match(kob1CutWarning(5000),/5\.000 lançamentos/);assert.ok(kob1CutWarning(5000).startsWith(KOB1_CUT_PREFIX));
});
