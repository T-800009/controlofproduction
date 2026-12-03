/**
 * Tema claro / escuro. Cada pessoa escolhe no topo (sol / lua), como o PT/EN.
 * A escolha fica neste navegador (localStorage) e num cookie, para o servidor já
 * entregar a página no tema certo, sem piscar. Quem nunca escolheu segue o tema
 * do sistema (Windows/celular) e acompanha se ele mudar.
 */
import { useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

export type Theme = "light" | "dark";
const STORAGE_KEY = "wbyd:theme";
const COOKIE = "wbyd_theme";
const META_COLORS: Record<Theme, string> = { light: "#ffffff", dark: "#141922" };

function savedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  try {
    const match = document.cookie.match(/(?:^|;\s*)wbyd_theme=(light|dark)(?:;|$)/);
    if (match) return match[1] as Theme;
  } catch {}
  return null;
}
function systemTheme(): Theme {
  try {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

let theme: Theme = typeof window === "undefined" ? "light" : savedTheme() || systemTheme();
const listeners = new Set<() => void>();

function apply(next: Theme) {
  const root = document.documentElement;
  root.dataset.theme = next;
  root.style.colorScheme = next;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", META_COLORS[next]);
}
function persist(next: Theme) {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {}
  try {
    document.cookie = `${COOKIE}=${next}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
  } catch {}
}

/** Troca o tema e lembra a escolha neste navegador. */
export function setTheme(next: Theme) {
  theme = next;
  persist(next);
  apply(next);
  listeners.forEach((listener) => listener());
}
export const getTheme = () => theme;

/** Chamado antes de desenhar o portal: aplica o tema e passa a acompanhar o sistema. */
export function startTheme() {
  if (typeof window === "undefined") return;
  apply(theme);
  // Só depois do primeiro desenho: a troca de tema anima, o carregamento não.
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add("theme-ready")));
  try {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (savedTheme()) return;
      theme = systemTheme();
      apply(theme);
      listeners.forEach((listener) => listener());
    });
  } catch {}
}

export function useTheme() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getTheme,
    () => "light" as Theme,
  );
}

export function ThemeToggle() {
  const current = useTheme();
  return (
    <div className="theme-toggle" role="group" aria-label="Tema">
      <button type="button" aria-pressed={current === "light"} title="Tema claro" aria-label="Tema claro" onClick={() => setTheme("light")}>
        <Sun aria-hidden="true" />
      </button>
      <button type="button" aria-pressed={current === "dark"} title="Tema escuro" aria-label="Tema escuro" onClick={() => setTheme("dark")}>
        <Moon aria-hidden="true" />
      </button>
    </div>
  );
}
