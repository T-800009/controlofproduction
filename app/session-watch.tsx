import { useEffect, useState } from "react";
import { LogIn, X } from "lucide-react";

type Role = "admin" | "analyst" | "viewer" | null;

/**
 * A sessão de ADM/Analista dura 8 horas. Uma aba que fica aberta de um dia para o
 * outro continua mostrando os botões de alteração, mas o servidor já trata a pessoa
 * como Consulta (e recusa o que só o ADM faz). Ao voltar para a aba, e a cada 5 min,
 * o portal confere a sessão e avisa para entrar de novo.
 */
export function SessionWatch({ role, onLogin }: { role: Role; onLogin: () => void }) {
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (role !== "admin" && role !== "analyst") return;
    let stopped = false;
    const check = async () => {
      if (stopped || document.visibilityState === "hidden") return;
      try {
        const response = await fetch("/api/session", { cache: "no-store" });
        const data = response.ok ? ((await response.json().catch(() => null)) as { role?: string } | null) : null;
        if (!stopped && (response.status === 401 || (data && data.role !== role))) setEnded(true);
      } catch {
        // Sem rede: confere na próxima vez.
      }
    };
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const timer = setInterval(check, 5 * 60_000);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      clearInterval(timer);
    };
  }, [role]);
  if (!ended) return null;
  return (
    <div className="session-bar" role="alert">
      <LogIn size={15} />
      <span>
        <b>{role === "analyst" ? "Sua sessão de Analista terminou." : "Sua sessão de ADM terminou."}</b> Ela dura 8 horas: a tela ainda mostra os botões, mas o portal já trata você como Consulta. Entre de novo para continuar alterando.
      </span>
      <button type="button" className="session-login" onClick={onLogin}>
        Entrar de novo
      </button>
      <button type="button" aria-label="Fechar aviso" onClick={() => setEnded(false)}>
        <X size={14} />
      </button>
    </div>
  );
}
