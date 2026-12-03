import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cooisHeaders,convertCoois,isPhysicalFinalized} from '../lib/coois.ts';

test('physical finalization column closes an OP with pending SAP postings',()=>{
 const [row]=convertCoois([{Ordem:'19000002671','Quantidade da ordem':1,'Qtd.fornecida':0,'Quantidade boa confirmada':0,'Status do usuário':'REL','Status do sistema':'NOAP','Finalizada física':'SIM'}]);
 assert.equal(row.completed,true);
 assert.equal(row.physicalFinalized,true);
 assert.equal(row.physicalField,'SIM');
});

test('REL/NOAP alone does not pretend that an OP is physically complete',()=>{
 const [row]=convertCoois([{Ordem:'19000002671','Quantidade da ordem':1,'Qtd.fornecida':0,'Quantidade boa confirmada':0,'Status do usuário':'REL','Status do sistema':'NOAP'}]);
 assert.equal(row.completed,false);
 assert.equal(row.physicalFinalized,false);
});

test('physical finalization header is optional and values are strict',()=>{
 const headers=cooisHeaders(['Ordem','Quantidade da ordem','Qtd.fornecida','Quantidade boa confirmada','Finalizada física']);
 assert.equal(headers.some(column=>column.name==='Finalizada física'),true);
 assert.equal(isPhysicalFinalized('NÃO'),false);
 assert.equal(isPhysicalFinalized('SIM'),true);
 assert.equal(isPhysicalFinalized('finalizada fisicamente'),true);
});

test('preserva a descrição da ordem para o modelo e o material da etiqueta',()=>{
 const headers=cooisHeaders(['Ordem','Quantidade da ordem','Qtd.fornecida','Quantidade boa confirmada','Material','Texto breve material']);
 assert.deepEqual(headers.slice(-2),[{name:'Material',index:4},{name:'Texto breve material',index:5}]);
});

test('preserva as duas datas da ordem para cruzar com o controle do Riese',()=>{
 const headers=cooisHeaders(['Ordem','Quantidade da ordem','Qtd.fornecida','Quantidade boa confirmada','Base do início','Data de conclusão base','Data de entrada']);
 assert.deepEqual(headers.slice(-2),[{name:'Base do início',index:4},{name:'Data de conclusão base',index:5}]);
 assert.equal(headers.some(column=>column.name==='Data de entrada'),false,'criação da OP não é data de produção');
});

test('preserva a versão de produção informada na COOIS',()=>{
 const headers=cooisHeaders(['Ordem','Quantidade da ordem','Qtd.fornecida','Quantidade boa confirmada','Versão de produção']);
 assert.deepEqual(headers.at(-1),{name:'Versão de produção',index:4});
});
