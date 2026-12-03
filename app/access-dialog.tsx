import { useEffect, useState } from "react";
import { Copy, Database, KeyRound, Link2, LockKeyhole, LockKeyholeOpen, RefreshCw, ShieldCheck, TriangleAlert, UserX } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { requestJson } from "@/lib/api";

type Summary = { mode: "open" | "closed"; link: string | null; linkCreatedAt: string | null; activeSessions: number; analystConfigured: boolean; viewerPasswordConfigured: boolean };
type Usage = {
  provider: string;
  dbBytes: number | null;
  limits: { dbBytes: number; readsPerDay: number; writesPerDay: number; requestsPerDay: number };
  pdfs: { files: number; bytes: number };
  prints: { files: number; bytes: number };
  counts: { scrapForms: number; ccForms: number; dossies: number; datasets: number; entries: number; notes: number };
  monthlyGrowth: number | null;
  monthsLeft: number | null;
};
const mb = (bytes: number) => (bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 }) + " MB";
const count = (value: number) => value.toLocaleString("pt-BR");
function horizon(months: number) {
  if (months >= 120) return "mais de 10 anos";
  if (months >= 24) return `cerca de ${Math.floor(months / 12)} anos`;
  if (months >= 12) return "cerca de 1 ano";
  return months <= 1 ? "menos de 2 meses" : `cerca de ${months} meses`;
}

/** Uso do banco comparado com o plano grátis do Cloudflare (Workers Free + D1). */
function UsagePanel() {
  const [usage, setUsage] = useState<Usage | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    requestJson("/api/usage").then(setUsage).catch((e) => setError((e as Error).message));
  }, []);
  if (error) return <p className="access-usage-error">Uso do banco indisponível: {error}</p>;
  if (!usage)
    return (
      <p className="access-loading" role="status">
        <RefreshCw size={15} className="spin" />
        Medindo o uso do banco…
      </p>
    );
  const percent = usage.dbBytes === null ? null : Math.min(100, (usage.dbBytes / usage.limits.dbBytes) * 100);
  return (
    <div className="access-usage-body">
      {usage.dbBytes !== null ? (
        <>
          <div className="access-usage-head">
            <b>{mb(usage.dbBytes)}</b>
            <span>de {mb(usage.limits.dbBytes)} do banco D1 ({percent!.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%)</span>
          </div>
          <div className={`access-usage-bar${percent! > 80 ? " danger" : percent! > 60 ? " warning" : ""}`} role="img" aria-label={`${percent!.toFixed(1)}% do limite de 500 MB`}>
            <i style={{ width: `${Math.max(1, percent!)}%` }} />
          </div>
        </>
      ) : (
        <p>O banco é {usage.provider === "turso" ? "Turso" : "outro provedor"}: o tamanho aparece no painel dele.</p>
      )}
      <ul>
        <li>
          PDFs dos formulários: <b>{count(usage.pdfs.files)}</b> · {mb(usage.pdfs.bytes)} ({count(usage.counts.scrapForms)} Scrap Forms e {count(usage.counts.ccForms)} baixas em CC)
        </li>
        <li>
          Prints dos dossiês: <b>{count(usage.prints.files)}</b> · {mb(usage.prints.bytes)} ({count(usage.counts.dossies)} dossiês)
        </li>
        <li>
          BOMs e bases: <b>{count(usage.counts.datasets)}</b> · {count(usage.counts.entries)} linhas · {count(usage.counts.notes)} observações da Ana
        </li>
        {usage.monthlyGrowth !== null && (
          <li>
            Crescimento médio: <b>{mb(usage.monthlyGrowth)} por mês</b>
            {usage.monthsLeft !== null && <> · no ritmo atual, o espaço grátis dura {horizon(usage.monthsLeft)}</>}
          </li>
        )}
      </ul>
      <small>
        Plano grátis: banco de até 500 MB, {count(usage.limits.readsPerDay)} linhas lidas e {count(usage.limits.writesPerDay)} gravadas por dia, {count(usage.limits.requestsPerDay)} acessos por dia (zeram às 21h de Brasília). Os PDFs são o que mais ocupa; perto do limite, baixe e apague os antigos ou passe para o Workers Paid (US$ 5/mês, banco de até 10 GB).
      </small>
    </div>
  );
}
const when = (value: string | null) => (value ? new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "");

