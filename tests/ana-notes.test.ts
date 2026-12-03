import test from 'node:test';
import assert from 'node:assert/strict';
import {anaNoteKey,cleanExplanation,explanationFor,indexExplanations,prepareExplanations,safeExplanation,type AnaNote} from '../lib/ana-notes.ts';
import {readEmailNotes} from '../lib/ana-notes-client.ts';

const note=(seq:number,op='19000003533',material='20175085-00',text='corrigido na BOM SAP'):AnaNote=>({seq,id:String(seq).padStart(8,'0')+'-0000-4000-8000-000000000000',op,material,text,author_role:'admin',created_at:'2026-10-26T12:00:00Z'});

test('esclarecimentos seguem OP e material, mantêm histórico e distinguem a nota geral',()=>{
 const notes=[note(1),note(2,'19000003533','','Conferência em andamento.'),note(3,'19000003534','20175085-00','Aguardando análise.'),note(4,'19000003533','OUTRO-00','Outro motivo.')];
 const revised=prepareExplanations(notes,{[notes[0].id]:'Correção informada na BOM SAP.'}),index=indexExplanations(revised);
 const text=explanationFor(index,'19000003533','2017508500');
 assert.match(text,/Correção informada na BOM SAP/);assert.match(text,/Observação geral da OP:.*Conferência em andamento/);
 assert.doesNotMatch(text,/Aguardando análise|Outro motivo/);
 assert.match(explanationFor(index,'19000003533','20175085-00',true),/corrigido na BOM SAP/);
 assert.equal(notes[0].text,'corrigido na BOM SAP');assert.equal(anaNoteKey('1','0001-A'),anaNoteKey('1','0001A'));
 assert.notEqual(anaNoteKey('1','0001-A'),anaNoteKey('1','1-A'));
});

test('revisão preserva números, códigos, negativas e hipóteses em português',()=>{
 assert.equal(cleanExplanation('  corrigido  na BOM SAP\r\n '),'Corrigido na BOM SAP.');
 assert.equal(safeExplanation('Consome 1 na produção, e 3 no kit.','O consumo corresponde a 1 na produção e 3 no kit.'),true);
 assert.equal(safeExplanation('Verificado na zpp009 e na KOB1.','Verificado na ZPP009 e na KOB1.'),true);
 assert.equal(safeExplanation('Usa 2 no kit.','Usa 3 no kit.'),false);
 assert.equal(safeExplanation('Não está na OP.','Está na OP.'),false);
 assert.equal(safeExplanation('Talvez seja do kit.','O material é do kit.'),false);
 assert.equal(safeExplanation('Corrigido.','Corrigido em 26/10/2026.'),false);
 assert.equal(safeExplanation('PN 001234-00 na OP 19000003533.','PN 1234-00 na OP 19000003534.'),false);
});

test('leitura dos esclarecimentos pagina com snapshot e não deixa entrar uma nota de outra OP',async t=>{
 const original=globalThis.fetch,requests:string[]=[];
 t.after(()=>{globalThis.fetch=original;});
 globalThis.fetch=async input=>{
  const url=new URL(String(input),'https://portal.test');requests.push(url.search);
  return Response.json(url.searchParams.get('after')==='0'?{notes:[note(1)],revision:2,nextAfter:1}:{notes:[note(2)],revision:2,nextAfter:null});
 };
 const notes=await readEmailNotes(['19000003533'],new AbortController().signal);
 assert.equal(notes.length,2);assert.match(requests[1],/snapshot=2/);assert.match(requests[1],/after=1/);
 globalThis.fetch=async()=>Response.json({notes:[note(1,'19000009999')],revision:1,nextAfter:null});
 await assert.rejects(()=>readEmailNotes(['19000003533'],new AbortController().signal),/incompleta/);
 globalThis.fetch=async()=>Response.json({notes:[note(1)],revision:1,nextAfter:0});
 await assert.rejects(()=>readEmailNotes(['19000003533'],new AbortController().signal),/incompleta/);
});
