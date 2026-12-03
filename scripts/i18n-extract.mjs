// Levanta os textos em português que aparecem na tela (JSX, títulos, avisos, erros
// do servidor) para o dicionário PT → EN do botão de idioma.
// Uso: node scripts/i18n-extract.mjs [saida.json]   (o teste tests/i18n.test.mjs usa a função)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('typescript');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
/** Arquivos com texto de tela. PDFs, e-mails e planilhas exportadas continuam em português. */
export const I18N_SOURCES = [
  'app/*.tsx', 'components/*.tsx',
  'lib/ana-notes.ts', 'lib/ana-notes-client.ts', 'lib/ana-audit.ts', 'lib/ana-check.ts', 'lib/ana-client.ts', 'lib/ana-columns.ts', 'lib/ana-cost.ts', 'lib/ana-overview.ts', 'lib/material-description.ts',
  'lib/api.ts', 'lib/automatic-client.ts', 'lib/automatic-worker-client.ts', 'lib/automatic-worker.ts', 'lib/refresh.ts', 'lib/materials.ts', 'lib/bom-import.ts',
  'lib/mb51.ts', 'lib/mb51-columns.ts', 'lib/mb51-evidence.ts', 'lib/excel-mb51.ts', 'lib/coois.ts', 'lib/stock-columns.ts', 'lib/stock-modules.ts',
  'lib/op-status.ts', 'lib/op-progress.ts', 'lib/shortages.ts', 'lib/report.ts', 'lib/bom-quantity.ts', 'lib/scrap.ts', 'lib/usage.ts', 'lib/warehouse.ts',
  'lib/stock-projects.ts', 'lib/supply-audit.ts', 'lib/oebom.ts', 'lib/bom-additions.ts', 'lib/dossie.ts', 'lib/scrap-form.ts', 'lib/cc-form.ts', 'lib/scrap-mm60.ts', 'lib/legacy-import.ts',
  'lib/usage-limits.ts', 'lib/chassis.ts', 'lib/bom-vin.ts', 'lib/vin-barcode.ts', 'lib/xlsx-read.ts', 'lib/xlsx-read-worker.ts',
  'worker/*.ts',
];
/** Destes arquivos só entram as mensagens (erros e avisos): o resto é nome de coluna do SAP, SQL ou cabeçalho HTTP. */
const MESSAGES_ONLY = /^(?:worker\/|lib\/(?:ana-columns|mb51-columns|stock-columns|coois|excel-mb51|mb51|automatic-worker|oebom|legacy-import)\.ts$)/;
/** Cabeçalhos de segurança: fora do dicionário da tela. O e-mail da Ana (lib/ana-email.ts) já sai em PT, EN e 中文 e não entra. */
const SKIP_FILES = new Set(['worker/security-headers.ts']);
const MESSAGE_PROPS = new Set(['error', 'message', 'label', 'title', 'text', 'description', 'hint', 'note', 'warning']);
function insideMessage(node) {
  for (let current = node.parent; current; current = current.parent) {
    if ((ts.isCallExpression(current) || ts.isNewExpression(current)) && /Error$|^loginPage$|^page$|^jsonResponse$/.test(ts.isCallExpression(current) ? calleeName(current) : ts.isIdentifier(current.expression) ? current.expression.text : '')) return true;
    if (ts.isPropertyAssignment(current) && MESSAGE_PROPS.has(current.name?.getText?.() || '')) return true;
    if (ts.isThrowStatement(current)) return true;
    if (ts.isFunctionLike(current) || ts.isSourceFile(current)) return false;
  }
  return false;
}
/** Partes que não são texto de tela (PDF, e-mail, planilha exportada). */
const SKIP_CALLS = new Set(['aoa_to_sheet', 'json_to_sheet', 'book_append_sheet', 'writeFile', 'drawText', 'setTitle', 'setSubject', 'setKeywords', 'setProducer', 'setCreator', 'console.log', 'console.error', 'console.warn', 'prepare', 'querySelector', 'querySelectorAll', 'matchMedia', 'getElementById', 'addEventListener', 'removeEventListener', 'createElement', 'setAttribute', 'getAttribute', 'startsWith', 'endsWith', 'includes', 'split', 'replace', 'replaceAll', 'match', 'test', 'normalize', 'localeCompare', 'toLocaleString', 'toLocaleDateString', 'padStart', 'padEnd', 'join', 'indexOf', 'get', 'set', 'has', 'delete', 'append', 'Headers', 'URL', 'URLSearchParams', 'RegExp', 'fetch', 'import', 'require', 'encodeURIComponent', 'Blob', 'File', 'Date', 'Number', 'String', 'parseFloat', 'parseInt', 'Intl.NumberFormat', 'Intl.DateTimeFormat', 'buildEml', 'encodeHeader', 'field', 'cookieValue', 'raw', 'pick', 'normalizeHeader']);
const UI_ATTRIBUTES = new Set(['title', 'placeholder', 'aria-label', 'alt', 'label', 'aria-description', 'aria-valuetext', 'summary', 'hint', 'description', 'text', 'subtitle', 'heading', 'help', 'empty', 'note', 'message', 'legend', 'caption', 'tooltip', 'name']);

