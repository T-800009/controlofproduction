import {test} from 'node:test';
import assert from 'node:assert/strict';
import {productionDepot} from '../lib/production-depots.ts';
import {shortageReport} from '../lib/shortages.ts';
import {convert,type Dataset} from '../lib/materials.ts';
import {warehouseReport,warehouseExportRows} from '../lib/warehouse.ts';
import {stockProjectsReport,stockProjectsExportRows} from '../lib/stock-projects.ts';
import {graficoEmail} from '../lib/grafico-email.ts';
import {decodeSource} from '../lib/automatic-client.ts';

const bom=(name:string):Dataset=>({id:'consumo:test',name,revision:'1363',source:'Teste',ops:['OP1','OP2'],rows:[{id:'1',material:'001-A',description:'Peça comum BC12 e BC22',unit:'PCS',classification:'A',required:3,consumption:{OP1:0,OP2:0}}]});
const stock=(id:string,quantity:number):Dataset=>({id,name:id,revision:'',source:'Teste',rows:[{material:'001-A',unit:'PCS',center:'BR02',depot:id,quantity,value:quantity*2}]});

test('factory comes from the selected BOM, including BC22S02, and never from a shared part',()=>{
 assert.equal(productionDepot(bom('BC22S02')),'7001');
 assert.equal(productionDepot(bom('BOM BC22X')),'7001');
 assert.equal(productionDepot(bom('BC12S01')),'7000');
 for(const name of ['BC10','BC10S01','BC10X','BOM BC10S01 1301','BC-10','BC 10'])assert.equal(productionDepot(bom(name)),'7001',name);
 assert.equal(productionDepot({name:'BOM 1301',model:'BC10S01'}),'7001');
 assert.equal(productionDepot({name:'BC100'}),'7000');
 assert.equal(productionDepot({name:'BC220'}),'7000');
 assert.equal(productionDepot({name:'Plano 1363',model:'BC22S02'}),'7001');
});

test('BC22 requests 2000 to 7001 even when the other factory has abundant stock',()=>{
 const report=shortageReport(bom('BC22S02'),stock('7000',100),null,stock('2000',20),stock('7001',1));
 const row=report.rows[0];
 assert.equal(row.s7000,100);assert.equal(row.s7001,1);assert.equal(row.sProduction,1);
 assert.equal(row.stockDepot,'7001');assert.equal(row.request,2);
 assert.match(row.action,/2000 para o 7001/);assert.doesNotMatch(row.action,/7000/);
 const consolidated=warehouseReport(report.allRows).items[0];
 assert.equal(consolidated.demand,6);assert.equal(consolidated.covered,1);assert.equal(consolidated.request,5);
 const exported=warehouseExportRows([consolidated],{}).totals[0];
 assert.equal(exported['Saldo 7001'],1);assert.equal(exported['Depósito produção'],'7001');
 assert.equal('Saldo 7000' in exported,false);
});

test('BC12 continues to use 7000 and cannot borrow the BC22 balance',()=>{
 const row=shortageReport(bom('BC12'),stock('7000',1),null,stock('2000',8),stock('7001',100)).rows[0];
 assert.equal(row.stockDepot,'7000');assert.equal(row.sProduction,1);assert.equal(row.request,2);
 assert.match(row.action,/2000 para o 7000/);
});

test('missing, empty or incorrectly identified 7001 stays unknown without falling back to 7000',()=>{
 for(const source of [null,{...stock('7001',0),rows:[]},stock('7000',999)]){
  const report=shortageReport(bom('BC22'),stock('7000',999),stock('1500',999),stock('2000',999),source);
  assert.equal(report.rows[0].request,null);assert.equal(report.rows[0].stockSituation,'check_stock');
  assert.equal(warehouseReport(report.allRows).items[0].request,null);
 }
});

