import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {matchPcpGuide,PCP_GUIDES,type PcpAnswer} from '../lib/pcp-assistant.ts';
import {pcpAssistantRoute} from '../worker/pcp-assistant.ts';
import type {Access} from '../worker/auth.ts';
import type {PortalDatabase} from '../worker/database.ts';

const {MemoryDatabase}=createRequire(import.meta.url)('./helpers/memory-database.cjs') as {
 MemoryDatabase:new()=>PortalDatabase&{close():void};
};
const consulta={role:'viewer',via:'open'} as const;
const analista={role:'analyst',via:'password'} as const;
const body=(data:unknown,ip:string)=>new Request('https://portal.test/api/pcp-assistant',{
 method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':ip},body:JSON.stringify(data),
});

test('o assunto direciona para a fonte e para o guia de PCP correto',()=>{
 assert.equal(matchPcpGuide('Como leio a diferença da Ana?','ana'),'check-boms');
 assert.equal(matchPcpGuide('Qual a diferença do Check BOMs?','ana'),'check-boms');
 assert.equal(matchPcpGuide('E se ela estiver faltando?','ana','check-boms'),'base-incompleta');
 assert.equal(matchPcpGuide('Estou com peça faltando no Warehouse','ana'),'warehouse');
 assert.equal(matchPcpGuide('Qual a diferença entre KOB1 e MB51?','ana'),'fontes');
 assert.equal(matchPcpGuide('O que é um estorno 262?','consumo'),'mb51');
 assert.equal(matchPcpGuide('Como confiro o 7001?','7001'),'mb52');
 assert.equal(matchPcpGuide('Por que o PDF assinado foi rejeitado?','baixas'),'pdf');
 assert.match(PCP_GUIDES['check-boms'].steps.join(' '),/KOB1 − ZPP009/);
 assert.match(PCP_GUIDES['base-incompleta'].check,/diferença fica em branco/);
 assert.match(PCP_GUIDES.mb52.steps[0],/7000 é a referência do BC12 e 7001 do BC22/);
});

test('consulta usa os guias e só Analista/ADM registra a confirmação',async t=>{
 const db=new MemoryDatabase();
 t.after(()=>db.close());
 const ask=(data:unknown,access:Pick<Access,'role'|'via'>=consulta)=>pcpAssistantRoute(body(data,'memory'),db,access);
 assert.equal((await ask({guide:'mb51'},{role:null,via:null})).status,401);
 assert.equal((await ask({confirm:'mb51'})).status,403);
 assert.equal((await ask({confirm:'constructor'},analista)).status,400);
 const first=await (await ask({screen:'ana',question:'Base incompleta no Check BOMs'})).json();
 assert.deepEqual(first,{guide:'base-incompleta',interpreted:false,confirmed:false,canRemember:false});
 const before=await db.prepare("SELECT 1 FROM sqlite_master WHERE name='pcp_assistant_state'").first();
 assert.equal(before,null,'consulta não provisiona nem grava no banco');
 await Promise.all([ask({confirm:'base-incompleta'},analista),ask({confirm:'base-incompleta'},analista)]);
 assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM pcp_assistant_state WHERE key LIKE 'guide:%'").first<{n:number}>())?.n,1);
 const repeated=await (await ask({guide:'base-incompleta'})).json() as PcpAnswer;
 assert.equal(repeated.confirmed,true);
});

test('IA interpreta só perguntas da equipe com contexto permitido e respeita a cota',async t=>{
 const db=new MemoryDatabase();
 t.after(()=>db.close());
 let calls=0,output='warehouse';
 const ai={async run(_model:string,input:Record<string,unknown>){
  calls++;
  const text=JSON.stringify(input);
  assert.match(text,/guiaAnterior.*check-boms/);
  assert.doesNotMatch(text,/19000000009|pessoa@empresa\.test|senha-secreta/);
  assert.equal(input.max_tokens,32);
  return {response:output};
 }};
 const question={screen:'ana',previous:'check-boms',question:'Como checo se isso aconteceu mesmo? 19000000009 pessoa@empresa.test senha=senha-secreta'};
 const ask=(access:Pick<Access,'role'|'via'>)=>pcpAssistantRoute(body(question,'interpretation'),db,access,ai);
 const answer=async(access:Pick<Access,'role'|'via'>)=>(await (await ask(access)).json()) as PcpAnswer;
 assert.equal((await answer(consulta)).guide,null);
 assert.equal(calls,0);
 assert.deepEqual(await answer(analista),{guide:'warehouse',interpreted:true,confirmed:false,canRemember:true});
 output='https://example.test/fora-do-catalogo';
 assert.equal((await answer(analista)).guide,null);
 await db.prepare("UPDATE pcp_assistant_state SET value='50' WHERE key LIKE 'usage:%'").run();
 assert.equal((await answer(analista)).guide,null);
 assert.equal(calls,2);
});
