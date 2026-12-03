const vscode = require("vscode");

function check(value, message) {
    if (!value) throw new Error(message);
}

async function waitFor(predicate, message) {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(message);
}

exports.run = async function () {
    const lines = [
        "%mem=1GB", "#p HF/def2SVP ! 😀", " opt=(TS,Cal)", "", "# title", "", "0 1", "H 0 0 0",
        "", "--Link1--", "# HF/6-31G(d)//B3LYP/def2SVP ! 😄", "# UnknownRouteToken", "", "geometry",
    ];
    const doc = await vscode.workspace.openTextDocument({ language: "gjf", content: lines.join("\r\n") });
    const editor = await vscode.window.showTextDocument(doc);
    const ext = vscode.extensions.getExtension("mizu-bai.gaussian-input-file");
    await ext.activate();

    async function completions(line, column) {
        const result = await vscode.commands.executeCommand("vscode.executeCompletionItemProvider",
            doc.uri, new vscode.Position(line, column));
        return (result?.items ?? []).filter(item => item.detail?.startsWith("Gaussian "));
    }
    const opts = await completions(2, lines[2].indexOf("Cal") + 2);
    const calcfc = opts.find(item => item.label === "calcfc");
    check(calcfc && calcfc.detail === "Gaussian option", "Missing CalcFC option on a route continuation");
    const replace = calcfc.range.replacing ?? calcfc.range;
    check(doc.getText(replace) === "Cal", "Completing inside a word should replace the suffix too");
    const bases = await completions(1, lines[1].indexOf("def2") + 4);
    check(bases.some(item => item.label === "def2svp") && bases.every(item => item.detail === "Gaussian basis"),
        "Expected only basis candidates after HF/");
    const secondBasis = await completions(10, lines[10].indexOf("def2") + 4);
    check(secondBasis.some(item => item.label === "def2svp"), "Missing basis in the second model chemistry");
    const empty = await completions(2, lines[2].indexOf("(") + 1);
    check(empty.some(item => item.label === "calcfc") && !empty.some(item => item.label === "1electronintegrals"),
        "Empty Opt list must use the optimization option state");
    const keywords = await completions(1, lines[1].indexOf("HF"));
    check(keywords.some(item => item.label === "opt"), "Missing route keywords");
    for (const [line, col] of [[0, 2], [1, lines[1].length], [4, 3], [7, 1]]) {
        check(!(await completions(line, col)).length, "Unexpected completion at " + line + "," + col);
    }

    const warnings = () => vscode.languages.getDiagnostics(doc.uri).filter(d => d.source === "BaneLib GJF");
    await waitFor(() => warnings().some(d => d.code === "GJF-W005" &&
        d.range.start.line === 11 && doc.getText(d.range) === "UnknownRouteToken"),
        "Expected a correctly located warning in the second Link1 job after non-BMP text");
    check(await editor.edit(edit => edit.replace(doc.lineAt(11).range, " freq")), "Edit failed");
    await waitFor(() => warnings().every(d => d.range.start.line < 10), "A stale diagnostic remained in the fixed job");
};