test('fully consumed BC22 items remain complete without a stock reading',()=>{
 const data=bom('BC22');data.rows[0].consumption={OP1:3,OP2:3};
 const report=shortageReport(data,stock('7000',999),null);
 assert.equal(report.completed.length,2);assert.equal(warehouseReport(report.allRows).items.length,0);
});

test('mixed depot imports and automatic reads keep each factory separate',()=>{
 const rows=[7000,7001,2000].map(depot=>({Material:'001-A','UM básica':'PCS','Depósito':depot,'Utilização livre':depot===7001?2:999}));
 const converted=convert(rows,'7001').rows;
 assert.equal(converted.length,1);assert.equal(converted[0].depot,'7001');assert.equal(converted[0].quantity,2);
 const text=JSON.stringify({valueRanges:[{values:[['Material','UM básica','Depósito','Utilização livre'],...rows.map(row=>[row.Material,row['UM básica'],row.Depósito,row['Utilização livre']])]}]});
 assert.equal(decodeSource(text,'sheets-api','7001').length,1);
});

test('project reservation uses only the selected factory for a part common to both',()=>{
 const projects=['BC12','BC22'].map((name,i)=>({id:name,name,revision:'',role:'active' as const,ops:['OP'+i],rows:[{material:'001-A',unit:'PCS',required:i?3:8,classification:'A'}]}));
 for(const [depot,demand,returned] of [['7000',8,2],['7001',3,7]] as const){
  const report=stockProjectsReport(stock(depot,10),projects),item=report.items[0];
  assert.equal(item.demand,demand);assert.equal(item.returnQty,returned);assert.equal(item.stockDepot,depot);
  assert.equal(item.bomComparison.matches.length,2,'cross-factory PN comparison remains informational');
  assert.equal(stockProjectsExportRows([item]).totals[0]['Saldo '+depot],10);
 }
});

test('BC22 draft email and KPIs identify the 7001 destination',()=>{
 const data=bom('BC22S02'),report=shortageReport(data,null,null,stock('2000',10),stock('7001',1));
 const items=warehouseReport(report.allRows).items;
 const email=graficoEmail({bom:data,items,summary:[],statuses:{},consumption:true,materials:true,charts:[]});
 assert.match(email.text,/depósito 7001/);assert.match(email.text,/2000 para o 7001/);
 assert.match(email.text,/Cobertura integral no 7001/);
});


test('BC10 linha 2 usa exclusivamente 7001; saldo do 7000 não cobre a OP nem o pedido Warehouse',()=>{
 const data=bom('BC10S01 1301');
 const report=shortageReport(data,stock('7000',29),null,stock('2000',213),stock('7001',0));
 const row=report.rows[0];assert.equal(row.stockDepot,'7001');assert.equal(row.sProduction,0);assert.equal(row.request,3);assert.match(row.action,/2000 para o 7001/);
 const item=warehouseReport(report.allRows).items[0];assert.equal(item.request,6);assert.equal(item.stockDepot,'7001');
 const noStock=shortageReport(data,stock('7000',29),null,stock('2000',213));assert.equal(noStock.rows[0].request,null);
 const covered=shortageReport(data,stock('7000',0),null,stock('2000',213),stock('7001',3));assert.equal(covered.rows[0].request,0);
 const email=graficoEmail({bom:data,items:[item],summary:[],statuses:{},consumption:true,materials:true,charts:[]});assert.match(email.text,/2000 para o 7001/);
});

test('projetos BC10 reservam saldo do 7001, não do 7000',()=>{
 const projects=['BC12','BC22','BC10S01'].map((name,i)=>({id:name,name,revision:'',role:'active' as const,ops:['OP'+i],rows:[{material:'001-A',unit:'PCS',required:i+1,classification:'A'}]}));
 assert.equal(stockProjectsReport(stock('7000',20),projects).items[0].demand,1);
 assert.equal(stockProjectsReport(stock('7001',20),projects).items[0].demand,5);
});
