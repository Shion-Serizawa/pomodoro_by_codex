import { bundle } from "https://deno.land/x/emit@0.40.0/mod.ts";

const input = new URL("../static/app.ts", import.meta.url);
const output = new URL("../static/app.js", import.meta.url);

const result = await bundle(input, { compilerOptions: { target: "ES2022" } });
await Deno.writeTextFile(output, result.code);
console.log("Bundled static/app.ts -> static/app.js");
