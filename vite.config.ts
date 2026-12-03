import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import {fileURLToPath} from "node:url";
// React, Radix e ícones mudam pouco: ficam num arquivo próprio, que o navegador reaproveita entre versões do portal.
const VENDOR=/[\\/]node_modules[\\/](?:react|react-dom|scheduler|@radix-ui[\\/][^\\/]+|radix-ui|sonner|lucide-react|clsx|tailwind-merge|class-variance-authority|@floating-ui[\\/][^\\/]+)[\\/]/;
export default defineConfig({plugins:[react()],resolve:{alias:{"@":fileURLToPath(new URL(".",import.meta.url))}},cacheDir:".vite-cache",build:{outDir:"dist",emptyOutDir:true,rolldownOptions:{output:{codeSplitting:{groups:[{name:"vendor",test:VENDOR}]}}}}});
