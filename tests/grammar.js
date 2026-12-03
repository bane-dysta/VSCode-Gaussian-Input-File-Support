const assert = require("assert").strict;
const fs = require("fs");
const path = require("path");
const tm = require("vscode-textmate");
const onig = require("vscode-oniguruma");
const { contributes } = require("../package.json");

async function main() {
    const bytes = fs.readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm"));
    await onig.loadWASM(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const registry = new tm.Registry({
        onigLib: Promise.resolve(onig),
        loadGrammar: async scope => {
            const entry = contributes.grammars.find(item => item.scopeName === scope);
            return entry ? require(path.resolve(__dirname, "..", entry.path)) : null;
        },
    });
    const grammar = await registry.loadGrammar("source.gjf");
    let state = tm.INITIAL;
    function check(line, expected = {}) {
        const { tokens, ruleStack } = grammar.tokenizeLine(line, state);
        state = ruleStack;
        for (const [word, scope] of Object.entries(expected)) {
            assert(tokens.some(t => line.slice(t.startIndex, t.endIndex) === word &&
                t.scopes[t.scopes.length - 1] === scope), JSON.stringify({ line, word, scope, tokens }));
        }
    }
    check('%oldchk="my!file.chk"', { oldchk: "keyword.control.gjf", "my!file.chk": "string.quoted.double.gjf" });
    check("#p UCCSD(T)/6-311++G(2d,d,p) fre", {
        "UCCSD(T)": "support.function.method.gjf", "6-311++G(2d,d,p)": "support.function.basis.gjf",
        fre: "keyword.control.gjf",
    });
    check(" Opt=(TS,CalcFC) Geom=AllCheck ! note", {
        Opt: "keyword.control.gjf", CalcFC: "variable.language.gjf",
        AllCheck: "variable.language.gjf", "! note": "comment.line.gjf",
    });
    check("");
    check("C Opt HF", { "C Opt HF": "source.gjf" });
    check("");
    check("0 1", { "0": "constant.numeric.gjf", "1": "constant.numeric.gjf" });
    check(" Cl(Fragment=1) -1 2.3D-04 .5", { Cl: "constant.language.gjf", "2.3D-04": "constant.numeric.gjf" });
    check(" Og 0 0 0", { Og: "constant.language.gjf" });
    check("");
    check("C H 0", { C: "constant.language.gjf", H: "constant.language.gjf" });
    check("--Link1--", { "--Link1--": "keyword.control.gjf" });
    check("# hf aug-cc-pVTZ", { hf: "support.function.method.gjf", "aug-cc-pVTZ": "support.function.basis.gjf" });
    check(" MP2/6-31G(d)//HF/STO-3G", { HF: "support.function.method.gjf", "STO-3G": "support.function.basis.gjf" });
    check(" opt=(TS");
    check("");
    check("A new title", { "A new title": "source.gjf" });
    console.log("GJF grammar passed");
}

main().catch(error => { console.error(error); process.exitCode = 1; });
