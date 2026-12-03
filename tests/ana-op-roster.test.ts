import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildAnaCheck,scopeAnaCheck} from '../lib/ana-check.ts';
import {anaOpRoster,anaExpectedOps} from '../lib/ana-op-roster.ts';
import {anaOrderOverview} from '../lib/ana-overview.ts';
import type {OpStatuses} from '../lib/op-status.ts';
const ops=Array.from({length:50},(_,i)=>String(19000003500+i));
const statuses:OpStatuses=Object.fromEntries(ops.map((op,i)=>[op,{status:i<16?'complete':i<40?'waiting':'not_started',updatedAt:'2026-10-28'}]));
test('50 cadastradas e 40 acompanhadas permanecem no CHECK mesmo com 3 OPs acompanhadas ausentes dos exports',()=>{
 const source=buildAnaCheck(ops.slice(3).map(Ordem=>({Ordem,Material:'TEST',Unidade:'PCS','Qtd.total entrada':1})),ops.slice(3).map(Ordem=>({Ordem,Material:'TEST',Unidade:'PCS','BOM QTY':1})));
 const before=JSON.stringify(source),expected=anaExpectedOps(ops,statuses)!,roster=anaOpRoster(source,ops,statuses,true);
 assert.equal(roster.length,50);assert.equal(roster.filter(r=>r.monitored).length,40);assert.equal(roster.filter(r=>r.status==='complete').length,16);assert.equal(roster.filter(r=>r.status==='waiting').length,24);
 assert.equal(roster.filter(r=>r.monitored&&!r.hasRows).length,3);
 for(const op of ops.slice(0,40))assert.ok(roster.some(r=>r.op===op),'Nenhuma OP acompanhada pode desaparecer');
 const scoped=scopeAnaCheck(source,expected),cards=anaOrderOverview(scoped.rows,expected);
 assert.equal(cards.length,50);assert.equal(cards.filter(c=>!c.total).length,3);assert.ok(cards.filter(c=>!c.total).every(c=>c.flag==='incomplete'));
 assert.equal(scoped.rows.length,47,'Não cria linhas materiais fictícias para completar as 50 OPs');assert.equal(JSON.stringify(source),before);
});
test('estado operacional não altera saldo, quantidade, divergência ou conclusão documental',()=>{
 const source=buildAnaCheck([{Ordem:ops[0],Material:'TEST','Qtd.total entrada':1}],[{Ordem:ops[0],Material:'TEST','BOM QTY':2}]);
 const expected=anaExpectedOps(ops,statuses)!;const scoped=scopeAnaCheck(source,expected);
 assert.equal(scoped.rows[0].status,'shortage');assert.equal(scoped.rows[0].difference,-1);assert.equal(anaOpRoster(source,ops,statuses,true)[0].status,'complete');
 assert.equal(anaOpRoster(source,ops,statuses,false)[0].status,null,'Falha de leitura não vira Não iniciada');
});
test('normalização, status acompanhado fora do cadastro, OP sem uma fonte e visão global',()=>{
 const extra='19000009999',states:OpStatuses={[extra]:{status:'waiting',updatedAt:''}};
 const expected=anaExpectedOps(['0019000003500.0',ops[0]],states)!;assert.deepEqual(expected,[ops[0],extra]);
 const source=buildAnaCheck([{Ordem:ops[0],Material:'TEST','Qtd.total entrada':1}],[]);
 const roster=anaOpRoster(source,[ops[0]],states,true);assert.equal(roster[0].coverage,'missing_zpp');assert.equal(roster[1].registered,false);assert.equal(roster[1].monitored,true);assert.equal(roster[1].coverage,'missing_both');
 assert.equal(anaExpectedOps(null,states),null);assert.equal(anaOpRoster(source,null,states,true).length,1,'Visão global segue as fontes, sem misturar status de outra BOM');
});
