import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import { buildAnaCheck } from "../lib/ana-check.ts";
import { ANA_EMAIL_ROWS, anaEmail, anaEmailRows, anaWorkbook } from "../lib/ana-email.ts";
import { buildEml } from "../lib/form-email.ts";
import {prepareExplanations} from '../lib/ana-notes.ts';

function fixture(pairs = 3) {
  const kob: any[] = [],
    zpp: any[] = [],
    mm: any[] = [];
  for (let i = 0; i < pairs; i++) {
    const material = `1000${String(i).padStart(4, "0")}-00`;
    zpp.push({ Ordem: "19000002315", Material: material, "BOM QTY": 10, Description: i === 0 ? "BMK9NA-3509030_空压机出气口消声器_M00666" : "PARAFUSO " + i });
    kob.push({ Ordem: "19000002315", Material: material, "Qtd.total entrada": i % 3 === 0 ? 7 : i % 3 === 1 ? 12 : 10 });
    mm.push({ Material: material, Preço: 2.5, Moeda: "BRL" });
  }
  zpp.push({ Ordem: "19000002316", Material: "20000000-00", "BOM QTY": 4 });
  return buildAnaCheck(kob, zpp, mm, []);
}

test("só divergências entram, com a OP agrupada e o maior valor primeiro", () => {
  const result = fixture();
  const rows = anaEmailRows(result.rows);
  assert.deepEqual(rows.map((row) => row.status), ["shortage", "excess"]);
  assert.equal(anaEmailRows(result.rows, true).length, 3, "com a opção, a base incompleta também vai");
});

test("e-mail em português, inglês e mandarim com uma tabela só", () => {
  const result = fixture();
  const rows = anaEmailRows(result.rows);
  const mail = anaEmail({ rows, langs: ["pt", "en", "zh"], orders: 2, scope: { pt: "todas as OPs", en: "all orders", zh: "全部生产订单" }, readAt: "2026-10-09T13:05:00Z", sender: "Pessoa Analista", attachment: "x.xlsx", now: new Date("2026-10-09T10:00:00-03:00") });
  assert.equal(mail.subject, "CHECK BOMS");
  assert.match(mail.html, /Prezados, (?:bom dia|boa tarde|boa noite)\./);
  for (const part of ["Dear all,", "各位好：", "PORTUGUÊS", "ENGLISH", "中文", "请协助核实以下物料", "Could you please review", "Peço, por gentileza"]) assert.ok(mail.html.includes(part), part);
  // Cabeçalho: português na primeira linha, inglês e chinês embaixo.
  assert.match(mail.html, /OP \/ Material<br><span[^>]*>Order \/ Material · 生产订单 \/ 物料<\/span>/);
  assert.match(mail.html, /Abaixo da BOM<br><span[^>]*>Below BOM · 低于BOM<\/span>/);
  assert.match(mail.html, /Acima da BOM<br><span[^>]*>Above BOM · 高于BOM<\/span>/);
  assert.match(mail.text, /Abaixo da BOM \/ Below BOM · 低于BOM/);
  assert.match(mail.html, /空压机/, "descrição original em chinês na segunda linha");
  assert.match(mail.html, /-3/);
  assert.match(mail.html, /\+2/);
  assert.match(mail.html, /-R\$\s*7,50/);
  assert.equal((mail.html.match(/<table/g) || []).length, 1 + 3, "uma tabela de itens + o resumo de cada idioma");
  assert.match(mail.html, /Atenciosamente, \/ Best regards, \/ 此致敬礼！<br><b>Pessoa Analista<\/b>/);
  assert.match(mail.text, /— ENGLISH —/);
  assert.doesNotMatch(mail.text, /<[a-z]/);
  assert.match(mail.short, /planilha em anexo/);
  assert.ok(mail.short.length < mail.text.length);
});

