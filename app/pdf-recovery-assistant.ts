import {openPcpGuide} from "../lib/pcp-assistant.ts";

type PdfRecoveryReason = "content" | "wrong-form" | "signature";

const ASSISTANT_ATTR = "data-pdf-recovery-assistant";
const STYLE_ID = "wbyd-pdf-recovery-assistant-style";

const normalizeText = (value: string | null | undefined) => (value || "").replace(/\s+/g, " ").trim();

export function pdfRecoveryReason(message: string): PdfRecoveryReason | null {
  const text = normalizeText(message);
  if (
    text.includes("O PDF precisa manter os itens e valores do formulário") ||
    text.includes("O conteúdo da cópia de continuidade foi alterado") ||
    text.includes("Os itens, valores ou quadros do formulário foram alterados") ||
    text.includes("A devolução precisa preservar a versão")
  ) return "content";
  if (text.includes("Envie o PDF assinado do formulário")) return "wrong-form";
  if (
    text.includes("nova assinatura digital válida") ||
    text.includes("ainda não tem uma nova assinatura digital válida") ||
    text.includes("salvo diretamente no Adobe")
  ) {
    return "signature";
  }
  return null;
}

const copyFor = (reason: PdfRecoveryReason) => {
  if (reason === "wrong-form") {
    return {
      title: "PDF de outro formulário detectado",
      explanation: "O arquivo escolhido não pertence a este formulário. O portal bloqueou o envio para evitar misturar assinaturas e documentos.",
      firstStep: "Baixe novamente a versão atual deste formulário pelo botão abaixo.",
    };
  }
  if (reason === "signature") {
    return {
      title: "Assinatura digital não pôde ser aproveitada",
      explanation: "O PDF chegou ao portal, mas não há uma nova assinatura digital válida que possa ser adicionada com segurança ao histórico.",
      firstStep: "Baixe a versão segura preparada pelo portal e abra esse arquivo no Adobe Acrobat Reader.",
    };
  }
  return {
    title: "Alteração no PDF detectada",
    explanation: "A comparação detectou uma diferença na estrutura do PDF. Isso pode ser um metadado gravado pelo Adobe ou uma alteração real no conteúdo. O portal manteve as versões e assinaturas anteriores no histórico.",
    firstStep: "Baixe a versão segura preparada pelo portal. Ela preserva o arquivo correto e as aprovações que já existem.",
  };
};

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .scrap-pdf-recovery-assistant{
      margin:12px 0 16px;
      padding:15px 16px;
      border:1px solid color-mix(in srgb,var(--w-warning-text,#f5b942) 42%,var(--ui-line,#ffffff18));
      border-radius:8px;
      background:color-mix(in srgb,var(--w-warning-text,#f5b942) 7%,var(--w-surface,#11161d));
      display:grid;
      gap:12px;
    }
    .scrap-pdf-recovery-head{display:flex;align-items:flex-start;gap:10px;min-width:0}
    .scrap-pdf-recovery-icon{
      width:26px;height:26px;flex:0 0 26px;border-radius:50%;display:grid;place-items:center;
      border:1px solid color-mix(in srgb,var(--w-warning-text,#f5b942) 48%,transparent);
      color:var(--w-warning-text,#f5b942);font-weight:900;font-size:14px;
    }
    .scrap-pdf-recovery-head>div{min-width:0}
    .scrap-pdf-recovery-head b{display:block;font-size:13px;line-height:1.45;color:var(--w-text,#f4f4f4)}
    .scrap-pdf-recovery-head small{display:block;margin-top:3px;font-size:11px;line-height:1.5;color:var(--w-text-2,#b0b0b0)}
    .scrap-pdf-recovery-assistant p{margin:0;font-size:12px;line-height:1.65;color:var(--w-text-2,#b0b0b0)}
    .scrap-pdf-recovery-assistant ol{margin:0;padding-left:20px;font-size:12px;line-height:1.75;color:var(--w-text-2,#b0b0b0)}
    .scrap-pdf-recovery-actions{display:flex;gap:8px;flex-wrap:wrap}
    .scrap-pdf-recovery-actions button{min-height:38px}
    .scrap-pdf-recovery-actions button:first-child{
      background:var(--w-strong-bg,var(--w-brand,#e32636));
      border-color:var(--w-border-strong,var(--w-brand,#e32636));
      color:var(--w-strong-fg,#fff);
    }
    .scrap-pdf-recovery-status{min-height:17px;font-size:11px!important;color:var(--w-text-3,var(--w-text-2,#b0b0b0))!important}
    @media (max-width:700px){.scrap-pdf-recovery-actions button{width:100%}}
  `;
  document.head.appendChild(style);
}

function findAction(dialog: Element, pattern: RegExp) {
  return Array.from(dialog.querySelectorAll<HTMLButtonElement>("button")).find((button) => pattern.test(normalizeText(button.textContent)));
}

function makeButton(label: string, action: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

function renderAssistant(error: HTMLElement, reason: PdfRecoveryReason, errorText: string) {
  const dialog = error.closest(".scrap-dialog");
  if (!dialog) return;

  dialog.querySelector<HTMLElement>(`[${ASSISTANT_ATTR}]`)?.remove();
  ensureStyles();

  const copy = copyFor(reason);
  const assistant = document.createElement("aside");
  assistant.className = "scrap-pdf-recovery-assistant";
  assistant.setAttribute(ASSISTANT_ATTR, "1");
  assistant.dataset.error = errorText;
  assistant.setAttribute("aria-live", "polite");
  assistant.setAttribute("aria-label", "Assistente de recuperação do PDF");

  const head = document.createElement("div");
  head.className = "scrap-pdf-recovery-head";
  const icon = document.createElement("span");
  icon.className = "scrap-pdf-recovery-icon";
  icon.textContent = "!";
  icon.setAttribute("aria-hidden", "true");
  const heading = document.createElement("div");
  const title = document.createElement("b");
  title.textContent = `Assistente para corrigir · ${copy.title}`;
  const subtitle = document.createElement("small");
  subtitle.textContent = "A validação continua ativa; o assistente só recupera o fluxo usando a versão correta do portal.";
  heading.appendChild(title);
  heading.appendChild(subtitle);
  head.appendChild(icon);
  head.appendChild(heading);

  const explanation = document.createElement("p");
  explanation.textContent = copy.explanation;

  const steps = document.createElement("ol");
  for (const text of [
    copy.firstStep,
    "No Adobe, assine somente o quadro pendente e salve o próprio PDF. Não use Imprimir em PDF, conversores ou editores que recriem o arquivo.",
    "Volte ao portal e use Anexar novamente. O portal fará a conferência antes de permitir salvar a nova versão.",
  ]) {
    const item = document.createElement("li");
    item.textContent = text;
    steps.appendChild(item);
  }

  const status = document.createElement("p");
  status.className = "scrap-pdf-recovery-status";
  status.setAttribute("role", "status");

  const actions = document.createElement("div");
  actions.className = "scrap-pdf-recovery-actions";

  const clickExisting = (pattern: RegExp, success: string) => {
    const target = findAction(dialog, pattern);
    if (!target) {
      status.textContent = "A ação não está disponível nesta tela. Feche e abra o formulário novamente para atualizar os controles.";
      return;
    }
    if (target.disabled) {
      status.textContent = "O portal está processando outra ação. Assim que terminar, tente este botão novamente.";
      return;
    }
    status.textContent = success;
    target.click();
  };

  actions.appendChild(makeButton("Corrigir e baixar versão segura", () =>
    clickExisting(/Baixar PDF (?:para assinar|assinado)/i, "Preparando a versão segura do PDF…"),
  ));
  actions.appendChild(makeButton("Verificar PDF atual", () =>
    clickExisting(/Verificar PDF para assinatura/i, "Verificando campos, restrições e assinaturas do PDF atual…"),
  ));
  actions.appendChild(makeButton("Anexar novamente", () =>
    clickExisting(/Anexar PDF assinado/i, "Selecione o PDF salvo diretamente pelo Adobe."),
  ));
  actions.appendChild(makeButton("Ver ajuda no Assistente PCP", () => openPcpGuide("pdf")));

  assistant.appendChild(head);
  assistant.appendChild(explanation);
  assistant.appendChild(steps);
  assistant.appendChild(actions);
  assistant.appendChild(status);
  error.insertAdjacentElement("afterend", assistant);
}

function syncPdfRecoveryAssistant() {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>(".scrap-dialog"));
  for (const dialog of dialogs) {
    const error = dialog.querySelector<HTMLElement>(".scrap-message.error");
    const existing = dialog.querySelector<HTMLElement>(`[${ASSISTANT_ATTR}]`);
    if (!error) {
      existing?.remove();
      continue;
    }
    const errorText = normalizeText(error.textContent);
    const reason = pdfRecoveryReason(errorText);
    if (!reason) {
      existing?.remove();
      continue;
    }
    if (existing?.dataset.error === errorText) continue;
    renderAssistant(error, reason, errorText);
  }
}

export function installPdfRecoveryAssistant() {
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      syncPdfRecoveryAssistant();
    });
  };

  const observer = new MutationObserver(schedule);
  const start = () => {
    if (!document.body) return;
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    schedule();
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();

  return () => observer.disconnect();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  const runtime = window as Window & { __wbydPdfRecoveryAssistantCleanup?: () => void };
  runtime.__wbydPdfRecoveryAssistantCleanup?.();
  runtime.__wbydPdfRecoveryAssistantCleanup = installPdfRecoveryAssistant();
}
