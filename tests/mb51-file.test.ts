import test from 'node:test';
import assert from 'node:assert/strict';
import * as xlsx from 'xlsx';
import {fileMovements,joinUploads,packMovements,unpackMovements,wholeOrders} from '../lib/mb51-file.ts';
import {parseMovements} from '../lib/mb51-file-read.ts';
import {orderChanges,photograph,sortChanges} from '../lib/order-changes.ts';
import type {Row} from '../lib/materials.ts';

const A='19000009001',B='19000009002',C='19000009003';
let item=0;
const move=(op:string,material:string,quantity=-1,extra:Row={}):Row=>({Centro:'BR02',Ordem:op,Material:material,'Texto breve material':'Peça',Depósito:'7000','Tipo de movimento':'261',Quantidade:quantity,'Doc.material':'4900000001','Item doc.material':String(++item),'Data de lançamento':'2026-12-28',...extra});
const material=(n:number)=>`1000000${n}-00`;

test('arquivo da MB51: fica só com 261/262 de BR02 das OPs do site e explica o que falta no layout',async()=>{
 const rows=[move(A,material(1)),move(A,material(2),1,{'Tipo de movimento':262}),move(A,material(3),-1,{'Tipo de movimento':'101'}),move(A,material(4),-1,{Centro:'BR05'}),move(A,material(5),-1,{'Doc.material':''})];
 assert.deepEqual(fileMovements(rows).map(row=>row.Material),[material(1),material(2)]);
 const {['Doc.material']:_,['Item doc.material']:__,...bare}=rows[0];
 assert.throws(()=>fileMovements([bare]),/precisa trazer Doc\.material e Item doc\.material/);assert.throws(()=>fileMovements([]),/nenhuma OP cadastrada/);assert.throws(()=>fileMovements([rows[2]]),/não tem consumo/);
 // Como sai do SAP: sem UM básica, com as outras colunas no meio e OPs que não são do site.
 const book=xlsx.utils.book_new(),sheet=xlsx.utils.json_to_sheet([...rows,move('19000008888',material(1))].map(row=>({Empresa:'BR01',...row,Moeda:'BRL'})));xlsx.utils.book_append_sheet(book,sheet,'Data');
 const bytes=xlsx.write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer;assert.deepEqual((await parseMovements(bytes,[A,B])).map(row=>[row.Ordem,row.Material]),[[A,material(1)],[A,material(2)]]);
 await assert.rejects(parseMovements(xlsx.write(book,{type:'array',bookType:'xlsx'}) as ArrayBuffer,[B]),/nenhuma OP cadastrada/);
});
test('arquivo da MB51: compacta, volta igual e abre só as OPs pedidas',async()=>{
 const rows=[move(A,material(1),-2.5),move(B,material(2))],parts=await packMovements(rows);
 assert.ok(parts.every(part=>/^[A-Za-z0-9+/]+=*$/.test(part)));assert.deepEqual(await unpackMovements(parts),rows);assert.deepEqual((await unpackMovements(parts,[B])).map(row=>row.Material),[material(2)]);
});
test('OP inteira: traz tudo o que o site já conhecia; filtrada por material ou período só soma',()=>{
 const five=[1,2,3,4,5].map(n=>move(A,material(n))),known=[five[0],five[1]];
 assert.deepEqual(wholeOrders(five,known),[A]);
 assert.deepEqual(wholeOrders(five.slice(1),known),[],'falta um lançamento conhecido');
 assert.deepEqual(wholeOrders([move(B,material(1))],[]),[],'poucos materiais numa OP nova para o site');
 assert.deepEqual(wholeOrders(five,[]),[A]);
 // Junta sem repetir, e a OP que saiu do site não fica guardada.
 const old=[five[0],move(B,material(1)),move(C,material(1))];
 assert.deepEqual(joinUploads(five,old,new Set([A,B])).map(row=>row.Ordem),[A,A,A,A,A,B]);
});
test('o que mudou: compara item por item e separa cor nova, consumo novo, igual e cor que não acompanha',()=>{
 const line=(op:string,n:number,required:number,consumed:number|null)=>({op,material:material(n),description:'Peça',unit:'PCS',required,consumed,pending:consumed===null?null:Math.max(0,required-consumed)});
 const status=(entries:Record<string,string>)=>Object.fromEntries(Object.entries(entries).map(([op,value])=>[op,{status:value,updatedAt:''}])) as never;
 const D='19000009004',ops=[A,B,C,D];
 const before=photograph([line(A,1,2,1),line(A,2,1,1),line(B,1,2,0),line(C,1,2,1),line(D,1,1,0),line(D,2,1,null)] as never,ops,status({[A]:'waiting',[B]:'waiting',[C]:'waiting',[D]:'complete'}));
 const after=photograph([line(A,1,2,2),line(A,2,1,1),line(B,1,2,1),line(C,1,2,1),line(D,1,1,0),line(D,2,1,null)] as never,ops,status({[A]:'complete',[B]:'waiting',[C]:'waiting',[D]:'complete'}),{[`${C}|${material(1)}|PCS`]:true});
 const {status:changed,items,same,kept}=sortChanges(orderChanges('BC12S01 1447',before,after,new Map([[A,'MB51: os 2 materiais']])));
 assert.deepEqual(changed.map(change=>[change.op,change.from,change.to,change.doneBefore,change.done,change.total,change.reason,change.items]),[[A,'waiting','complete',1,2,2,'MB51: os 2 materiais',[{material:material(1),description:'Peça',unit:'PCS',before:1,after:2,pending:0}]]]);
 assert.deepEqual(items.map(change=>[change.op,change.missing,change.items[0].pending]),[[B,1,1]]);assert.deepEqual(same.map(change=>change.op),[C,D]);
 assert.deepEqual(kept.map(change=>[change.op,change.to,change.missing]),[[C,'waiting',0],[D,'complete',1]],'OK manual conta como atendido');
});
test('BOM × OP sabe o dia do último lançamento das OPs da BOM e até quando a MB51 foi conferida',async t=>{
 const {readBomMb51,clearAutomaticCache}=await import('../lib/automatic-client.ts');
 const base={id:'consumo:dia',name:'BC12S01',revision:'1447',source:'',version:'1',updatedAt:'',ops:[A],rows:[{id:'1',material:material(1),description:'Peça',unit:'PCS',classification:'A',required:1}]} as never;
 const google=[move(A,material(1),-1,{'Data de lançamento':'Date(2026,11,28)'}),move(B,material(1),-1,{'Data de lançamento':'30/12/2026'})],original=globalThis.fetch;
 let robot:string|null=null;t.after(()=>{globalThis.fetch=original;clearAutomaticCache();});
 globalThis.fetch=(async(input:unknown)=>{
  const url=String(input),names=Object.keys(google[0]);
  if(url.includes('source=arquivo'))return Response.json({parts:[],version:''},{headers:{'X-Source-Format':'mb51-file'}});
  if(robot&&!url.includes('source=google'))return Response.json({rows:google.slice(0,1),orders:[A]},{headers:{'X-Source-Format':'portal-mb51','X-Source-Read-At':robot}});
  if(url.includes('source=sap'))return Response.json({error:'sem leitura'},{status:404});
  return new Response(`google.visualization.Query.setResponse(${JSON.stringify({status:'ok',table:{cols:names.map(label=>({label})),rows:google.map(row=>({c:names.map(name=>({v:row[name]}))}))}})});`,{headers:{'X-Source-Format':'gviz','X-Source-Read-At':'2026-12-30T12:00:00.000Z'}});
 }) as typeof fetch;
 clearAutomaticCache();const sheet=await readBomMb51(base);
 assert.deepEqual([sheet.mb51Until,sheet.mb51Covered],['2026-12-28','2026-12-28'],'o lançamento do dia 30 é de outra BOM e a hora da planilha não prova nada');
 robot='2026-12-30T15:00:00.000Z';clearAutomaticCache();const sap=await readBomMb51(base);
 assert.deepEqual([sap.mb51Until,sap.mb51Covered],['2026-12-28','2026-12-30'],'o robô leu hoje: sem aviso');
});
