/**
 * Layout de e-mail em formato de relatório (cabeçalho, indicadores, pedido em
 * destaque, tabelas com selos, barras e botão), para Outlook, Gmail e celular.
 *
 * Regras de compatibilidade (o Outlook do Windows desenha com o motor do Word):
 *  - tudo em <table> com estilo inline; nada de flex, grid ou CSS externo;
 *  - degradê e cantos arredondados são enfeite: sem eles (Outlook) fica a cor sólida;
 *  - barras de progresso são células de tabela com largura em %, não <div>;
 *  - imagens com width/height fixos (o Outlook ignora max-width);
 *  - todo texto vindo de dados passa por esc().
 */

export type Tone = "blue" | "green" | "amber" | "red" | "gray";
export type ReportCell = string | { text: string; tone: Tone };
export type ReportColumn = { label: string; align?: "left" | "right" | "center"; nowrap?: boolean; bold?: boolean; pill?: boolean; width?: number };
export type ReportBlock =
  | { type: "header"; eyebrow: string; title: string; subtitle: string }
  | { type: "p"; text: string; muted?: boolean }
  | { type: "kpis"; items: { label: string; value: string; note?: string; tone: Tone }[] }
  | { type: "callout"; title: string; text: string; items?: string[]; tone: Tone }
  | { type: "section"; title: string; note?: string }
  | { type: "table"; columns: ReportColumn[]; rows: ReportCell[][]; more?: string }
  | { type: "progress"; rows: { label: string; percent: number | null; value: string; color: string }[] }
  /** Grade de quadrinhos coloridos (uma OP cada): gráfico que o Outlook mostra sem imagem. */
  | { type: "tiles"; items: { label: string; mark: string; tone: Tone }[]; perRow?: number }
  | { type: "image"; src: string; alt: string; width: number; height: number }
  | { type: "button"; text: string; href: string; note?: string }
  | { type: "closing"; words?: string; sender: string }
  | { type: "footer"; text: string };

/** Largura útil do corpo: a dos gráficos (lib/grafico-email.ts). */
export const REPORT_WIDTH = 720;
const PAD = 24;
const FONT = "'Segoe UI',Calibri,Arial,Helvetica,sans-serif";
const INK = "#111b26",
  TEXT = "#334354",
  MUTED = "#5a6878",
  LINE = "#dfe5ec",
  SOFT = "#f5f7fa";
const TONES: Record<Tone, { ink: string; bg: string; edge: string }> = {
  blue: { ink: "#1d59a6", bg: "#e8f0fa", edge: "#2a6fc9" },
  green: { ink: "#13733f", bg: "#e3f5ea", edge: "#1c9a55" },
  amber: { ink: "#8a5200", bg: "#fdf1dc", edge: "#df8706" },
  red: { ink: "#a3202b", bg: "#fde8ea", edge: "#dc3b46" },
  gray: { ink: "#41576b", bg: "#edf2f6", edge: "#7b91a5" },
};

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
/** **negrito** do texto vira <b>; quebra de linha vira <br>. */
const rich = (text: string) => esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : "#");

export function pill(text: string, tone: Tone) {
  const t = TONES[tone];
  return `<span style="display:inline-block;padding:2px 8px;border-radius:10px;background:${t.bg};color:${t.ink};border:1px solid ${t.edge}40;font-size:11px;font-weight:bold;line-height:16px;white-space:nowrap">${esc(text)}</span>`;
}

function row(content: string, padding = `0 ${PAD}px`) {
  return `<tr><td style="padding:${padding}">${content}</td></tr>`;
}

function header(block: Extract<ReportBlock, { type: "header" }>) {
  return (
    `<tr><td bgcolor="#1f3550" style="background:#1f3550;background-image:linear-gradient(180deg,rgba(255,255,255,.12) 0%,rgba(255,255,255,0) 55%),linear-gradient(135deg,#172433 0%,#1f3d63 60%,#2a5f9e 100%);padding:22px ${PAD}px 20px;border-radius:14px 14px 0 0">` +
    `<p style="margin:0 0 6px;font-size:10px;letter-spacing:1.6px;font-weight:bold;color:#b9cbe0">${esc(block.eyebrow)}</p>` +
    `<p style="margin:0;font-size:22px;line-height:28px;font-weight:bold;color:#ffffff">${esc(block.title)}</p>` +
    `<p style="margin:6px 0 0;font-size:13px;line-height:18px;color:#dbe5f0">${esc(block.subtitle)}</p>` +
    `</td></tr>`
  );
}

