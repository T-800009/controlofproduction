// Dicionário PT → EN da tela inteira (carregado só quando alguém escolhe EN).
import type { Dictionary } from "../i18n.ts";
import * as portal from "./en-portal.ts";
import * as consumo from "./en-consumo.ts";
import * as ana from "./en-ana.ts";
import * as projetos from "./en-projetos.ts";
import * as scrap from "./en-scrap.ts";
import * as dossie from "./en-dossie.ts";
import * as lib from "./en-lib.ts";
import * as worker from "./en-worker.ts";
import * as auditoria from "./en-auditoria.ts";

const parts = [portal, consumo, ana, projetos, scrap, dossie, lib, worker, auditoria];
export const EN: Dictionary = {
  text: Object.assign({}, ...parts.map((part) => part.text)),
  templates: Object.assign({}, ...parts.map((part) => part.templates)),
};
