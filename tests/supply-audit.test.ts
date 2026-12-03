import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMb51Rows } from '../lib/dossie.ts';
import { emptySupply,parseSupplyRequests,receiptReport,supplyManagement,supplyExport,validateSupply,type SupplyData } from '../lib/supply-audit.ts';
import { stockProjectsReport,type ProjectInput } from '../lib/stock-projects.ts';
const header=['Material','Depósito','Tipo de movimento','Quantidade','UMB','Doc.material','Item','Data de lançamento','Centro','Nome do usuário','Data de entrada'];
const pair=(document:string,quantity:number,from='2000',to='7000',type='311',material='001-A',unit='PCS',posting='2026-10-05',plant='BR02')=>[
 [material,from,type,-quantity,unit,document,'1',posting,plant,'WHUSER','2026-10-15'],
 [material,to,type,quantity,unit,document,'2',posting,plant,'WHUSER','2026-10-15'],
];
const request=(quantity:number,origin='2000',material='001-A',unit='PCS')=>({material,description:'Componente',unit,quantity,origin,reference:'SOL-10',date:'2026-10-01'});
const data=(rows:unknown[][],requests=[request(100)]):SupplyData=>({...emptySupply(),from:'2026-10-01',to:'2026-10-10',requestSource:'pedidos.xlsx',movementSource:'mb51.xlsx',requests,movements:parseMb51Rows([header,...rows],{dateOrder:'dmy',decimal:'comma'}).movements,confirmed:true});
const bom=(id:string,required:number,extra:Partial<ProjectInput>={}):ProjectInput=>({id,name:id,revision:'R1',role:'active',ops:['OP'+id],rows:[{material:'001-A',unit:'PCS',required}],...extra});
const stock=(quantity:number)=>({id:'7000',name:'7000',revision:'',source:'Local',rows:[{material:'001-A',unit:'PCS',quantity,value:quantity*2,center:'BR02',depot:'7000'}]});

test('solicitações: cabeçalho nomeado, PN preservado, origem padrão explícita, decimal brasileiro e quantidade zero',()=>{
 const parsed=parseSupplyRequests([['Relatório'],['Material','UMB','Quantidade solicitada','Solicitação','Data'],['001-A','PCS','1.234,5','S-1','01/10/2026'],['AB/12','KG',0,'S-2',null]],'1500');
 assert.equal(parsed[0].material,'001-A');assert.equal(parsed[0].quantity,1234.5);assert.equal(parsed[0].origin,'1500');assert.equal(parsed[0].date,'2026-10-01');assert.equal(parsed[1].quantity,0);
 for(const rows of [[['Material','Quantidade'],['X',1]],[['Material','UMB','Quantidade solicitada'],['X','PCS',-1]],[['Material','UMB','Quantidade','Solicitado'],['X','PCS',1,1]]])assert.throws(()=>parseSupplyRequests(rows));
});

test('recebimento de 150 contra solicitação de 100: excesso 50, as duas pernas da transferência contam uma vez',()=>{
 const result=receiptReport(validateSupply(data(pair('4900000001',150))));
 assert.equal(result.rows.length,1);const row=result.rows[0];
 assert.equal(row.requested,100);assert.equal(row.received,150);assert.equal(row.net,150);assert.equal(row.excess,50);assert.equal(row.state,'over');
 assert.equal(row.proof.length,1);assert.equal(row.proof[0].from,'2000');assert.deepEqual(row.proof[0].items,['1','2']);
});

test('estornos, devoluções e estornos de devolução reduzem/recuperam a entrega líquida sem contar consumo',()=>{
 const rows=[...pair('4900000001',150),...pair('4900000002',30,'7000','2000','312'),...pair('4900000003',25,'7000','2000'),...pair('4900000004',5,'2000','7000','312'),['001-A','7000','261',-999,'PCS','4900000005','1','2026-10-05','BR02','USER','2026-10-05']];
 const row=receiptReport(data(rows)).rows[0];assert.deepEqual([row.received,row.reversed,row.returned,row.returnReversed,row.net,row.excess,row.state],[150,30,25,5,100,0,'within']);
});

test('excesso de um depósito não compensa falta de outro nem unidades diferentes',()=>{
 const audit=data([...pair('4900000001',150),...pair('4900000002',20,'1500'),...pair('4900000003',20,'2000','7000','311','001-A','KG')],[request(100),request(100,'1500')]);
 const report=receiptReport(audit);
 assert.equal(report.rows.find(row=>row.origin==='2000'&&row.unit==='PCS')!.excess,50);
 assert.equal(report.rows.find(row=>row.origin==='1500')!.pending,80);
 assert.equal(report.rows.find(row=>row.unit==='KG')!.state,'unlinked');
});

test('usa data de lançamento, período e centro BR02; pedidos datados de fora não entram',()=>{
 const audit=data([...pair('4900000001',150),...pair('4900000002',999,'2000','7000','311','001-A','PCS','2026-09-30'),...pair('4900000003',999,'2000','7000','311','001-A','PCS','2026-10-05','BR05')],[request(100),{...request(999),date:'2026-09-30'}]);
 const report=receiptReport(audit);assert.equal(report.rows[0].net,150);assert.equal(report.rows[0].requested,100);assert.equal(report.outsidePlant,2);
 assert.equal(report.rows[0].proof[0].date,'2026-10-05','data de entrada 15/10 não altera o período contábil');
});

