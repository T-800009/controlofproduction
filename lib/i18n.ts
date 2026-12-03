/**
 * Tradução PT → EN da tela, por dicionário. O português é o texto original do
 * código; o inglês vem de lib/i18n/*.ts. Modelos usam {} no lugar das partes
 * variáveis (números, OPs, nomes): "Salvando {} de {}…" → "Saving {} of {}…".
 * No inglês, {0}, {1}… permitem mudar a ordem das partes.
 *
 * As partes variáveis também passam pelo dicionário ("OP 123 · Em produção" →
 * "Order 123 · In production"). Modelos de ligação ("{} · {}", "{}: {}") só
 * traduzem quando todas as partes com palavras estão no dicionário: dado do SAP
 * (descrição, nome) nunca sai pela metade em inglês.
 */
export type Lang = "pt" | "en";
export type Dictionary = { text: Record<string, string>; templates: Record<string, string> };
type Template = { re: RegExp; en: string; anchor: string; weight: number; weak: boolean; joiner: boolean };

const LETTER = /[A-Za-zÀ-ÿ]/;
/** Palavra de 4 letras ou mais: num modelo de âncora curta ("OP {}", "{} OPs"), só números e códigos entram sem tradução. */
const WORD = /[A-Za-zÀ-ÿ]{4,}/;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const normalizeText = (value: string) => value.replace(/\s+/g, " ").trim();
const letterCount = (value: string) => (value.match(/[A-Za-zÀ-ÿ]/g) || []).length;

function compile(pt: string, en: string): Template | null {
  const parts = normalizeText(pt).split("{}");
  if (parts.length < 2) return null;
  const literal = parts.join(" ");
  const anchor = parts.reduce((best, part) => (part.trim().length > best.length ? part.trim() : best), "");
  if (!anchor) return null;
  const joiner = !LETTER.test(literal);
  // Cada {} vira um grupo: o texto completo precisa casar (início e fim).
  const re = new RegExp("^" + parts.map(escapeRegex).join("(.+?)") + "$", "s");
  return { re, en, anchor, weight: literal.replace(/\s/g, "").length, weak: joiner || letterCount(anchor) < 4, joiner };
}

/** Monta a função de tradução. Devolve null quando o texto não está no dicionário. */
export function makeTranslator(dictionary: Dictionary) {
  const exact = new Map<string, string>();
  for (const [pt, en] of Object.entries(dictionary.text)) exact.set(normalizeText(pt), en);
  const templates = Object.entries(dictionary.templates)
    .map(([pt, en]) => compile(pt, en))
    .filter((value): value is Template => !!value)
    .sort((a, b) => b.weight - a.weight);
  const memo = new Map<string, string | null>();

  /** Parte variável: traduzida se estiver no dicionário (texto ou modelo); espaços em volta ficam. */
  function group(value: string): string | null {
    const text = normalizeText(value);
    if (!text || !LETTER.test(text)) return null;
    const out = core(text);
    if (out === null) return null;
    const lead = value.match(/^\s*/)![0];
    return lead + out + value.slice(lead.length).match(/\s*$/)![0];
  }
  function compute(text: string): string | null {
    const direct = exact.get(text);
    if (direct !== undefined) return direct;
    for (const template of templates) {
      if (!text.includes(template.anchor)) continue;
      const match = template.re.exec(text);
      if (!match) continue;
      const groups = match.slice(1);
      const translated = groups.map(group);
      if (template.weak) {
        // "OP {}" não vira "Order {}" em "OP PARAFUSO…": parte com palavra precisa estar no dicionário.
        if (groups.some((value, index) => WORD.test(value) && translated[index] === null)) continue;
        if (template.joiner && translated.every((value) => value === null)) continue;
      }
      const values = groups.map((value, index) => translated[index] ?? value);
      let index = 0;
      return template.en.replace(/\{(\d*)\}/g, (_, n: string) => (n === "" ? values[index++] ?? "" : values[Number(n)] ?? ""));
    }
    return null;
  }
  function core(text: string): string | null {
    const known = memo.get(text);
    if (known !== undefined) return known;
    if (memo.size > 20000) memo.clear();
    memo.set(text, null); // um texto não se traduz por ele mesmo
    const out = compute(text);
    memo.set(text, out);
    return out;
  }
  return function translate(value: string): string | null {
    if (!value || !LETTER.test(value)) return null;
    const lead = value.match(/^\s*/)![0];
    const trail = value.slice(lead.length).match(/\s*$/)![0];
    const text = normalizeText(value);
    if (!text) return null;
    const out = core(text);
    return out === null ? null : lead + out + trail;
  };
}

/** Mensagens de várias linhas (confirm/alert): traduz linha a linha. */
export function translateLines(translate: (value: string) => string | null, message: string) {
  const whole = translate(message);
  if (whole !== null) return whole;
  return message
    .split("\n")
    .map((line) => (line.trim() ? (translate(line) ?? line) : line))
    .join("\n");
}
