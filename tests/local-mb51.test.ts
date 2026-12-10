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
