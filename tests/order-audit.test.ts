import test from 'node:test';
import assert from 'node:assert/strict';
import {compareBoms,cooisOrders} from '../lib/order-audit.ts';

const row=(op:string,version:string|number,description:string,user='REL',system='LIB MATF CONF FORN')=>({Ordem:op,'Quantidade da ordem':1,'Qtd.fornecida':1,'Quantidade boa confirmada':1,'Texto breve material':description,'Versão de produção':version,'Status do usuário':user,'Status do sistema':system});
const bc12='CHASSIS ELECTRIC BUS BC12S01',bc10='CHASSIS ONIBUS ELETRICO BC10S01';

test('COOIS × BOM: conta OP repetida uma vez, separa as encerradas e acha a que falta, a que sobra e a de outra versão',()=>{
 const coois=cooisOrders([row('19000009001',1588,bc12),row('19000009002','1588',bc12),row('19000009003',1588,bc12,'LOCK','ENTE MATF CONF'),row('19000009004',1588,bc12),row('19000009010',1587,bc12),
  row('19000009021',1328,bc10),row('19000009021',1328,bc10),row('19000009022',1328,bc10),row('19000009030',1301,bc10,'LOCK','ENTE CONF')]);
 assert.equal(coois.get('19000009021')!.copies,2);assert.deepEqual([coois.get('19000009003')!.closed,coois.get('19000009003')!.status,coois.get('19000009001')!.closed],[true,'ENTE e LOCK',false]);
 const {boms,loose}=compareBoms([{dataset:'a',name:'BC12S01',revision:'BOM 1588',ops:['19000009001','19000009002','19000009010','19000009099']}],coois);
 assert.deepEqual([boms[0].coois,boms[0].site,boms[0].equal],[4,4,false]);
 assert.deepEqual([boms[0].missing,boms[0].missingClosed,boms[0].extra,boms[0].other],[['19000009004'],['19000009003'],['19000009099'],[{op:'19000009010',version:1587}]]);
 assert.deepEqual(loose,[{version:1328,model:'BC10S01',open:2,closed:0,ops:['19000009021','19000009022']}],'versão sem BOM no site, e só com OP aberta');
});
test('COOIS × BOM: igual só com as mesmas OPs, sem repetição entre BOMs e com número de versão no nome',()=>{
 const coois=cooisOrders([row('19000009001',1588,bc12),row('000019000009002',1588,bc12)]),one={dataset:'a',name:'BC12S01',revision:'1588',ops:['19000009002','19000009001']};
 assert.deepEqual([compareBoms([one],coois).boms[0].equal,compareBoms([one],coois).loose],[true,[]]);
 const renamed=compareBoms([{...one,name:'BC12S02'}],coois);assert.deepEqual([renamed.boms[0].equal,renamed.loose],[true,[]],'BC12S02 no site, BC12S01 na COOIS, mesma versão');
 assert.equal(compareBoms([{...one,name:'BC10S01'}],coois).boms[0].coois,0,'outro ônibus com o mesmo número não conta');
 const twice=compareBoms([one,{dataset:'b',name:'BC12S01',revision:'1587',ops:['19000009001']}],coois).boms;
 assert.deepEqual(twice.map(bom=>[bom.equal,bom.repeated]),[[false,['19000009001']],[false,['19000009001']]]);
 const unnamed=compareBoms([{dataset:'c',name:'Teste',revision:'',ops:['19000009001']}],coois).boms[0];assert.deepEqual([unnamed.version,unnamed.equal],[null,false]);
});
test('COOIS × BOM: conta só a partir do mês pedido, sem tratar a OP antiga como diferença',()=>{
 const dated=(op:string,version:number,finish:unknown)=>({...row(op,version,bc12),'Data de conclusão base':finish});
 const coois=cooisOrders([dated('19000009001',1587,'30/11/2026'),dated('19000009002',1587,'1/12/2026'),dated('19000009003',1587,'14/12/2026'),dated('19000009004',1447,'20/10/2026'),row('19000009005',1587,bc12)]);
 assert.deepEqual([coois.get('19000009001')!.finish,coois.get('19000009002')!.finish],['2026-11-30','2026-12-01']);
 const bom={dataset:'a',name:'BC12S01',revision:'1587',ops:['19000009001','19000009002','19000009003']},{boms,loose}=compareBoms([bom],coois,'2026-12-01');
 assert.deepEqual([boms[0].site,boms[0].coois,boms[0].older,boms[0].missing,boms[0].extra,boms[0].equal],[2,3,1,['19000009005'],[],false],'sem data continua contando');
 assert.deepEqual(loose,[],'versão antiga sem BOM não vira aviso');assert.equal(compareBoms([bom],coois).loose.length,1);
 assert.equal(compareBoms([{dataset:'b',name:'BC12S01',revision:'1447',ops:['19000009004']}],coois,'2026-12-01').boms[0].equal,true,'BOM só com OP antiga não é diferença');
});
