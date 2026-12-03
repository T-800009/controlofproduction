/**
 * E-mail do CHECK ANA com as divergências KOB1 × ZPP009, em português, inglês e
 * mandarim (chinês simplificado). Cada idioma tem a sua saudação, resumo e pedido;
 * a tabela é uma só, com o cabeçalho e a situação nos idiomas escolhidos. A lista
 * completa vai na planilha anexa.
 */
import type { AnaRecord } from "./ana-check.ts";
import { summarizeAnaAudit } from "./ana-audit.ts";
import { anaProductionConsumption } from "./ana-review.ts";
import {anaNoteKey,explanationFor,indexExplanations,type AnaExplanation} from './ana-notes.ts';
import { greeting, renderHtml, renderText, type Block, type FormEmail } from "./form-email.ts";

export type AnaEmailLang = "pt" | "en" | "zh";
export const ANA_EMAIL_LANGS: AnaEmailLang[] = ["pt", "en", "zh"];
export const ANA_LANG_LABELS: Record<AnaEmailLang, string> = { pt: "Português", en: "English", zh: "中文" };
/** Até quantos itens vão listados no corpo (o resto está na planilha). */
export const ANA_EMAIL_ROWS = 40;

type Status = AnaRecord["status"];
const STATUS: Record<Status, Record<AnaEmailLang, string>> = {
  shortage: { pt: "Abaixo da BOM", en: "Below BOM", zh: "低于BOM" },
  excess: { pt: "Acima da BOM", en: "Above BOM", zh: "高于BOM" },
  incomplete: { pt: "Base incompleta", en: "Incomplete data", zh: "数据不完整" },
  review: { pt: "Conferir qtd./unidade", en: "Check qty/unit", zh: "需核对数量/单位" },
  complete: { pt: "Sem diferenças", en: "No difference", zh: "无差异" },
};
const HEAD: Record<AnaEmailLang, string[]> = {
  pt: ["OP / Material", "Consumo de produção", "Previsto ZPP009", "Diferença", "UM", "Valor da diferença", "Situação", "Esclarecimentos e justificativas"],
  en: ["Order / Material", "Production consumption", "Planned ZPP009", "Difference", "UoM", "Difference value", "Status", "Clarifications and reasons (PT)"],
  zh: ["生产订单 / 物料", "生产消耗", "计划 ZPP009", "差异数量", "单位", "差异金额", "状态", "说明与原因（葡萄牙语）"],
};
const TEXT = {
  section: { pt: "PORTUGUÊS", en: "ENGLISH", zh: "中文" },
  intro: {
    pt: "Segue o **CHECK BOMS (KOB1 × ZPP009)** com as diferenças entre o consumo de produção e o previsto na BOM, além dos esclarecimentos da equipe. O consumo de produção desconta o Scrap Process confirmado.",
    en: "Please find below the **CHECK BOMS (KOB1 × ZPP009)** with differences between production consumption and planned BOM quantities, along with the team's clarifications. Production consumption excludes verified Scrap Process.",
    zh: "现发送 **CHECK BOMS（KOB1 × ZPP009）**，列出生产消耗与BOM计划用量之间的差异，并附上团队的说明。生产消耗已扣除确认的 Scrap Process 数量。",
  },
  request: {
    pt: "Os esclarecimentos registrados constam ao lado de cada item. Peço, por gentileza, a validação das divergências e o retorno sobre os pontos ainda sem justificativa ou que dependem de correção.",
    en: "Recorded clarifications are shown beside each item. Could you please review the discrepancies and reply regarding any items still awaiting an explanation or correction?",
    zh: "已记录的说明列在各物料旁。请协助核实以下物料的差异，并回复尚无说明或仍需更正的事项。",
  },
  thanks: {
    pt: "Fico à disposição para qualquer esclarecimento.",
    en: "Please let me know if you have any questions.",
    zh: "如有任何疑问，请随时联系。",
  },
  summary: { pt: "Resumo", en: "Summary", zh: "汇总" },
  orders: { pt: "Ordens com divergência", en: "Orders with discrepancies", zh: "有差异的生产订单" },
  items: { pt: "Itens com divergência", en: "Items with discrepancies", zh: "有差异的物料行" },
  net: { pt: "Diferença líquida", en: "Net difference", zh: "净差异金额" },
  read: { pt: "Leitura do SAP", en: "SAP data read on", zh: "SAP 数据读取时间" },
  scope: { pt: "Escopo", en: "Scope", zh: "范围" },
  estimated: { pt: "Valores", en: "Values", zh: "金额说明" },
  table: { pt: "Itens com divergência", en: "Items with discrepancies", zh: "差异明细" },
  words: { pt: "Atenciosamente,", en: "Best regards,", zh: "此致敬礼！" },
} as const;