test("um idioma só: sem separadores e com o cabeçalho simples", () => {
  const rows = anaEmailRows(fixture().rows);
  const mail = anaEmail({ rows, langs: ["zh"], orders: 2, scope: { pt: "", en: "", zh: "当前筛选" } });
  assert.equal(mail.subject, "CHECK BOMS");
  assert.doesNotMatch(mail.html, /PORTUGUÊS|ENGLISH/);
  assert.match(mail.html, /生产订单 \/ 物料<\/th>/);
  assert.match(mail.html, /低于BOM/);
  assert.doesNotMatch(mail.html, /Abaixo da BOM/);
});

test("lista longa: corpo até o limite e o resto na planilha, nos três idiomas", () => {
  const result = fixture(ANA_EMAIL_ROWS * 2);
  const rows = anaEmailRows(result.rows);
  const mail = anaEmail({ rows, langs: ["pt", "en", "zh"], orders: 2, scope: { pt: "a", en: "b", zh: "c" }, attachment: "lista.xlsx" });
  const listed = (mail.html.match(/<tr>/g) || []).length;
  assert.ok(listed <= ANA_EMAIL_ROWS + 1 + 20, "linhas listadas: " + listed);
  assert.match(mail.html, /e mais \d+ itens na planilha em anexo/);
  assert.match(mail.html, /more items in the attached spreadsheet/);
  assert.match(mail.html, /详见附件表格/);
});

test("escopo do filtro nos três idiomas", async () => {
  const { filterScope } = await import("../lib/ana-email.ts");
  const scope = filterScope({ order: "19000002315", flag: "posted_pending", status: "shortage", query: "bateria" });
  assert.equal(scope.pt, "filtro da tela: OP 19000002315 · OPs apontadas com consumo pendente · abaixo da BOM · busca “bateria”");
  assert.equal(scope.en, "screen filter: order 19000002315 · orders confirmed with consumption pending · below BOM · search “bateria”");
  assert.equal(scope.zh, "页面筛选：订单 19000002315，已报工但消耗未过账的订单，低于BOM，搜索“bateria”");
  assert.equal(filterScope(null).en, "all orders in the reading");
});

test("rascunho .eml CHECK BOMS com corpo e planilha trilíngues", () => {
  const rows = anaEmailRows(fixture().rows);
  const mail = anaEmail({ rows, langs: ["pt", "en", "zh"], orders: 2, scope: { pt: "a", en: "b", zh: "c" } });
  const book = anaWorkbook(XLSX, { rows, langs: ["pt", "en", "zh"], readAt: "2026-10-09T13:05:00Z", scope: "todas as OPs", version: "MB51-74" });
  const sheet = book.Sheets[book.SheetNames[0]];
  assert.equal(sheet.A4.v, "OP / Order / 生产订单");
  assert.equal(sheet.M4.v, "Situação / Status / 状态");
  assert.equal(sheet.A5.v, "19000002315");
  assert.equal(sheet["!autofilter"].ref, "A4:P6");
  const bytes = new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
  const eml = buildEml({ to: "a@empresa.com", subject: mail.subject, text: mail.text, html: mail.html, attachments: [{ name: "CHECK BOMS.xlsx", bytes, type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }] });
  assert.match(eml, /^X-Unsent: 1/);
  assert.match(eml, /Subject: CHECK BOMS\r\n/);
  assert.match(eml, /Content-Disposition: attachment; filename="CHECK BOMS.xlsx"/);
});

test("texto vindo da planilha não vira HTML no e-mail (descrição, assinatura, escopo)", () => {
  const kob = [{ Ordem: "19000002315", Material: "10000001-00", "Qtd.total entrada": 3 }];
  const zpp = [{ Ordem: "19000002315", Material: "10000001-00", "BOM QTY": 10, Description: '<img src=x onerror="alert(1)">PARAFUSO' }];
  const result = buildAnaCheck(kob, zpp, [{ Material: "10000001-00", Preço: 1, Moeda: "BRL" }], []);
  const mail = anaEmail({ rows: anaEmailRows(result.rows), langs: ["pt", "en", "zh"], orders: 1, scope: { pt: "<script>x</script>", en: "all", zh: "全部" }, readAt: "2026-10-09T13:05:00Z", sender: "<b>Analista</b>", now: new Date("2026-10-09T10:00:00-03:00") });
  assert.doesNotMatch(mail.html, /<img src=x|<script>|<b>Analista<\/b>/);
  assert.match(mail.html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;PARAFUSO/);
});

