import { useEffect, useState } from "react";
import { DatabaseZap, X } from "lucide-react";
import { QUOTA_EVENT } from "@/lib/api";

/** O servidor marca este cookie (sem dado nenhum) quando a entrada aconteceu sem gravar no banco. */
const hinted = () => typeof document !== "undefined" && /(?:^|;\s*)wbyd_notice=write-quota(?:;|$)/.test(document.cookie);

/** Aviso único quando o banco recusa gravações (cota diária do Cloudflare D1): em vez de erros soltos em cada tela. */
export function QuotaBanner() {
  const [show, setShow] = useState(hinted);
  useEffect(() => {
    const on = () => setShow(true);
    window.addEventListener(QUOTA_EVENT, on);
    return () => window.removeEventListener(QUOTA_EVENT, on);
  }, []);
  if (!show) return null;
  return (
    <div className="quota-bar" role="status">
      <DatabaseZap size={15} />
      <span>
        <b>Gravação pausada até as 21h (horário de Brasília).</b> A cota diária de gravação do banco no Cloudflare acabou. A consulta continua normal; importar, marcar OK, mudar status e salvar observações voltam na renovação da cota.
      </span>
      <button type="button" aria-label="Fechar aviso" onClick={() => setShow(false)}>
        <X size={14} />
      </button>
    </div>
  );
}
