/**
 * Botão PT/EN: o português é o texto do próprio código; em inglês, a tela inteira
 * (abas, janelas, avisos do servidor, confirmações) é traduzida pelo dicionário
 * de lib/i18n/*. Números e datas seguem no formato brasileiro (1.234,56 · 09/10/2026).
 * Não traduz: campos de digitação, dados com translate="no" (códigos, descrições do
 * SAP, observações), PDFs, planilhas e os e-mails (que saem em português, exceto o
 * e-mail da Ana, que tem os três idiomas).
 */
import { useSyncExternalStore } from "react";
import { makeTranslator, translateLines, type Lang } from "@/lib/i18n";

const STORAGE_KEY = "wbyd:lang";
const COOKIE = "wbyd_lang";
const ATTRIBUTES = ["placeholder", "title", "aria-label", "alt"];
/** Texto de dentro destes elementos não muda (o que a pessoa digitou, código, e-mail na prévia). */
const TEXT_SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "CODE", "PRE", "IFRAME", "NOSCRIPT"]);

function readLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "en" || saved === "pt") return saved;
  } catch {}
  try {
    if (/(?:^|;\s*)wbyd_lang=en(?:;|$)/.test(document.cookie)) return "en";
  } catch {}
  return "pt";
}

let lang: Lang = typeof window === "undefined" ? "pt" : readLang();
let translate: ((value: string) => string | null) | null = null;
let loading: Promise<void> | null = null;
let observer: MutationObserver | null = null;
let originalTitle = "";
const listeners = new Set<() => void>();
const originals = new WeakMap<Text, string>();
const written = new WeakMap<Text, string>();
const attributeOriginals = new WeakMap<Element, Record<string, string>>();
const attributeWritten = new WeakMap<Element, Record<string, string>>();

