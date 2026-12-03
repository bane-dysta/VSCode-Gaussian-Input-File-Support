const path = require("node:path");
const fs = require("node:fs");
const esbuild = require("esbuild");

// Bundle the Emscripten loader with the extension for VS Code's web worker host.
async function build() {
    if (!process.argv[2]) throw new Error("Pass the directory containing banelib-gjf.mjs and banelib-gjf.wasm");
    const bin = path.resolve(process.argv[2]);
    const dist = path.resolve(__dirname, "../dist");
    await esbuild.build({
        entryPoints: [path.resolve(__dirname, "../src/extension.js")],
        outfile: path.join(dist, "extension.js"),
        bundle: true,
        platform: "browser",
        format: "cjs",
        target: "es2020",
        external: ["vscode"],
        alias: { "banelib-gjf": path.join(bin, "banelib-gjf.mjs") },
        // The extension always supplies wasmBinary from its own URI.
        define: { "import.meta.url": '""' },
    });
    fs.copyFileSync(path.join(bin, "banelib-gjf.wasm"), path.join(dist, "banelib-gjf.wasm"));
}

build().catch(error => { console.error(error); process.exitCode = 1; });
