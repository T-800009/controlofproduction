import { test } from 'node:test';
import assert from 'node:assert/strict';
import { returnEmailStats, returnEmailChart, returnReportEmail, returnEmailExport, type ReturnEmailRow } from '../lib/warehouse-return-email.ts';
import { buildEml } from '../lib/form-email.ts';
import type { StockProjectItem } from '../lib/stock-projects.ts';
import type { ReturnRecord } from '../lib/warehouse-returns.ts';
const item={material:'TEST-001',description:'Peça <script>alert(1)</script> & Cia',unit:'PCS',balance:20,keep:10,returnQty:10,returnValue:50} as StockProjectItem;
const record:ReturnRecord={material:'TEST-001',unit:'PCS',target:10,physical:10,systemic:10,physicalConfirmed:true,systemicConfirmed:true,receivedBy:'Synthetic',document:'490001',physicalDate:'2026-10-28',systemicDate:'2026-10-28',responsible:'Synthetic Warehouse',project:'BC12',op:'1',note:'',history:[],version:'v1',updatedAt:'2026-10-28T10:00:00Z',updatedBy:'ADM'};
const rows:ReturnEmailRow[]=[{item},{item:{...item,material:'TEST-002'},record},{item:{...item,material:'TEST-003'},record:{...record,systemicConfirmed:false,systemic:null}},{item:{...item,material:'TEST-004'},record:{...record,physical:9}}];
const args={project:'BC12 <test>',op:'19000003573',rows,sender:'Synthetic <sender>',link:'https://portal.test/?modulo=projetos',now:new Date('2026-10-28T10:00:00Z'),analyzedAt:'2026-10-28T10:00:00Z',stockReadAt:'2026-10-28T09:59:00Z'};
test('etapas independentes: conferências com evidências, divergências e saldo alterado',()=>{
 const s=returnEmailStats(rows);assert.equal(s.total,4);assert.equal(s.physical,2);assert.equal(s.systemic,2);assert.equal(s.pendingPhysical,2);assert.equal(s.pendingSystemic,2);assert.equal(s.complete,1);assert.equal(s.divergence,1);
 const stale=returnEmailStats([{item:{...item,returnQty:11},record}]);assert.equal(stale.physical,0);assert.equal(stale.systemic,0);assert.equal(stale.complete,0);
 const evidence=returnEmailStats([{item,record:{...record,document:''}}]);assert.equal(evidence.physical,1);assert.equal(evidence.systemic,0);
 const chart=returnEmailChart(rows);assert.match(chart.svg,/Conferência física/);assert.match(chart.alt,/não|podem/);assert.match(chart.svg,/Não somar/);assert.equal(returnEmailChart([]).svg.includes('NaN'),false);
});
test('relatório usa o mesmo layout, escapa dados e mantém escopo e critérios',()=>{
 const mail=returnReportEmail({...args,chart:{src:'cid:warehouse-returns@wbyd',width:720,height:310,alt:'Gráfico'},attachment:'Devolucoes.xlsx'});
 assert.match(mail.html,/WBYD · CONTROLE DE PRODUÇÃO/);assert.match(mail.html,/bgcolor="#1f3550"/);assert.match(mail.html,/Pendente físico/);assert.match(mail.html,/cid:warehouse-returns@wbyd/);assert.match(mail.html,/BC12 &lt;test&gt;/);assert.doesNotMatch(mail.html,/<script>/);assert.match(mail.html,/Não assumirei divergências/);assert.match(mail.text,/19000003573/);assert.match(mail.text,/não comprova a origem/);assert.match(mail.short,/Devolucoes.xlsx/);
 const out=returnEmailExport(rows);assert.equal(out.length,4);assert.equal(out[0]['Físico informado'],null);assert.equal(out[1].Documento,'490001');
});
test('corpo limita a 40 só quando há anexo completo; sem anexo lista tudo',()=>{
 const many=Array.from({length:45},(_,i)=>({item:{...item,material:'TEST-'+i}}));
 const attached=returnReportEmail({...args,rows:many,attachment:'Full.xlsx'});assert.match(attached.html,/Exibidos 40 de 45/);assert.doesNotMatch(attached.html,/TEST-44/);assert.match(attached.text,/TEST-44/);
 assert.match(returnReportEmail({...args,rows:many}).html,/TEST-44/);
});
test('Outlook inclui gráfico CID e planilha no rascunho, sem enviar',()=>{
 const mail=returnReportEmail({...args,chart:{src:'cid:warehouse-returns@wbyd',width:720,height:310,alt:'Gráfico'}});
 const eml=buildEml({to:'synthetic@example.test',subject:mail.subject,html:mail.html,text:mail.text,images:[{cid:'warehouse-returns@wbyd',name:'chart.png',bytes:new Uint8Array([137,80,78,71]),type:'image/png'}],attachments:[{name:'Full.xlsx',bytes:new Uint8Array([80,75]),type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}]});
 assert.match(eml,/X-Unsent: 1/);assert.match(eml,/Content-ID: <warehouse-returns@wbyd>/);assert.match(eml,/filename="Full.xlsx"/);assert.match(eml,/multipart\/related/);
});
