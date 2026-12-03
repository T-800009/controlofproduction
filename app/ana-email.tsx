import { useMemo, useState } from "react";
import { Copy, Download, Mail, Send, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AnaRecord } from "@/lib/ana-check";
import { buildEml } from "@/lib/form-email";
import { ANA_EMAIL_LANGS, ANA_LANG_LABELS, anaEmail, anaEmailFileName, anaEmailRows, anaWorkbook, filterScope, type AnaEmailLang, type AnaFilter } from "@/lib/ana-email";
import { PORTAL_VERSION } from "@/lib/version";
import EmailExplanations,{useEmailExplanations} from './ana-explanations';
import './ana-email.css';

/* Destinatários, idiomas e assinatura ficam neste navegador, como nos outros e-mails do portal. */
const TO_KEY = "wbyd:ana:para",
  CC_KEY = "wbyd:ana:cc",
  LANGS_KEY = "wbyd:ana:idiomas",
  SENDER_KEY = "wbyd:email:nome";
const store = {
  get(key: string) {
    try {
      return localStorage.getItem(key) || "";
    } catch {
      return "";
    }
  },
  set(key: string, value: string) {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {}
  },
};
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const count = (value: number) => value.toLocaleString("pt-BR");
function saveFile(bytes: Uint8Array, name: string, type: string) {
  if (typeof URL.createObjectURL !== "function") return;
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function savedLangs(): AnaEmailLang[] {
  const saved = store.get(LANGS_KEY).split(",").filter((value): value is AnaEmailLang => (ANA_EMAIL_LANGS as string[]).includes(value));
  return saved.length ? saved : [...ANA_EMAIL_LANGS];
}

export type AnaEmailProps = {
  /** Linhas do filtro atual da tela e todas as linhas da leitura. */
  filtered: AnaRecord[];
  all: AnaRecord[];
  filter: AnaFilter;
  filterLabel: string;
  /** OPs no recorte da tela (OP, gráfico e busca), sem contar a situação. */
  scopeOrders: number;
  readAt?: string;
  bom?: { id: string; label: string };
  onClose: () => void;
};

/** Janela "Enviar diferenças por e-mail" do CHECK ANA: português, inglês e mandarim. */
export default function AnaEmailDialog({ filtered, all, filter, filterLabel, scopeOrders, readAt, bom, onClose }: AnaEmailProps) {
  const [to, setTo] = useState(() => store.get(TO_KEY)),
    [cc, setCc] = useState(() => store.get(CC_KEY)),
    [sender, setSender] = useState(() => store.get(SENDER_KEY));
  const [langs, setLangs] = useState<AnaEmailLang[]>(savedLangs);
  const [scope, setScope] = useState<"filter" | "all">(filtered.length < all.length ? "filter" : "all");
  const [includeReview, setIncludeReview] = useState(false),
    [excel, setExcel] = useState(true);
  const [busy, setBusy] = useState(""),
    [done, setDone] = useState(""),
    [error, setError] = useState("");
  const source = scope === "filter" ? filtered : all;
  const rows = useMemo(() => anaEmailRows(source, includeReview), [source, includeReview]);
  const explanations=useEmailExplanations(rows);
  const allOrders = useMemo(() => new Set(all.map((row) => row.op)).size, [all]);
  const orders = scope === "filter" ? scopeOrders : allOrders;
  const divergentOrders = useMemo(() => new Set(rows.map((row) => row.op)).size, [rows]);
  const scopeText = useMemo(() => {
    const text = filterScope(scope === "all" ? null : filter);
    return bom ? { pt: `BOM ${bom.label} · ${text.pt}`, en: `BOM ${bom.label} · ${text.en}`, zh: `BOM ${bom.label} · ${text.zh}` } : text;
  }, [scope, filter, bom]);
  const now = new Date();
  const fileBase = anaEmailFileName(now);
  const excelName = `${fileBase}.xlsx`;
  const link = typeof location !== "undefined" ? `${location.origin}/?${new URLSearchParams({ modulo: "ana", ...(bom ? { bom: bom.id } : {}) })}` : "";
  const message = () => anaEmail({ rows, langs, orders, scope: scopeText, readAt, sender, link, attachment: excel ? excelName : undefined, now,explanations:explanations.explanations });
  const preview = useMemo(message, [rows, langs, orders, scopeText, sender, excel, readAt, link,explanations.explanations]);
  const toggleLang = (lang: AnaEmailLang) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setLangs((current) => {
      const next = event.target.checked ? ANA_EMAIL_LANGS.filter((value) => value === lang || current.includes(value)) : current.filter((value) => value !== lang);
      return next.length ? next : current;
    });
  function remember() {
    store.set(TO_KEY, to.trim());
    store.set(CC_KEY, cc.trim());
    store.set(SENDER_KEY, sender.trim());
    store.set(LANGS_KEY, langs.join(","));
  }
  async function excelBytes() {
    const x = await import("xlsx");
    const book = anaWorkbook(x, { rows, langs, readAt, scope: scopeText.pt, version: PORTAL_VERSION,explanations:explanations.explanations });
    return new Uint8Array(x.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
  }
  async function run(label: string, task: () => Promise<string>) {
    if(explanations.loading||explanations.error)return;
    setBusy(label);
    setError("");
    setDone("");
    try {
      setDone(await task());
    } catch (e) {
      setError((e as Error).message || "Não foi possível preparar o e-mail.");
    } finally {
      setBusy("");
    }
  }
  const draft = () =>
    run("Preparando o e-mail…", async () => {
      remember();
      const mail = message();
      const eml = buildEml({ to, cc, subject: mail.subject, text: mail.text, html: mail.html, attachments: excel ? [{ name: excelName, bytes: await excelBytes(), type: XLSX_TYPE }] : [] });
      saveFile(new TextEncoder().encode(eml), `${fileBase}.eml`, "message/rfc822");
      return `E-mail pronto baixado. Abra o arquivo: o Outlook mostra a mensagem${excel ? " com a planilha anexada" : ""}. Confira e clique em Enviar.`;
    });
  const email = () =>
    run("Abrindo o e-mail…", async () => {
      remember();
      if (excel) saveFile(await excelBytes(), excelName, XLSX_TYPE);
      const address = (value: string) => encodeURIComponent(value.trim()).replace(/%40/g, "@").replace(/%2C/gi, ",").replace(/%3B/gi, ";");
      const body = encodeURIComponent(preview.short);
      // Link de e-mail tem limite de tamanho: em chinês cada letra ocupa 9 caracteres na URL.
      if (body.length > 6000) throw Error("O texto ficou grande demais para Abrir no e-mail. Use E-mail pronto (Outlook) ou Copiar texto.");
      window.location.href = `mailto:${address(to)}?${cc.trim() ? `cc=${address(cc)}&` : ""}subject=${encodeURIComponent(preview.subject)}&body=${body}`;
      return excel ? `Planilha baixada (${excelName}). Anexe-a no e-mail que abriu.` : "E-mail aberto no programa padrão.";
    });
  const copy = () =>
    run("Copiando…", async () => {
      const mail = message();
      if (typeof ClipboardItem === "function" && navigator.clipboard?.write)
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([mail.html], { type: "text/html" }), "text/plain": new Blob([mail.text], { type: "text/plain" }) })]);
      else await navigator.clipboard.writeText(`${mail.subject}\n\n${mail.text}`);
      return "Texto copiado. Cole no Outlook ou no Teams.";
    });
  const spreadsheet = () =>
    run("Gerando a planilha…", async () => {
      saveFile(await excelBytes(), excelName, XLSX_TYPE);
      return `Planilha baixada (${excelName}).`;
    });
  const nothing = !rows.length;
  const preparing=!!busy||explanations.loading||!!explanations.error||explanations.explanations.some(note=>!note.text.trim());
  return (
    <Dialog open onOpenChange={(value) => !value && !busy && onClose()}>
      <DialogContent className="import-dialog scrap-dialog grafico-email-dialog ana-email-dialog">
        <DialogHeader>
          <DialogTitle>Enviar CHECK BOMS por e-mail</DialogTitle>
          <DialogDescription>Resumo das divergências KOB1 × ZPP009 com os esclarecimentos ao lado de cada item. A redação é revisada em português e pode ser ajustada antes do envio.</DialogDescription>
        </DialogHeader>
        <div className="grafico-email-body">
          <div className="grafico-email-fields">
            <label className="wide">
              Para (e-mail)
              <input type="email" multiple value={to} placeholder="nome@byd.com; outro@byd.com" onChange={(e) => setTo(e.target.value)} />
            </label>
            <label>
              Cópia (Cc)
              <input type="email" multiple value={cc} placeholder="opcional" onChange={(e) => setCc(e.target.value)} />
            </label>
            <label>
              Assinar o e-mail como
              <input value={sender} maxLength={80} placeholder="Seu nome" onChange={(e) => setSender(e.target.value)} />
            </label>
          </div>
          <fieldset className="grafico-email-include ana-email-langs">
            <legend>Idiomas do e-mail</legend>
            {ANA_EMAIL_LANGS.map((lang) => (
              <label key={lang}>
                <input type="checkbox" checked={langs.includes(lang)} onChange={toggleLang(lang)} />
                <span translate="no">
                  {ANA_LANG_LABELS[lang]}
                  <small>{lang === "pt" ? "saudação, resumo e pedido" : lang === "en" ? "greeting, summary and request" : "问候、汇总和请求"}</small>
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset className="grafico-email-include">
            <legend>O que vai no e-mail</legend>
            <label>
              <input type="radio" name="ana-scope" checked={scope === "filter"} onChange={() => setScope("filter")} />
              <span>
                Filtro atual da tela
                <small>{filterLabel}</small>
              </span>
            </label>
            <label>
              <input type="radio" name="ana-scope" checked={scope === "all"} onChange={() => setScope("all")} />
              <span>
                Todas as OPs da leitura
                <small>{count(allOrders)} OPs</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={includeReview} onChange={(e) => setIncludeReview(e.target.checked)} />
              <span>
                Incluir os itens a conferir
                <small>base incompleta ou quantidade/unidade a conferir</small>
              </span>
            </label>
            <label>
              <input type="checkbox" checked={excel} onChange={(e) => setExcel(e.target.checked)} />
              <span>
                Planilha em anexo
                <small>todas as linhas, com o cabeçalho nos idiomas escolhidos</small>
              </span>
            </label>
          </fieldset>
          <EmailExplanations state={explanations}/>
          <p className="grafico-email-note ana-email-count" role="status">
            {nothing ? (
              <>
                <TriangleAlert size={15} />
                <span>Nenhuma divergência neste recorte. Troque para "Todas as OPs da leitura" ou limpe os filtros.</span>
              </>
            ) : (
              <span>
                <b>
                  {count(rows.length)} {rows.length === 1 ? "item" : "itens"}
                </b>{" "}
                em <b>{count(divergentOrders)}</b> {divergentOrders === 1 ? "OP" : "OPs"} vão no e-mail.
              </span>
            )}
          </p>
          <div className="scrap-actions">
            <button className="primary" disabled={preparing || nothing} onClick={draft} title="Baixa o e-mail pronto (.eml): abre no Outlook como mensagem nova, com a planilha anexada">
              <Mail size={16} />
              E-mail pronto (Outlook)
            </button>
            <button disabled={preparing || nothing} onClick={email} title="Abre o programa de e-mail padrão com um texto curto; a planilha é baixada para anexar">
              <Send size={16} />
              Abrir no e-mail
            </button>
            <button disabled={preparing || nothing} onClick={copy}>
              <Copy size={16} />
              Copiar texto
            </button>
            <button disabled={preparing || nothing} onClick={spreadsheet}>
              <Download size={16} />
              Baixar planilha
            </button>
            {busy && <small role="status">{busy}</small>}
          </div>
          {error && (
            <p className="scrap-message error" role="alert">
              <TriangleAlert size={15} />
              <span>{error}</span>
            </p>
          )}
          {done && <p className="scrap-review-note grafico-email-done">{done}</p>}
          <details className="scrap-send-preview grafico-email-preview" open>
            <summary>
              <Mail size={13} />
              <span translate="no">{preview.subject}</span>
            </summary>
            <iframe className="scrap-email-preview" title="Prévia do e-mail" sandbox="" srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:16px 18px;background:#fff">${preview.html}</body></html>`} />
          </details>
        </div>
      </DialogContent>
    </Dialog>
  );
}