function kpis(block: Extract<ReportBlock, { type: "kpis" }>) {
  if (!block.items.length) return "";
  const gap = 10,
    width = Math.floor((REPORT_WIDTH - gap * (block.items.length - 1)) / block.items.length);
  const cells = block.items
    .map((item, index) => {
      const t = TONES[item.tone];
      return (
        (index ? `<td width="${gap}" style="width:${gap}px;font-size:0;line-height:0">&nbsp;</td>` : "") +
        `<td width="${width}" valign="top" bgcolor="${SOFT}" style="width:${width}px;background:${SOFT};border:1px solid ${LINE};border-top:3px solid ${t.edge};border-radius:10px;padding:12px 14px">` +
        `<p style="margin:0;font-size:11px;line-height:15px;color:${MUTED};font-weight:bold">${esc(item.label)}</p>` +
        `<p style="margin:4px 0 2px;font-size:24px;line-height:30px;color:${t.ink};font-weight:bold">${esc(item.value)}</p>` +
        (item.note ? `<p style="margin:0;font-size:11px;line-height:15px;color:${MUTED}">${esc(item.note)}</p>` : "") +
        `</td>`
      );
    })
    .join("");
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;margin:4px 0 16px"><tr>${cells}</tr></table>`);
}

function callout(block: Extract<ReportBlock, { type: "callout" }>) {
  const t = TONES[block.tone];
  const items = block.items?.length ? `<ul style="margin:8px 0 0 18px;padding:0;color:${TEXT};font-size:13px;line-height:19px">${block.items.map((item) => `<li style="margin:0 0 3px">${rich(item)}</li>`).join("")}</ul>` : "";
  return row(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr>` +
      `<td bgcolor="${t.bg}" style="background:${t.bg};border-left:4px solid ${t.edge};border-radius:0 10px 10px 0;padding:14px 16px">` +
      `<p style="margin:0 0 6px;font-size:13px;font-weight:bold;color:${t.ink}">${esc(block.title)}</p>` +
      `<p style="margin:0;font-size:13.5px;line-height:20px;color:${INK}">${rich(block.text)}</p>${items}` +
      `</td></tr></table>`,
  );
}

function table(block: Extract<ReportBlock, { type: "table" }>) {
  if (!block.rows.length) return "";
  const align = (column: ReportColumn) => column.align || "left";
  const head = block.columns
    .map((column) => `<th align="${align(column)}" bgcolor="#edf1f5" style="background:#edf1f5;padding:7px 9px;font-size:10.5px;letter-spacing:.4px;text-transform:uppercase;color:${MUTED};text-align:${align(column)};border-bottom:1px solid ${LINE};white-space:nowrap${column.width ? `;width:${column.width}px` : ""}">${esc(column.label)}</th>`)
    .join("");
  const body = block.rows
    .map((cells, index) => {
      const background = index % 2 ? "#f8fbfd" : "#ffffff";
      return (
        `<tr>` +
        cells
          .map((cell, column) => {
            const spec = block.columns[column] || { label: "" };
            const text = typeof cell === "string" ? cell : cell.text;
            const [first, ...rest] = text.split("\n");
            const content =
              typeof cell !== "string" || spec.pill
                ? pill(text, typeof cell === "string" ? "gray" : cell.tone)
                : (spec.bold ? `<b>${esc(first)}</b>` : esc(first)) + rest.map((line) => `<br><span style="color:${MUTED};font-size:11px">${esc(line)}</span>`).join("");
            return `<td align="${align(spec)}" valign="top" bgcolor="${background}" style="background:${background};padding:7px 9px;font-size:12px;line-height:17px;color:${INK};text-align:${align(spec)};border-bottom:1px solid ${LINE}${spec.nowrap ? ";white-space:nowrap" : ""}">${content}</td>`;
          })
          .join("") +
        `</tr>`
      );
    })
    .join("");
  const more = block.more ? `<p style="margin:6px 0 0;font-size:11.5px;line-height:16px;color:${MUTED}">${esc(block.more)}</p>` : "";
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid ${LINE};margin:0"><tr>${head}</tr>${body}</table>${more}`, `0 ${PAD}px 18px`);
}

