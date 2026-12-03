// Botão PT/EN: o dicionário cobre todo texto de tela e a tradução não mexe em dados.
import test from "node:test";
import assert from "node:assert/strict";
import { makeTranslator, translateLines, normalizeText } from "../lib/i18n.ts";
import { EN } from "../lib/i18n/index.ts";
import { KEEP_TEXT, KEEP_TEMPLATES } from "../lib/i18n/keep.ts";
import * as portal from "../lib/i18n/en-portal.ts";
import * as consumo from "../lib/i18n/en-consumo.ts";
import * as ana from "../lib/i18n/en-ana.ts";
import * as projetos from "../lib/i18n/en-projetos.ts";
import * as scrap from "../lib/i18n/en-scrap.ts";
import * as dossie from "../lib/i18n/en-dossie.ts";
import * as lib from "../lib/i18n/en-lib.ts";
import * as worker from "../lib/i18n/en-worker.ts";
// @ts-ignore -- script .mjs sem tipos
import { extractStrings } from "../scripts/i18n-extract.mjs";

const PARTS = { portal, consumo, ana, projetos, scrap, dossie, lib, worker };
const translate = makeTranslator(EN);

test("todo texto de tela tem inglês (ou está na lista do que fica como está)", () => {
  const { exact, templates } = extractStrings() as { exact: Map<string, Set<string>>; templates: Map<string, Set<string>> };
  const text = new Set(Object.keys(EN.text).map(normalizeText));
  const models = new Set(Object.keys(EN.templates).map(normalizeText));
  const keepText = new Set(KEEP_TEXT.map(normalizeText));
  const keepModels = new Set(KEEP_TEMPLATES.map(normalizeText));
  const missing: string[] = [];
  for (const [key, files] of exact) if (!text.has(key) && !keepText.has(key) && translate(key) === null) missing.push(`${[...files][0]}: ${key}`);
  for (const [key, files] of templates) if (!models.has(key) && !keepModels.has(key)) missing.push(`${[...files][0]}: (modelo) ${key}`);
  assert.equal(exact.size > 1500, true, "o levantamento achou poucos textos: confira scripts/i18n-extract.mjs");
  assert.deepEqual(missing, [], `Sem tradução (inclua em lib/i18n/en-*.ts ou em lib/i18n/keep.ts):\n${missing.join("\n")}`);
});

test("dicionário: sem conflito entre arquivos, sem inglês vazio e com as mesmas partes variáveis", () => {
  for (const kind of ["text", "templates"] as const) {
    const seen = new Map<string, { file: string; en: string }>();
    for (const [file, part] of Object.entries(PARTS)) {
      for (const [pt, en] of Object.entries(part[kind] as Record<string, string>)) {
        assert.ok(en.trim(), `${file}: inglês vazio para "${pt}"`);
        const before = seen.get(pt);
        assert.ok(!before || before.en === en, `"${pt}" tem traduções diferentes em ${before?.file} e ${file}`);
        seen.set(pt, { file, en });
        if (kind === "templates") {
          const slots = pt.split("{}").length - 1;
          const numbered = en.match(/\{(\d+)\}/g);
          if (numbered) for (const slot of numbered) assert.ok(Number(slot.slice(1, -1)) < slots, `${file}: "${en}" usa ${slot}, mas "${pt}" só tem ${slots} parte(s)`);
          else assert.equal((en.match(/\{\}/g) || []).length, slots, `${file}: "${pt}" e "${en}" têm quantidades diferentes de {}`);
        }
      }
    }
  }
});

test("tradução: texto exato, modelo, espaços em volta e ordem das partes", () => {
  const t = makeTranslator({
    text: { Salvar: "Save", "Rota não encontrada.": "Route not found.", "Em produção": "In production" },
    templates: {
      "Salvando {} de {}…": "Saving {} of {}…",
      "{} de {} itens": "{1} items, {0} done",
      "{} Código: {} · referência {}.": "{} Code: {} · reference {}.",
      "OP {} · {}": "Order {} · {}",
      "{} OPs": "{} orders",
    },
  });
  assert.equal(t("Salvar"), "Save");
  assert.equal(t("  Salvar \n"), "  Save \n");
  assert.equal(t("Salvando 3 de 10…"), "Saving 3 of 10…");
  assert.equal(t("2 de 7 itens"), "7 items, 2 done");
  // As partes que também estão no dicionário são traduzidas (mensagem do servidor com código).
  assert.equal(t("Rota não encontrada. Código: NOT_FOUND · referência ab12."), "Route not found. Code: NOT_FOUND · reference ab12.");
  assert.equal(t("OP 19000001542 · Em produção"), "Order 19000001542 · In production");
  assert.equal(t("12 OPs"), "12 orders");
  assert.equal(t("Texto que não está no dicionário"), null);
  assert.equal(t("1.234,56"), null);
  assert.equal(t(""), null);
});

test("tradução não mexe em dados do SAP que lembram um modelo curto", () => {
  const t = makeTranslator({ text: {}, templates: { "OP {}": "Order {}", "{} OP": "{} order", "{} OPs": "{} orders" } });
  assert.equal(t("OP 19000001542"), "Order 19000001542");
  assert.equal(t("OP PARAFUSO SEXTAVADO M8"), null);
  assert.equal(t("CHICOTE PAINEL OP"), null);
  assert.equal(t("Status da OP"), null);
});

test("confirmações de várias linhas são traduzidas linha a linha", () => {
  const t = makeTranslator({ text: { "Apagar esta BOM?": "Delete this BOM?", "Isso não pode ser desfeito.": "This cannot be undone." }, templates: {} });
  assert.equal(translateLines(t, "Apagar esta BOM?\n\nIsso não pode ser desfeito."), "Delete this BOM?\n\nThis cannot be undone.");
  assert.equal(translateLines(t, "Apagar esta BOM?\nLinha nova"), "Delete this BOM?\nLinha nova");
});

test("dicionário real: telas principais e mensagens do servidor", () => {
  for (const pt of ["Modo consulta.", "Você vê tudo, mas não altera nada.", "Entrar como ADM", "Enviar diferenças por e-mail", "Atualizar conferência"]) assert.ok(translate(pt), `sem inglês: ${pt}`);
  assert.equal(translate("CONSULTA"), "VIEW-ONLY");
  assert.equal(
    translate("A consulta ao banco D1 falhou. O motivo técnico foi registrado no log do Worker com a referência abaixo. Código: D1_QUERY_FAILED · referência 7f3a."),
    "The D1 database query failed. The technical reason was recorded in the Worker log with the reference below. Code: D1_QUERY_FAILED · reference 7f3a.",
  );
  assert.equal(translate("Este PDF não é do formulário SF-0042."), "This PDF is not from form SF-0042.");
  assert.equal(translate("Muitas consultas seguidas deste endereço. Aguarde um minuto e tente de novo."), "Too many requests in a row from this address. Wait a minute and try again.");
});