/** Janela "Acesso" (só ADM): consulta aberta ou fechada, link de consulta e sessões. */
export default function AccessDialog({ onClose, onChanged }: { onClose: () => void; onChanged: (mode: "open" | "closed") => void }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  useEffect(() => {
    requestJson("/api/access").then(setSummary).catch((e) => setError((e as Error).message));
  }, []);
  async function act(label: string, body: Record<string, string>, done: (next: Summary) => string) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      const next: Summary = await requestJson("/api/access", body);
      setSummary(next);
      onChanged(next.mode);
      setNotice(done(next));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function copy() {
    if (!summary?.link) return;
    try {
      await navigator.clipboard.writeText(summary.link);
      setNotice("Link copiado. Mande para quem só precisa consultar.");
    } catch {
      setNotice("Selecione o link e copie com Ctrl+C.");
    }
  }
  const mode = summary?.mode;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="import-dialog access-dialog">
        <DialogHeader>
          <DialogTitle>Acesso ao portal</DialogTitle>
          <DialogDescription>Quem não tem a senha de administrador só consegue ver. Importar, marcar, editar e apagar exigem a senha.</DialogDescription>
        </DialogHeader>
        {!summary && !error && (
          <p className="access-loading" role="status">
            <RefreshCw size={15} className="spin" />
            Lendo a configuração…
          </p>
        )}
        {summary && (
          <div className="access-body">
            <fieldset className="access-modes">
              <legend>Quem pode consultar</legend>
              <label className={mode === "open" ? "selected" : ""}>
                <input type="radio" name="access-mode" checked={mode === "open"} disabled={!!busy} onChange={() => act("mode", { action: "mode", mode: "open" }, () => "Consulta aberta: quem tem o endereço vê o portal, sem alterar nada.")} />
                <LockKeyholeOpen size={18} />
                <span>
                  <b>Aberto para consulta</b>
                  <small>Qualquer pessoa com o endereço do portal vê tudo, sem poder alterar.</small>
                </span>
              </label>
              <label className={mode === "closed" ? "selected" : ""}>
                <input type="radio" name="access-mode" checked={mode === "closed"} disabled={!!busy} onChange={() => act("mode", { action: "mode", mode: "closed" }, () => "Consulta fechada: só entra quem abrir o link de consulta ou tiver uma senha.")} />
                <LockKeyhole size={18} />
                <span>
                  <b>Fechado (recomendado)</b>
                  <small>Para ver, a pessoa abre o link de consulta abaixo. O endereço sozinho pede senha.</small>
                </span>
              </label>
            </fieldset>
            {mode === "open" && (
              <p className="access-warning">
                <TriangleAlert size={16} />
                <span>Os dados são sensíveis: no modo aberto, qualquer pessoa que receber o endereço vê BOMs, saldos, valores e os PDFs assinados (o certificado digital traz os dados de quem assinou).</span>
              </p>
            )}
            <section className="access-link">
              <h3>
                <Link2 size={16} />
                Link de consulta
              </h3>
              {summary.link ? (
                <>
                  <div className="access-link-row">
                    <input readOnly value={summary.link} aria-label="Link de consulta" onFocus={(event) => event.currentTarget.select()} />
                    <button type="button" onClick={copy} disabled={!!busy}>
                      <Copy size={15} />
                      Copiar
                    </button>
                  </div>
                  <small>
                    Criado em {when(summary.linkCreatedAt)}. Quem abrir o link fica 30 dias no modo consulta naquele navegador. Gerar um link novo desliga o anterior e quem entrou por ele.
                  </small>
                </>
              ) : (
                <small>Ainda não há link. Gere um para mandar a quem só precisa consultar quando o portal estiver fechado.</small>
              )}
              <button type="button" className="text-button" disabled={!!busy} onClick={() => act("link", { action: "link" }, () => (summary.link ? "Link novo gerado. O anterior parou de funcionar." : "Link gerado. Copie e mande para quem só consulta."))}>
                <KeyRound size={15} />
                {summary.link ? "Gerar link novo" : "Gerar link de consulta"}
              </button>
            </section>
            <section className="access-usage">
              <h3>
                <Database size={16} />
                Uso do Cloudflare (plano grátis)
              </h3>
              <UsagePanel />
            </section>
            <section className="access-sessions">
              <h3>
                <ShieldCheck size={16} />
                Sessões abertas: {summary.activeSessions}
              </h3>
              <small>Se a senha ou o link vazou, troque a senha no Cloudflare (Secret PORTAL_PASSWORD), gere um link novo e encerre as sessões.</small>
              <button type="button" className="text-button" disabled={!!busy} onClick={() => act("sessions", { action: "end-sessions" }, () => "Todas as outras sessões foram encerradas. A sua continua.")}>
                <UserX size={15} />
                Encerrar as outras sessões
              </button>
            </section>
          </div>
        )}
        {busy && (
          <p className="access-loading" role="status">
            <RefreshCw size={15} className="spin" />
            Salvando…
          </p>
        )}
        {notice && <p className="access-notice" role="status">{notice}</p>}
        {error && (
          <p className="scrap-message error" role="alert">
            <TriangleAlert size={15} />
            <span>{error}</span>
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