function progress(block: Extract<ReportBlock, { type: "progress" }>) {
  const rows = block.rows
    .map((item) => {
      const value = item.percent === null ? 0 : Math.max(0, Math.min(100, Math.round(item.percent)));
      const bar =
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>` +
        (value > 0 ? `<td width="${value}%" bgcolor="${item.color}" style="background:${item.color};height:9px;font-size:0;line-height:0;border-radius:5px 0 0 5px">&nbsp;</td>` : "") +
        (value < 100 ? `<td bgcolor="#e6ebf0" style="background:#e6ebf0;height:9px;font-size:0;line-height:0">&nbsp;</td>` : "") +
        `</tr></table>`;
      return (
        `<tr><td width="96" style="width:96px;padding:5px 10px 5px 0;font-size:12px;font-weight:bold;color:${INK};white-space:nowrap">${esc(item.label)}</td>` +
        `<td style="padding:5px 0">${bar}</td>` +
        `<td width="230" style="width:230px;padding:5px 0 5px 12px;font-size:11.5px;color:${TEXT}">${esc(item.value)}</td></tr>`
      );
    })
    .join("");
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px">${rows}</table>`);
}

/** Cor cheia dos quadrinhos: a mesma leitura do site (verde concluída, âmbar em espera). */
const TILE: Record<Tone, { bg: string; ink: string }> = {
  green: { bg: "#00854a", ink: "#ffffff" },
  amber: { bg: "#ffb224", ink: "#2b1a00" },
  red: { bg: "#d30f28", ink: "#ffffff" },
  blue: { bg: "#1457ff", ink: "#ffffff" },
  gray: { bg: "#e4e8ee", ink: "#3b4450" },
};
function tiles(block: Extract<ReportBlock, { type: "tiles" }>) {
  if (!block.items.length) return "";
  const perRow = block.perRow || 10,
    width = Math.floor(REPORT_WIDTH / perRow) - 5;
  const lines: string[] = [];
  for (let i = 0; i < block.items.length; i += perRow) {
    const cells = block.items.slice(i, i + perRow).map((item) => {
      const t = TILE[item.tone];
      return `<td width="${width}" align="center" bgcolor="${t.bg}" style="width:${width}px;background:${t.bg};border-radius:8px;padding:8px 2px;color:${t.ink};text-align:center"><b style="font-size:13px;line-height:17px">${esc(item.label)}</b><br><span style="font-size:10.5px;line-height:14px">${esc(item.mark)}</span></td>`;
    });
    // Completa a última linha para os quadrinhos não esticarem.
    while (cells.length < perRow && block.items.length > perRow) cells.push(`<td width="${width}" style="width:${width}px;font-size:0">&nbsp;</td>`);
    lines.push(`<tr>${cells.join("")}</tr>`);
  }
  return row(`<table role="presentation" cellpadding="0" cellspacing="5" style="border-collapse:separate;margin:0 0 14px -5px">${lines.join("")}</table>`);
}

export function renderReport(blocks: ReportBlock[]) {
  const out: string[] = [];
  for (const block of blocks) {
    if (block.type === "header") out.push(header(block), `<tr><td style="height:20px;font-size:0;line-height:0">&nbsp;</td></tr>`);
    else if (block.type === "p") out.push(row(`<p style="margin:0 0 12px;font-size:${block.muted ? "12px" : "14px"};line-height:${block.muted ? "17px" : "21px"};color:${block.muted ? MUTED : INK}">${rich(block.text)}</p>`));
    else if (block.type === "kpis") out.push(kpis(block));
    else if (block.type === "callout") out.push(callout(block));
    else if (block.type === "section")
      out.push(
        row(
          `<p style="margin:6px 0 ${block.note ? "2px" : "8px"};font-size:14px;font-weight:bold;color:${INK}">${esc(block.title)}</p>` +
            (block.note ? `<p style="margin:0 0 8px;font-size:11.5px;line-height:16px;color:${MUTED}">${esc(block.note)}</p>` : ""),
        ),
      );
    else if (block.type === "table") out.push(table(block));
    else if (block.type === "progress") out.push(progress(block));
    else if (block.type === "tiles") out.push(tiles(block));
    else if (block.type === "image")
      // width/height fixos: o Outlook respeita os atributos (o PNG tem o dobro, para ficar nítido).
      out.push(row(`<img src="${esc(block.src)}" width="${block.width}" height="${block.height}" alt="${esc(block.alt)}" style="display:block;width:${block.width}px;max-width:100%;height:auto;border:1px solid ${LINE};border-radius:10px">`, `0 ${PAD}px 16px`));
    else if (block.type === "button")
      out.push(
        row(
          `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 ${block.note ? "6px" : "18px"}"><tr><td bgcolor="#2a6fc9" style="background:#2a6fc9;background-image:linear-gradient(180deg,#5a9de6,#1f5cae);border-radius:9px;border:1px solid #1a4f96">` +
            `<a href="${esc(safeHref(block.href))}" style="display:inline-block;padding:11px 20px;font-size:13.5px;font-weight:bold;color:#ffffff;text-decoration:none">${esc(block.text)}</a></td></tr></table>` +
            (block.note ? `<p style="margin:0 0 18px;font-size:11px;line-height:15px;color:${MUTED};word-break:break-all">${esc(block.note)}</p>` : ""),
        ),
      );
    else if (block.type === "closing") out.push(row(`<p style="margin:6px 0 20px;font-size:14px;line-height:21px;color:${INK}">${esc(block.words || "Atenciosamente,")}${block.sender ? `<br><b>${esc(block.sender)}</b>` : ""}</p>`));
    else out.push(`<tr><td bgcolor="${SOFT}" style="background:${SOFT};border-top:1px solid ${LINE};padding:12px ${PAD}px;border-radius:0 0 14px 14px;font-size:11px;line-height:16px;color:${MUTED}">${rich(block.text)}</td></tr>`);
  }
  const card = REPORT_WIDTH + PAD * 2;
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eef2f6" style="background:#eef2f6;font-family:${FONT}"><tr><td align="center" style="padding:20px 10px">` +
    `<table role="presentation" width="${card}" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="width:${card}px;max-width:100%;background:#ffffff;border:1px solid #d5dde6;border-radius:14px;font-family:${FONT};text-align:left">` +
    out.join("") +
    `</table></td></tr></table>`
  );
}