const qty = (value: number | null) => (value === null ? "—" : value.toLocaleString("pt-BR", { maximumFractionDigits: 3 }));
const signed = (value: number | null) => (value === null ? "—" : `${value > 0 ? "+" : ""}${qty(value)}`);
const money = (value: number | null, currency: string | null) =>
  value === null ? "—" : value.toLocaleString("pt-BR", currency ? { style: "currency", currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (value: number) => value.toLocaleString("pt-BR");
const stamp = (value?: string) => (value ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");
const join = (langs: AnaEmailLang[], pick: (lang: AnaEmailLang) => string, separator = " / ") => langs.map(pick).join(separator);

/** Filtro da tela, para dizer no e-mail (nos três idiomas) qual recorte foi enviado. */
export type AnaFilter = { order: string; flag: string; status: string; query: string };
const FLAG: Record<string, Record<AnaEmailLang, string>> = {
  balanced: { pt: "OPs sem diferenças", en: "orders without differences", zh: "无差异订单" },
  posted_pending: { pt: "OPs apontadas com consumo pendente", en: "orders confirmed with consumption pending", zh: "已报工但消耗未过账的订单" },
  pending: { pt: "OPs com consumo pendente", en: "orders with consumption pending", zh: "消耗未过账的订单" },
  excess: { pt: "OPs com consumo acima da BOM", en: "orders with consumption above BOM", zh: "消耗高于BOM的订单" },
  review: { pt: "OPs com dados a conferir", en: "orders with data to check", zh: "数据需核对的订单" },
  incomplete: { pt: "OPs com base incompleta", en: "orders with incomplete data", zh: "数据不完整的订单" },
};
const CHIP: Record<string, Record<AnaEmailLang, string>> = {
  divergent: { pt: "divergências", en: "discrepancies", zh: "差异" },
  shortage: { pt: "abaixo da BOM", en: "below BOM", zh: "低于BOM" },
  excess: { pt: "acima da BOM", en: "above BOM", zh: "高于BOM" },
  scrap: { pt: "com Scrap Process", en: "with Scrap Process", zh: "含 Scrap Process" },
  review: { pt: "quantidade/unidade a conferir", en: "qty/unit to check", zh: "数量/单位需核对" },
  incomplete: { pt: "base incompleta", en: "incomplete data", zh: "数据不完整" },
  complete: { pt: "sem diferenças", en: "no differences", zh: "无差异" },
};
export function filterScope(filter: AnaFilter | null): Record<AnaEmailLang, string> {
  const out = {} as Record<AnaEmailLang, string>;
  for (const lang of ANA_EMAIL_LANGS) {
    if (!filter) {
      out[lang] = { pt: "todas as OPs da leitura", en: "all orders in the reading", zh: "本次读取的全部生产订单" }[lang];
      continue;
    }
    const parts = [
      filter.order === "all" ? { pt: "todas as ordens", en: "all orders", zh: "全部订单" }[lang] : { pt: `OP ${filter.order}`, en: `order ${filter.order}`, zh: `订单 ${filter.order}` }[lang],
      filter.flag !== "all" ? FLAG[filter.flag]?.[lang] || "" : "",
      filter.status !== "all" ? CHIP[filter.status]?.[lang] || "" : "",
      filter.query.trim() ? { pt: `busca “${filter.query.trim()}”`, en: `search “${filter.query.trim()}”`, zh: `搜索“${filter.query.trim()}”` }[lang] : "",
    ].filter(Boolean);
    out[lang] = { pt: "filtro da tela: ", en: "screen filter: ", zh: "页面筛选：" }[lang] + parts.join(lang === "zh" ? "，" : " · ");
  }
  return out;
}

export type AnaEmailInput = {
  /** Linhas a enviar (já filtradas pela tela). */
  rows: AnaRecord[];
  langs: AnaEmailLang[];
  /** Ordens no escopo (para "3 de 14"). */
  orders: number;
  scope: { pt: string; en: string; zh: string };
  readAt?: string;
  sender?: string;
  link?: string;
  attachment?: string;
  now?: Date;
  explanations?: AnaExplanation[];
};

/** As divergências de verdade (abaixo/acima da BOM); com review, também o que precisa de conferência. */
export function anaEmailRows(rows: AnaRecord[], includeReview = false) {
  return rows
    .filter((row) => row.status === "shortage" || row.status === "excess" || (includeReview && (row.status === "incomplete" || row.status === "review")))
    .sort(
      (a, b) =>
        a.op.localeCompare(b.op) ||
        Math.abs(b.differenceValue ?? 0) - Math.abs(a.differenceValue ?? 0) ||
        Math.abs(b.difference ?? 0) - Math.abs(a.difference ?? 0) ||
        a.material.localeCompare(b.material),
    );
}

function moneyLine(lang: AnaEmailLang, totals: ReturnType<typeof summarizeAnaAudit>) {
  const groups = totals.financial.groups;
  if (!groups.length) return { pt: "sem valor calculável", en: "no value available", zh: "无法计算金额" }[lang];
  const below = { pt: "abaixo", en: "below", zh: "低于BOM" }[lang],
    above = { pt: "acima", en: "above", zh: "高于BOM" }[lang];
  return groups.map((group) => `${money(group.value, group.currency)} (${below}: ${money(group.below, group.currency)}; ${above}: ${money(group.above, group.currency)})`).join(" · ");
}

function factsFor(lang: AnaEmailLang, input: AnaEmailInput, totals: ReturnType<typeof summarizeAnaAudit>): [string, string][] {
  const t = (key: keyof typeof TEXT) => (TEXT[key] as Record<AnaEmailLang, string>)[lang];
  const shortage = totals.shortage,
    excess = totals.excess;
  const itemsDetail = {
    pt: `${count(shortage + excess)} (${count(shortage)} abaixo da BOM, ${count(excess)} acima)`,
    en: `${count(shortage + excess)} (${count(shortage)} below BOM, ${count(excess)} above)`,
    zh: `${count(shortage + excess)}（低于BOM ${count(shortage)} 项，高于BOM ${count(excess)} 项）`,
  }[lang];
  const ordersDetail = { pt: `${count(totals.orders)} de ${count(input.orders)}`, en: `${count(totals.orders)} of ${count(input.orders)}`, zh: `${count(totals.orders)} / ${count(input.orders)}` }[lang];
  const facts: [string, string][] = [
    [t("orders"), ordersDetail],
    [t("items"), itemsDetail],
    [t("net"), moneyLine(lang, totals)],
  ];
  const review = totals.incomplete + totals.review;
  if (review)
    facts.push([
      { pt: "A conferir", en: "To check", zh: "待核对" }[lang],
      { pt: `${count(review)} (base incompleta ou unidade a conferir)`, en: `${count(review)} (incomplete data or unit to check)`, zh: `${count(review)}（数据不完整或单位需核对）` }[lang],
    ]);
  if (totals.financial.estimated)
    facts.push([t("estimated"), { pt: "estimados pelo custo da KOB1/ZPP009 onde não há preço MM60", en: "estimated from the KOB1/ZPP009 cost where there is no MM60 price", zh: "无 MM60 价格时按 KOB1/ZPP009 成本估算" }[lang]]);
  facts.push([t("scope"), input.scope[lang]]);
  const read = stamp(input.readAt);
  if (read) facts.push([t("read"), read]);
  return facts;
}

export function anaEmail(input: AnaEmailInput): FormEmail {
  const langs = input.langs.length ? input.langs : (["pt"] as AnaEmailLang[]);
  const now = input.now || new Date();
  const totals = summarizeAnaAudit(input.rows);
  const subject = "CHECK BOMS";
  const explanationIndex=indexExplanations(input.explanations);
  const salutation: Record<AnaEmailLang, string> = { pt: `Prezados, ${greeting(now)}.`, en: "Dear all,", zh: "各位好：" };
  const intros: Block[] = [];
  const shortIntros: Block[] = [];
  for (const lang of langs) {
    if (langs.length > 1) intros.push({ type: "heading", text: TEXT.section[lang] });
    const facts = factsFor(lang, input, totals);
    intros.push(
      { type: "p", text: salutation[lang] },
      { type: "p", text: TEXT.intro[lang] },
      { type: "facts", title: TEXT.summary[lang], rows: facts },
      { type: "p", text: TEXT.request[lang] },
    );
    shortIntros.push(
      ...(langs.length > 1 ? [{ type: "heading" as const, text: TEXT.section[lang] }] : []),
      { type: "p", text: salutation[lang] },
      { type: "p", text: TEXT.intro[lang] },
      { type: "facts", title: TEXT.summary[lang], rows: facts.slice(0, 3) },
    );
  }
  const head = HEAD.pt.map((_, index) => {
    const [first, ...rest] = langs.map((lang) => HEAD[lang][index]);
    const others = rest.filter((value) => value !== first);
    return others.length ? `${first}\n${others.join(" · ")}` : first;
  });
  const listed = input.rows.slice(0, ANA_EMAIL_ROWS);
  const extra = input.rows.length - listed.length;
  const rows = listed.map((row) => {
    const description = row.displayDescription?.text || row.description || "—";
    const original = row.displayDescription?.translated && row.displayDescription.original && row.displayDescription.original !== description ? row.displayDescription.original : "";
    return [
      [row.op,row.material,description,...(original?[original]:[])].join('\n'),
      qty(anaProductionConsumption(row)),
      qty(row.bom),
      signed(row.coverage === "both" ? row.difference : null),
      row.unit || "—",
      row.coverage === "both" ? money(row.differenceValue, row.priceCurrency) : "—",
      // Situação: o primeiro idioma em cima, os outros embaixo (coluna mais estreita).
      langs.length > 1 ? `${STATUS[row.status][langs[0]]}\n${langs.slice(1).map((lang) => STATUS[row.status][lang]).join(" · ")}` : STATUS[row.status][langs[0]],
      explanationFor(explanationIndex,row.op,row.material)||join(langs,lang=>({pt:'Sem esclarecimento registrado.',en:'No clarification recorded.',zh:'尚无说明记录。'})[lang]),
    ];
  });
  const more =
    extra > 0
      ? join(
          langs,
          (lang) =>
            ({
              pt: `… e mais ${count(extra)} ${extra === 1 ? "item" : "itens"}${input.attachment ? " na planilha em anexo, com os esclarecimentos" : " no CHECK BOMS do portal"}.`,
              en: `… and ${count(extra)} more ${extra === 1 ? "item" : "items"}${input.attachment ? " in the attached spreadsheet, with clarifications" : " in the portal's CHECK BOMS"}.`,
              zh: `……另有 ${count(extra)} 项${input.attachment ? "，详见附件表格及说明" : "，请在门户的 CHECK BOMS 页面查看"}。`,
            })[lang],
          "  ·  ",
        )
      : input.attachment
        ? join(langs, (lang) => ({ pt: "A lista completa está na planilha em anexo.", en: "The full list is in the attached spreadsheet.", zh: "完整清单见附件表格。" })[lang], "  ·  ")
        : "";
  const table: Block = { type: "table", title: join(langs, (lang) => TEXT.table[lang]), head, right: [1, 2, 3, 5], rows, more, wrapHead: true, widths:[18,6,6,6,4,12,12,36] };
  const ending: Block[] = [
    ...(langs.length > 1 ? [{ type: "heading" as const, text: join(langs, (lang) => ({ pt: "CONTATO", en: "CONTACT", zh: "联系" })[lang], " · ") }] : []),
    { type: "p", text: join(langs, (lang) => TEXT.thanks[lang], "\n") },
    ...(input.link ? [{ type: "link" as const, text: join(langs, (lang) => ({ pt: "Conferência no portal:", en: "Check in the portal:", zh: "门户核对页面：" })[lang]), href: input.link }] : []),
    { type: "closing", sender: (input.sender || "").trim(), words: join(langs, (lang) => TEXT.words[lang]) },
  ];
  const blocks: Block[] = [...intros, ...(rows.length ? [table] : []), ...ending];
  const short: Block[] = [
    ...shortIntros,
    ...(rows.length?[{...table,rows:rows.slice(0,3)}]:[]),
    { type: "p", text: join(langs, (lang) => input.attachment?({ pt: "A lista completa, com os esclarecimentos, está na planilha em anexo.", en: "The complete list with clarifications is in the attached spreadsheet.", zh: "完整清单及说明见附件表格。" })[lang]:({pt:'A lista completa está no CHECK BOMS do portal.',en:'The complete list is in the portal CHECK BOMS.',zh:'完整清单见门户的 CHECK BOMS。'})[lang], "\n") },
    ...(input.link?[{type:'link' as const,text:'CHECK BOMS:',href:input.link}]:[]),
    { type: "closing", sender: (input.sender || "").trim(), words: join(langs, (lang) => TEXT.words[lang]) },
  ];
  return { subject, text: renderText(blocks), html: renderHtml(blocks), short: renderText(short) };
}

/** Planilha anexa: todas as linhas enviadas, com o cabeçalho e a situação nos idiomas escolhidos. */
export function anaWorkbook(XLSX: any, input: { rows: AnaRecord[]; langs: AnaEmailLang[]; readAt?: string; scope: string; version?: string; explanations?:AnaExplanation[] }) {
  const langs = input.langs.length ? input.langs : (["pt"] as AnaEmailLang[]);
  const header = (pt: string, en: string, zh: string) => join(langs, (lang) => ({ pt, en, zh })[lang]);
  const explanationIndex=indexExplanations(input.explanations);
  const hasScrap=input.rows.some(row=>row.portal?.scrapProcess);
  const columns = [
    header("OP", "Order", "生产订单"),
    header("Material", "Material", "物料"),
    header("Descrição", "Description", "物料描述"),
    header("Descrição original", "Original description", "原始描述"),
    header("Consumo de produção", "Production consumption", "生产消耗"),
    header("Previsto ZPP009", "Planned ZPP009", "计划 ZPP009"),
    header("Diferença", "Difference", "差异数量"),
    header("UM", "UoM", "单位"),
    header("Referência unitária", "Unit reference", "单价参考"),
    header("Valor da diferença", "Difference value", "差异金额"),
    header("Moeda", "Currency", "币种"),
    header("Fonte do preço", "Price source", "价格来源"),
    header("Situação", "Status", "状态"),
    "COOIS",
    header('Esclarecimentos revisados','Revised clarifications (PT)','修订说明（葡萄牙语）'),
    header('Esclarecimentos originais','Original clarifications','原始说明'),
    ...(hasScrap?[
      header('Total KOB1','KOB1 total','KOB1 合计'),
      'Scrap Process (1500)',
      header('Referências do Scrap Process','Scrap Process references','Scrap Process 参考凭证'),
    ]:[]),
  ];
  const rows = input.rows.map((row) => {
    const comparable = row.coverage === "both";
    return [
      row.op,
      row.material,
      row.displayDescription?.text || row.description || "",
      row.displayDescription?.translated ? row.displayDescription.original : "",
      anaProductionConsumption(row),
      row.bom,
      comparable ? row.difference : null,
      row.unit,
      row.price,
      comparable ? row.differenceValue : null,
      row.priceCurrency || "",
      `${row.priceSource || ""}${row.priceEstimated ? " (estimativa)" : ""}`,
      join(langs, (lang) => STATUS[row.status][lang]),
      row.cooisConfirmation || row.cooisStatus || "",
      explanationFor(explanationIndex,row.op,row.material),
      explanationFor(explanationIndex,row.op,row.material,true),
      ...(hasScrap?[row.actual,row.portal?.scrapProcess?.quantity??null,row.portal?.scrapProcess?.documents.join(' · ')||'']:[]),
    ];
  });
  const title = "CHECK BOMS";
  const meta = [`${header("Leitura do SAP", "SAP read", "读取时间")}: ${stamp(input.readAt)}`, `${header("Escopo", "Scope", "范围")}: ${input.scope}`, input.version ? `WBYD ${input.version}` : ""].filter(Boolean).join("   ·   ");
  const sheet = XLSX.utils.aoa_to_sheet([[title], [meta], [], columns, ...rows]);
  sheet["!cols"] = [14, 15, 44, 34, 22, 14, 12, 8, 14, 16, 8, 16, 26, 26,85,85,...(hasScrap?[16,22,36]:[])].map((wch) => ({ wch }));
  sheet["!autofilter"] = { ref: `A4:${hasScrap?'S':'P'}${4 + rows.length}` };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Divergencias");
  if(input.explanations?.length){
   const included=new Set(input.rows.map(row=>row.op)),pairs=new Set(input.rows.map(row=>anaNoteKey(row.op,row.material)));
   const notes=XLSX.utils.aoa_to_sheet([[header('OP','Order','生产订单'),header('Material','Material','物料'),header('Data','Date','日期'),header('Texto original','Original text','原始文本'),header('Texto no e-mail','Email text (PT)','邮件文本（葡萄牙语）')],...input.explanations.filter(note=>included.has(note.op)&&(!note.material||pairs.has(anaNoteKey(note.op,note.material)))).map(note=>[note.op,note.material,note.createdAt,note.original,note.text])]);
   notes['!cols']=[18,18,25,85,85].map(wch=>({wch}));XLSX.utils.book_append_sheet(book,notes,'Esclarecimentos');
  }
  return book;
}

export const anaEmailFileName = (now = new Date()) => `CHECK BOMS - ${now.toLocaleDateString("pt-BR").replace(/\//g, "-")}`;