test('CHECK BOMS inclui justificativas da OP/material, notas gerais e versões originais no Excel',()=>{
 const rows=anaEmailRows(fixture().rows),row=rows[0];
 const source=(seq:number,op:string,material:string,text:string)=>({seq,id:String(seq),op,material,text,author_role:'admin',created_at:'2026-10-26T12:00:00Z'});
 const explanations=prepareExplanations([source(1,row.op,row.material,'usa 2 no kit'),source(2,row.op,'','Conferência em andamento'),source(3,'19000009999',row.material,'Outra OP'),source(4,row.op,'OUTRO-PN','Outro material')],{'1':'O material utiliza 2 unidades no kit.'});
 const input={rows,langs:['pt'] as const,orders:1,scope:{pt:'Teste',en:'Test',zh:'测试'},explanations,attachment:'CHECK BOMS.xlsx'};
 const mail=anaEmail({...input,langs:['pt']});
 assert.equal(mail.subject,'CHECK BOMS');assert.match(mail.html,/Esclarecimentos e justificativas/);assert.match(mail.html,/O material utiliza 2 unidades no kit/);assert.match(mail.short,/O material utiliza 2 unidades no kit/);assert.match(mail.html,/Observação geral da OP/);
 assert.doesNotMatch(mail.html,/Outra OP|Outro material|usa 2 no kit/);
 const book=anaWorkbook(XLSX,{...input,langs:['pt'],scope:'Teste'}),sheet=book.Sheets.Divergencias;
 assert.match(sheet.O5.v,/O material utiliza 2 unidades no kit/);assert.match(sheet.P5.v,/usa 2 no kit/);assert.equal(sheet['!autofilter'].ref,'A4:P6');
 const audit=XLSX.utils.sheet_to_json(book.Sheets.Esclarecimentos,{header:1}) as any[][];
 assert.equal(audit.length,3);assert.equal(audit[1][3],'usa 2 no kit');assert.equal(audit[1][4],'O material utiliza 2 unidades no kit.');
});

test('CHECK BOMS mantém ausência de justificativa explícita e escapa o conteúdo das notas',()=>{
 const rows=anaEmailRows(fixture().rows),row=rows[0];
 const plain=anaEmail({rows,langs:['pt'],orders:1,scope:{pt:'Todas',en:'All',zh:'全部'}});assert.match(plain.html,/Sem esclarecimento registrado/);
 const explanations=[{id:'n1',op:row.op,material:row.material,original:'<img src=x onerror=alert(1)>',text:'<script>alert(1)</script>',createdAt:''}];
 const mail=anaEmail({rows,langs:['pt'],orders:1,scope:{pt:'Todas',en:'All',zh:'全部'},explanations});
 assert.doesNotMatch(mail.html,/<script>|<img src=/);assert.match(mail.html,/&lt;script&gt;/);
});

test('o e-mail exclui o falso consumo extra corrigido pela deduplicação documental da KOB1',()=>{
 const posting={Ordem:'19000003650',Material:'13835043-00','Qtd.total entrada':1,'Exercício':2026,'Empresa':'BR00','Classe de custo':'411101','Nº documento':'A001EZC600','Nº doc.de referência':4901346801,'Data de lançamento':'2026-10-27','Hora do registro':'20:51:01'};
 const result=buildAnaCheck([posting,{...posting}],[{Ordem:posting.Ordem,Material:posting.Material,'BOM QTY':1}]);
 assert.equal(result.rows[0].actual,1);assert.equal(result.rows[0].difference,0);
 assert.equal(anaEmailRows(result.rows).length,0);assert.equal(anaEmailRows(result.rows,true).length,0);
});