const noTranslate = (element: Element) => element.getAttribute("translate") === "no" || element.classList.contains("notranslate");
/** Texto: fora de campos, código, e-mail na prévia e de tudo marcado translate="no". */
function skipped(element: Element | null) {
  for (let current = element; current; current = current.parentElement) {
    if (TEXT_SKIP.has(current.tagName) || noTranslate(current)) return true;
    if ((current as HTMLElement).isContentEditable) return true;
  }
  return false;
}
/** Atributos (placeholder, title, aria-label): campos também traduzem, o valor digitado não. */
function attributeSkipped(element: Element | null) {
  for (let current = element; current; current = current.parentElement) if (noTranslate(current)) return true;
  return false;
}
function translateText(node: Text) {
  if (!translate) return;
  const value = node.nodeValue || "";
  if (written.get(node) === value) return; // a tradução que o próprio botão escreveu
  originals.set(node, value);
  const out = translate(value);
  if (out !== null && out !== value) {
    written.set(node, out);
    node.nodeValue = out;
  } else written.delete(node);
}
function translateAttribute(element: Element, name: string) {
  if (!translate) return;
  const value = element.getAttribute(name);
  if (value === null) return;
  const mine = attributeWritten.get(element) || {};
  if (mine[name] === value) return;
  const saved = attributeOriginals.get(element) || {};
  saved[name] = value;
  attributeOriginals.set(element, saved);
  const out = translate(value);
  if (out !== null && out !== value) {
    mine[name] = out;
    attributeWritten.set(element, mine);
    element.setAttribute(name, out);
  } else if (mine[name] !== undefined) {
    delete mine[name];
  }
}
function walk(root: Node, visit: (node: Text) => void, visitElement: (element: Element) => void) {
  if (root.nodeType === Node.TEXT_NODE) {
    visit(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
  if (root.nodeType === Node.ELEMENT_NODE) {
    if (attributeSkipped(root as Element)) return;
    visitElement(root as Element);
    if (TEXT_SKIP.has((root as Element).tagName)) return;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as Element;
        if (noTranslate(element)) return NodeFilter.FILTER_REJECT;
        // Código, scripts e a prévia do e-mail ficam como estão (o campo de texto só traduz o placeholder).
        if (TEXT_SKIP.has(element.tagName) && element.tagName !== "TEXTAREA") return NodeFilter.FILTER_REJECT;
      }
      if (node.nodeType === Node.TEXT_NODE && node.parentElement && TEXT_SKIP.has(node.parentElement.tagName)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) visit(node as Text);
    else {
      visitElement(node as Element);
    }
  }
}
const translateElement = (element: Element) => {
  for (const name of ATTRIBUTES) if (element.hasAttribute(name)) translateAttribute(element, name);
};
function restoreText(node: Text) {
  const original = originals.get(node);
  if (original !== undefined && written.get(node) === node.nodeValue) node.nodeValue = original;
  written.delete(node);
}
function restoreElement(element: Element) {
  const mine = attributeWritten.get(element),
    saved = attributeOriginals.get(element);
  if (!mine || !saved) return;
  for (const [name, value] of Object.entries(mine)) if (element.getAttribute(name) === value && saved[name] !== undefined) element.setAttribute(name, saved[name]);
  attributeWritten.delete(element);
}
function onMutations(records: MutationRecord[]) {
  for (const record of records) {
    if (record.type === "characterData") {
      const node = record.target as Text;
      if (!skipped(node.parentElement)) translateText(node);
    } else if (record.type === "childList") {
      record.addedNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          if (!skipped(node.parentElement)) translateText(node as Text);
        } else if (node.nodeType === Node.ELEMENT_NODE && !attributeSkipped((node as Element).parentElement)) walk(node, translateText, translateElement);
      });
    } else if (record.type === "attributes" && record.attributeName) {
      const element = record.target as Element;
      if (!attributeSkipped(element)) translateAttribute(element, record.attributeName);
    }
  }
}
function applyEnglish() {
  if (!translate || typeof document === "undefined") return;
  document.documentElement.lang = "en";
  if (!originalTitle) originalTitle = document.title;
  document.title = translate(originalTitle) ?? originalTitle;
  walk(document.body, translateText, translateElement);
  if (!observer) {
    observer = new MutationObserver(onMutations);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  }
}
/** Uma segunda janela do portal, como a MIGO guiada por cima do SAP, segue o mesmo idioma. */
export function translateAlso(root: Element) {
  if (!observer) return;
  walk(root, translateText, translateElement);
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
}
function applyPortuguese() {
  if (typeof document === "undefined") return;
  observer?.disconnect();
  observer = null;
  document.documentElement.lang = "pt-BR";
  if (originalTitle) document.title = originalTitle;
  walk(document.body, restoreText, restoreElement);
}
async function loadEnglish() {
  if (translate) return;
  loading ||= import("@/lib/i18n/index").then((module) => {
    translate = makeTranslator(module.EN);
  });
  await loading;
}
function persist(next: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {}
  try {
    document.cookie = `${COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
  } catch {}
}
/** Troca o idioma da tela inteira e lembra a escolha neste navegador. */
export async function setLang(next: Lang) {
  persist(next);
  lang = next;
  if (next === "en") {
    await loadEnglish();
    if (lang === "en") applyEnglish();
  } else applyPortuguese();
  listeners.forEach((listener) => listener());
}
export const getLang = () => lang;
/** Texto avulso (ex.: confirm) no idioma atual. */
export function t(message: string) {
  return lang === "en" && translate ? translateLines(translate, message) : message;
}
export function useLang() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getLang,
    () => "pt" as Lang,
  );
}
/** Ao abrir o portal: se a escolha salva é inglês, carrega o dicionário e traduz. */
export function startLanguage() {
  if (typeof window === "undefined") return;
  // confirm/alert/prompt mostram o texto no idioma escolhido.
  const native = { confirm: window.confirm.bind(window), alert: window.alert.bind(window), prompt: window.prompt.bind(window) };
  if (!(window as any).__wbydDialogs) {
    (window as any).__wbydDialogs = true;
    window.confirm = (message?: string) => native.confirm(t(String(message ?? "")));
    window.alert = (message?: string) => native.alert(t(String(message ?? "")));
    window.prompt = (message?: string, value?: string) => native.prompt(t(String(message ?? "")), value);
  }
  if (lang === "en") void setLang("en");
}
export function LanguageToggle() {
  const current = useLang();
  return (
    <div className="lang-toggle" role="group" aria-label="Idioma / Language" translate="no">
      <button type="button" aria-pressed={current === "pt"} title="Português" onClick={() => void setLang("pt")}>
        PT
      </button>
      <button type="button" aria-pressed={current === "en"} title="English" onClick={() => void setLang("en")}>
        EN
      </button>
    </div>
  );
}
