import {test} from 'node:test';
import assert from 'node:assert/strict';
import {localDataset,localMovements,paymentLabel} from '../lib/local-mb51.ts';
import {shortageReport} from '../lib/shortages.ts';
const op='19000001234',other='19000001235';
const base={id:'consumo:test',source:'test',name:'test',revision:'1',ops:[op,other],rows:['A','B','C'].map(material=>({material,required:5,classification:'A',unit:'PC'}))};
const h=['Ordem','Material','Quantidade','TMv','Centro'];
const read=(rows:unknown[][])=>localMovements(['Data'],()=>[['SAP'],[],h,...rows]);
test('arquivo local separa OPs, estorno, centro, itens pagos e parciais',()=>{
 const moves=read([[op,'A','5,000-',261,'BR02'],[op,'B',5,261],[op,'B',1,262],[op,'C',5,261,'BR05']]);
 const data=localDataset(base,moves,'x');
 const rows=shortageReport(data,null,null).allRows;
 assert.deepEqual(rows.map(paymentLabel),['Pago','Parcial','Não pago','Conferir','Conferir','Conferir']);
 assert.equal(rows[1].pending,1);
 assert.equal(localDataset(data,read([[op,'A',2,261]]),'y').rows[0].consumption[op],2);
});
test('somente a aba MB51, campos técnicos e bloqueio de arquivo incorreto',()=>{
 const moves=localMovements(['Outra','MB51'],s=>{assert.equal(s,'MB51');return [['MATNR','AUFNR','BWART','MENGE'],['A',op,261,3]]});
 assert.equal(localDataset(base,moves,'z').rows[0].consumption[op],3);
 assert.throws(()=>localMovements(['s'],()=>[['Material','Qtd']]),/Ordem/);
 assert.throws(()=>localDataset(base,read([['19000001237','A',5,261]]),'z'),/Nenhum/);
});

test('exportação SAP Data: cabeçalho real e filtro por OP preservam movimentos 261/262',()=>{
 const headers=['Empresa','Centro','Ordem','Centro custo','Elemento PEP','Material','Texto breve material','Depósito','Tipo de movimento','Estoque especial','UM pedido','Quantidade','Montante em MI','Moeda','Texto cab.documento','Nome 1','Doc.material','Item doc.material','Data de lançamento','Data de entrada','Hora do registro','Data do documento','Referência','Pedido','Fornecedor','Ordem do cliente','Item ord.cliente','Cliente','Nome do usuário','Linha original','Txt.tipo movimento'];
 const row=(order:string,type:string,q:number,doc:string)=>['BR00','BR02',order,'','','A','Material A','7001',type,'','',q,0,'BRL','','BR - Bus',doc,'2',46366,46366,0.5,46366,'','','','','0','','MXPP003','0','SM para ordem'];
 const moves=localMovements(['Data'],()=>[headers,row(op,'261',-5,'4901977155'),row(op,'262',2,'4901977156'),row('19000009999','261',-5,'4901977157')],[op]);
 assert.equal(moves.length,2);
 assert.equal(localDataset(base,moves,'SAP.xlsx').rows[0].consumption[op],3);
});