test('ausência de solicitação não significa zero solicitado; zero explícito permite comprovar excesso',()=>{
 const rows=pair('4900000001',15,'2000','7000','311','OTHER');
 const missing=receiptReport(data(rows)).rows.find(row=>row.material==='OTHER')!;
 assert.equal(missing.state,'unlinked');assert.equal(missing.requested,null);assert.equal(missing.excess,null);
 const zero=receiptReport(data(rows,[request(0,'2000','OTHER')])).rows[0];assert.equal(zero.excess,15);assert.equal(zero.state,'over');
 assert.equal(receiptReport({...data(rows),confirmed:false}).ready,false);
});

test('sem origem, centro, data, item, unidade ou movimento compatível: conferir, sem acusar excesso',()=>{
 const good=data(pair('4900000001',150));
 for(const change of [{postingDate:''},{plant:''},{item:''},{unit:''},{type:'313'}]){
  const audit={...good,movements:good.movements.map(row=>({...row,...change}))};
  const report=receiptReport(audit);
  assert.ok(report.unresolved>0);assert.ok(report.rows.every(row=>row.excess===null));
 }
 const oneSided={...good,movements:[good.movements[1]]};
 assert.equal(receiptReport(oneSided).rows[0].state,'review');
 const knownCounter={...oneSided,movements:[{...oneSided.movements[0],counterDepot:'2000'}]};
 assert.equal(receiptReport(knownCounter).rows[0].excess,50,'depósito receptor explícito comprova a origem');
 const conflicting={...good,movements:good.movements.map(row=>({...row,counterDepot:row.depot==='7000'?'1500':'7000'}))};
 assert.equal(receiptReport(conflicting).rows[0].state,'review','origem conflitante não comprova entrega');
});

test('retorno líquido negativo e par ambíguo não viram quantidade recebida ou excesso',()=>{
 assert.equal(receiptReport(data(pair('4900000001',50,'7000','2000'))).rows[0].state,'review');
 const audit=data(pair('4900000001',150));audit.movements[1].item='9';assert.equal(receiptReport(audit).rows[0].state,'review');
});

test('PN comum protege a necessidade de todos os modelos; entrega acima do pedido e saldo excedente são medidas diferentes',()=>{
 const report=stockProjectsReport(stock(150),[bom('BC12',70),bom('BC10',50,{role:'incoming'})]);
 const management=supplyManagement(report,data(pair('4900000001',150)));
 const item=management.items[0];assert.equal(item.stock!.demand,120);assert.equal(item.stock!.returnQty,30);assert.equal(item.receiptExcess,50);assert.equal(item.receiptValue,100);
 assert.equal(management.over.length,1);assert.equal(management.surplus.length,1);assert.equal(item.priority,'over');
 const exportRows=supplyExport(management);assert.equal(exportRows.summary[0]['Saldo excedente'],30);assert.equal(exportRows.summary[0]['Entrega acima do solicitado'],50);assert.equal(exportRows.documents.length,1);
});

test('parâmetros de estoque incompletos bloqueiam excedente; PNs distintos não se misturam',()=>{
 const partial=stockProjectsReport(stock(150),[bom('BC12',70)],false);assert.equal(partial.items[0].state,'review');assert.equal(partial.items[0].returnQty,null);
 const units=stockProjectsReport(stock(150),[bom('BC12',70),bom('OTHER',1,{rows:[{material:'001-A',unit:'KG',required:1}]})]);assert.equal(units.items[0].state,'review');
 const noOrders=stockProjectsReport(stock(150),[bom('BC12',70,{ops:[]})]);assert.equal(noOrders.items[0].state,'review');
 const distinct=stockProjectsReport({...stock(1),rows:[{material:'AB/12',unit:'PCS',quantity:10}]},[bom('X',1,{rows:[{material:'AB/12',unit:'PCS',required:2},{material:'AB-12',unit:'PCS',required:3}]})]);
 assert.equal(distinct.items[0].demand,2);
});

test('validação remove duplicatas exatas e impede conflito, datas inválidas e confirmação ausente',()=>{
 const audit=data(pair('4900000001',150));assert.equal(validateSupply({...audit,movements:[...audit.movements,...audit.movements]}).movements.length,2);
 assert.throws(()=>validateSupply({...audit,movements:[...audit.movements,{...audit.movements[0],quantity:-200}]}),/conflitantes/);
 for(const change of [{from:'2026-02-30'},{from:'2026-11-01'},{confirmed:false},{confirmed:'true'},{requestSource:''}])assert.throws(()=>validateSupply({...audit,...change}));
 const onlyProof=supplyManagement(null,audit);assert.equal(onlyProof.over[0].receiptValue,null);assert.equal(onlyProof.over[0].stock,null);
 assert.equal(supplyManagement(null,data(pair('4900000001',100))).items[0].priority,'review','entrega dentro do pedido não confirma necessidade de montagem sem leitura do estoque');
});

