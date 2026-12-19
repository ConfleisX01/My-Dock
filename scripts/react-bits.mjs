// Añade componentes de React Bits (https://reactbits.dev) con la CLI de shadcn, en su variante
// TypeScript + Tailwind. Se copian como código propio en src/components/react-bits/ (ver
// components.json) y se instalan las dependencias que pida cada uno (gsap, three...).
//
//   npm run bits -- SplitText                 # src/components/react-bits/SplitText.tsx
//   npm run bits -- SplitText Aurora          # varios a la vez
//   npm run bits -- Aurora --dry-run          # solo enseña qué haría
//   npm run bits -- Aurora -o                 # sobrescribe si ya estaba
//   npm run bits -- Aurora-JS-CSS             # otra variante, tal cual
//
// El nombre es el de la página del componente en reactbits.dev (p. ej. "Split Text" → SplitText).
import { spawnSync } from "node:child_process";

// Versión fija de la CLI: el mismo resultado hoy que dentro de unos meses
const SHADCN = "shadcn@4.24.1";
const VARIANT = "TS-TW";

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("-"));
const names = args.filter((a) => !a.startsWith("-"));

if (names.length === 0) {
    console.log("Uso: npm run bits -- <Componente> [<Componente>...] [--dry-run] [-o]");
    console.log("Ejemplo: npm run bits -- SplitText Aurora");
    process.exit(1);
}

// "SplitText" → "@react-bits/SplitText-TS-TW"; con variante o dirección completa, tal cual
const address = (name) => {
    if (name.startsWith("@") || name.includes("/")) return name;
    return /-(JS|TS)-(CSS|TW)$/.test(name) ? `@react-bits/${name}` : `@react-bits/${name}-${VARIANT}`;
};

const result = spawnSync("npx", ["-y", SHADCN, "add", ...names.map(address), ...flags], {
    stdio: "inherit",
    shell: process.platform === "win32", // npx es npx.cmd en Windows
});
process.exit(result.status ?? 1);