export const letters = (text) => /[A-Za-zÀ-ÿ]/.test(text);
/** Parece texto de tela em português (e não chave, classe CSS, caminho ou código SAP). */
export function looksLikeText(raw) {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text || !letters(text) || text.length > 1200) return false;
  if (/^(?:https?:|mailto:|data:|blob:|\/|\.\/|#|@\/|cid:)/.test(text)) return false;
  if (/^[a-z0-9_.:/-]+$/.test(text) && !/[À-ÿ]/.test(text)) return false; // classe, chave, caminho
  if (/^[A-Z0-9_./:#-]{1,12}$/.test(text)) return false; // códigos curtos: OP, BRL, KOB1, MB51, BR02
  if (/^[\w-]+(?:\s[\w-]+)*$/.test(text) && /(?:^|\s)(?:flex|grid|text-|bg-|px-|py-|mt-|mb-|gap-|w-|h-|border|rounded|items-|justify-)/.test(text)) return false; // classes tailwind
  if (/^\d/.test(text) && !/[a-zà-ÿ]{3}|[A-ZÀ-Ý]{4}/.test(text)) return false; // "02/09/2026" não; "01 / CONTROLE DE CONSUMO" sim
  if (/^(?:SELECT|INSERT|UPDATE|DELETE|CREATE|PRAGMA|WITH)\b/.test(text)) return false;
  if (/^[\w$]+\(.*\)$/.test(text)) return false;
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*(?: [a-z0-9]+(?:-[a-z0-9]+)*)+$/.test(text) && /-/.test(text)) return false; // várias classes CSS
  if (/(?:sans-serif|monospace|\bserif\b)/.test(text)) return false; // fonte
  if (/\.(?:csv|xlsx|pdf|png|eml|json|svg)$/i.test(text) && !/\s(?:o|a|os|as|de|do|da)\s/.test(text)) return false; // nome de arquivo
  return /[À-ÿ]/.test(text) || /\s/.test(text) || /^[A-ZÀ-Ý][a-zà-ÿ]{2,}[.…:!?]?$/.test(text) || /^[A-ZÀ-Ý]{4,}$/.test(text) || /^[a-zà-ÿ]{3,}$/.test(text);
}
export const clean = (text) => text.replace(/\s+/g, ' ').trim();
function calleeName(node) {
  const expression = node.expression;
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) {
    const object = expression.expression;
    const objectName = ts.isIdentifier(object) ? object.text : ts.isPropertyAccessExpression(object) ? object.name.text : '';
    return objectName === 'console' ? 'console.' + expression.name.text : expression.name.text;
  }
  return '';
}
/** Chave do modelo: partes fixas e {} no lugar de cada ${…}. */
export function templateKey(node) {
  if (ts.isNoSubstitutionTemplateLiteral(node)) return { key: node.text, dynamic: false };
  const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
  return { key: parts.join('{}'), dynamic: true };
}
/** Lista de apelidos de coluna do SAP (['Material','Nº material',...]): nome de cabeçalho, não texto de tela. */
function aliasList(node) {
  const parent = node.parent;
  return !!parent && ts.isArrayLiteralExpression(parent) && parent.elements.length >= 3 && parent.elements.every((element) => ts.isStringLiteral(element) || ts.isNoSubstitutionTemplateLiteral(element));
}
function insideSkipped(node) {
  if (aliasList(node)) return true;
  for (let child = node, current = node.parent; current; child = current, current = current.parent) {
    // Só os argumentos: em [..].join(' · ') o ' · ' fica de fora, mas os textos da lista entram.
    if (ts.isCallExpression(current) && SKIP_CALLS.has(calleeName(current)) && current.arguments.includes(child)) return true;
    if (ts.isNewExpression(current) && ts.isIdentifier(current.expression) && SKIP_CALLS.has(current.expression.text) && current.arguments?.includes(child)) return true;
    if (ts.isJsxAttribute(current)) {
      const name = current.name.getText();
      if (name === 'className' || name === 'key' || name === 'href' || name === 'src' || name === 'id' || name === 'htmlFor' || name === 'type' || name === 'role' || name === 'value' || name === 'name' || name === 'accept' || name === 'autoComplete' || name === 'style' || name.startsWith('data-') || name === 'srcDoc' || name === 'download' || name === 'rel' || name === 'target' || name === 'method' || name === 'action' || name === 'viewBox' || name === 'd' || name === 'fill' || name === 'stroke' || name === 'transform' || name === 'textAnchor' || name === 'strokeDasharray') return true;
      return false;
    }
    if (ts.isPropertyAssignment(current) && ['className', 'id', 'key', 'type', 'sheet', 'source', 'cid', 'contentType', 'mime', 'format', 'kind', 'code', 'color', 'stroke', 'fill', 'fontFamily'].includes(current.name?.getText?.() || '')) return true;
    if (ts.isElementAccessExpression(current) && current.argumentExpression === node) return true;
    if (ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) return true;
    if (ts.isBinaryExpression(current) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword].includes(current.operatorToken.kind)) return true;
    if (ts.isCaseClause(current) && current.expression === node) return true;
    if (ts.isTypeNode(current) || ts.isLiteralTypeNode(current)) return true;
  }
  return false;
}
function sourceFiles() {
  const out = [];
  for (const pattern of I18N_SOURCES) {
    const dir = path.join(ROOT, path.dirname(pattern));
    const base = path.basename(pattern);
    if (!fs.existsSync(dir)) continue;
    if (base.includes('*')) {
      const ext = base.replace('*', '');
      for (const name of fs.readdirSync(dir)) if (name.endsWith(ext)) out.push(path.join(dir, name));
    } else if (fs.existsSync(path.join(dir, base))) out.push(path.join(dir, base));
  }
  return [...new Set(out)];
}
/** exact: textos fixos; templates: modelos com {} (montados com ${…}). */
export function extractStrings() {
  const exact = new Map(), templates = new Map();
  const add = (map, text, file) => { const key = clean(text); if (!key) return; if (!map.has(key)) map.set(key, new Set()); map.get(key).add(path.relative(ROOT, file)); };
  for (const file of sourceFiles()) {
    const relative = path.relative(ROOT, file);
    if (SKIP_FILES.has(relative)) continue;
    const messagesOnly = MESSAGES_ONLY.test(relative);
    const code = fs.readFileSync(file, 'utf8');
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      if (ts.isJsxText(node)) {
        const text = clean(node.getText());
        if (text && letters(text) && !/^[{}()[\];,.:]+$/.test(text)) add(exact, text, file);
      } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
        // "use client" e outras diretivas não são texto de tela.
        if (!ts.isExpressionStatement(node.parent) && !insideSkipped(node) && (!messagesOnly || insideMessage(node))) {
          const { key, dynamic } = ts.isStringLiteral(node) ? { key: node.text, dynamic: false } : templateKey(node);
          const probe = key.replace(/\{\}/g, ' ');
          const inJsxAttribute = ts.isJsxAttribute(node.parent) && UI_ATTRIBUTES.has(node.parent.name.getText());
          if ((inJsxAttribute && letters(probe)) || looksLikeText(probe)) {
            // Pedaços de URL e de cookie ("cc={}&", "lang={}; Path=/") não são texto de tela.
            if (dynamic && /[?&][\w-]+=|(?:^|[?&])[\w-]+=\{\}|Path=\/|Max-Age=/.test(key)) return ts.forEachChild(node, visit);
            if (dynamic) {
              // Modelos só com partes de ligação ("{} · {}") ficam de fora; as partes com palavras entram.
              const literal = key.split('{}').map(clean).filter((part) => /[A-Za-zÀ-ÿ]{2,}/.test(part));
              if (literal.length) add(templates, key, file);
            } else add(exact, key, file);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { exact, templates };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const { exact, templates } = extractStrings();
  const output = process.argv[2];
  const data = { exact: [...exact.keys()].sort(), templates: [...templates.keys()].sort() };
  if (output) fs.writeFileSync(output, JSON.stringify(data, null, 1));
  console.log(`${data.exact.length} textos fixos e ${data.templates.length} modelos.`);
}


