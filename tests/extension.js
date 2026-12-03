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
    const ext = vscode.extensions.getExtension("bane-dysta.banelib-gjf");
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

    const jobs = ["#p SCRF=Read ! 😀", " HF/GenECP Opt=ModR", "", "title", "", "0 1", "H 0 0 0", "",
        "B 1 2 F", "", "eps=78.4", "", "ecp block", "", "--Link1--", "# geom=allcheck SCRF=Read",
        "", "eps=4"];
    const input = await vscode.workspace.openTextDocument({ language: "gjf", content: jobs.join("\r\n") });
    const extraEditor = await vscode.window.showTextDocument(input);
    async function destinations(line, column = 1) {
        const found = await vscode.commands.executeCommand("vscode.executeDefinitionProvider", input.uri,
            new vscode.Position(line, column));
        return (found ?? []).map(location => location.targetRange ?? location.range);
    }
    const basis = await destinations(1, 5);
    check(basis.length === 2 && basis[0].start.line === 10 && basis[1].start.line === 12,
        "GenECP must locate both expected blocks in this job");
    const back = await destinations(10);
    check(back.length === 1 && input.getText(back[0]) === "HF/GenECP",
        "The misplaced solvent text still occupies the basis slot");
    const hover = await vscode.commands.executeCommand("vscode.executeHoverProvider", input.uri, new vscode.Position(10, 1));
    const hoverText = hover.flatMap(h => h.contents.map(c => c.value ?? c)).join("\n").replace(/&nbsp;/g, " ");
    check(hoverText.includes("Basis set specification") && hoverText.includes("GenECP"),
        "Missing expected basis or route owner in hover: " + hoverText);
    const second = await destinations(17);
    check(second.length === 1 && second[0].start.line === 15 && input.getText(second[0]) === "SCRF=Read",
        "AllCheck section owner must be in the second Link1 route");
    check((await destinations(9, 0)).length === 0, "Blank separator has no owner");
    check(await extraEditor.edit(edit => edit.replace(input.lineAt(1).range, " HF/STO-3G Opt=ModR")), "Route edit failed");
    const after = await destinations(10);
    check(after.length === 1 && after[0].start.line === 0 && input.getText(after[0]) === "SCRF=Read",
        "Changed route must invalidate the expected slots immediately");
};
