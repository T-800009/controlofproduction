import { requestJson } from "@/lib/api";
import type { ScrapForm } from "@/lib/scrap-form";

const BUTTON_CLASS = "scrap-conclude-button";
const STYLE_ID = "scrap-conclude-style";

type ScrapList = { forms: ScrapForm[]; canEdit: boolean };

function installStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .${BUTTON_CLASS} {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-left: 8px;
      min-height: 26px;
      padding: 4px 10px;
      border: 1px solid rgba(52, 211, 153, .7);
      border-radius: 6px;
      background: rgba(16, 185, 129, .10);
      color: #a7f3d0;
      font-size: 11px;
      font-style: normal;
      font-weight: 700;
      line-height: 1;
      letter-spacing: .01em;
      cursor: pointer;
      white-space: nowrap;
      transition: background .15s ease, border-color .15s ease, color .15s ease, opacity .15s ease;
    }
    .${BUTTON_CLASS}:hover,
    .${BUTTON_CLASS}:focus-visible {
      background: rgba(16, 185, 129, .20);
      border-color: rgba(52, 211, 153, 1);
      color: #d1fae5;
      outline: none;
    }
    .${BUTTON_CLASS}[aria-disabled="true"] {
      cursor: wait;
      opacity: .65;
    }
  `;
  document.head.appendChild(style);
}

function importedRow(row: Element) {
  return Array.from(row.querySelectorAll(".scrap-row-status small")).some((node) => node.textContent?.trim() === "Importado");
}

async function conclude(row: HTMLElement, control: HTMLElement) {
  if (control.getAttribute("aria-disabled") === "true") return;
  const number = row.querySelector(".scrap-row-id b")?.textContent?.trim() || "";
  if (!number) return;
  if (!window.confirm(`Concluir ${number} como assinado?\n\nO portal só conclui se todas as assinaturas obrigatórias já estiverem reconhecidas.`)) return;

  control.setAttribute("aria-disabled", "true");
  const previous = control.textContent || "Concluir";
  control.textContent = "Concluindo…";
  try {
    const list = (await requestJson("/api/scrap-forms")) as ScrapList;
    if (!list.canEdit) throw Error("Somente Analista ou Administrador pode concluir o formulário.");
    const form = list.forms.find((entry) => entry.number === number);
    if (!form) throw Error(`${number} não foi encontrado. Atualize a lista e tente novamente.`);
    if (form.status === "signed") {
      location.reload();
      return;
    }
    if (form.status !== "signing") throw Error("Este formulário não está aguardando conclusão.");
    if (!form.data.source || form.files.some((file) => file.kind === "generated"))
      throw Error("A conclusão direta é usada para formulários importados. Nos formulários emitidos pelo portal, anexe o PDF final assinado.");

    const result = (await requestJson("/api/scrap-forms", {
      action: "update",
      id: form.id,
      revision: form.revision,
      data: form.data,
    })) as { form: ScrapForm };

    if (result.form.status !== "signed") throw Error("Ainda existe assinatura obrigatória pendente. Abra o formulário e confira os quadros de aprovação.");
    location.reload();
  } catch (error) {
    control.removeAttribute("aria-disabled");
    control.textContent = previous;
    window.alert((error as Error).message || "Não foi possível concluir o formulário.");
  }
}

function enhanceRows() {
  for (const row of Array.from(document.querySelectorAll<HTMLElement>(".scrap-list .scrap-row"))) {
    const statusWrap = row.querySelector<HTMLElement>(".scrap-row-status");
    const status = statusWrap?.querySelector<HTMLElement>(".scrap-status");
    if (!statusWrap || !status || status.textContent?.trim() !== "Conferir assinaturas" || !importedRow(row)) continue;
    if (statusWrap.querySelector(`.${BUTTON_CLASS}`)) continue;

    const control = document.createElement("span");
    control.className = BUTTON_CLASS;
    control.setAttribute("role", "button");
    control.setAttribute("tabindex", "0");
    control.setAttribute("title", "Concluir o formulário quando todas as assinaturas já estiverem reconhecidas");
    control.textContent = "Concluir";
    control.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      void conclude(row, control);
    });
    control.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      void conclude(row, control);
    });
    status.insertAdjacentElement("afterend", control);
  }
}

export function startScrapConcludeButton() {
  if (typeof document === "undefined") return;
  installStyle();
  const start = () => {
    enhanceRows();
    const root = document.getElementById("root");
    if (!root) return;
    new MutationObserver(enhanceRows).observe(root, { childList: true, subtree: true });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else queueMicrotask(start);
}

startScrapConcludeButton();
