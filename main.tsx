import React from "react";
import {createRoot} from "react-dom/client";
import Portal from "./app/portal";
import ErrorBoundary from "./app/error-boundary";
import {startTheme} from "./app/theme";

// Página aberta bem na hora de uma publicação: o HTML é de uma versão e o CSS
// da outra não existe mais. Sem estilo carregado, recarrega uma vez sozinho.
window.addEventListener("load", () => {
  try {
    const sheets = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href*="/assets/"]'));
    const broken = sheets.some((link) => !link.sheet);
    const key = "wbyd:css-reload";
    if (broken && sessionStorage.getItem(key) !== location.href) { sessionStorage.setItem(key, location.href); location.reload(); }
    else if (!broken) sessionStorage.removeItem(key);
  } catch { /* sem sessionStorage: segue sem recarregar */ }
});
import "./app/scrap-conclude";
import "./app/pdf-recovery-assistant";
import "./app/globals.css";
import "./app/layout.css";
import "./app/dossie.css";
import "./app/polish.css";
import "./app/bom-vin.css";
import "./app/theme.css";
import "./app/op-items.css";
import "./app/bom-quantity.css";
import "./app/materials-mb51.css";
import "./app/ana-email.css";
import "./app/production-ui.css";
import "./app/visual.css";
import "./app/ficha.css";
startTheme();
createRoot(document.getElementById("root")!).render(<ErrorBoundary><Portal/></ErrorBoundary>);

