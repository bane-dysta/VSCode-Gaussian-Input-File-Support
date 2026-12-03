import createGjf from "banelib-gjf";
import * as vscode from "vscode";

// Collect just the first route of each Link1 job. A title may itself start with '#'.
function routeRanges(doc) {
    const ranges = [];
    let first = -1;
    let waiting = true;
    for (let line = 0; line < doc.lineCount; ++line) {
        const text = doc.lineAt(line).text;
        const link = /^\s*--link1--\s*$/i.test(text);
        if (first >= 0 && (link || !text.trim())) {
            ranges.push(new vscode.Range(new vscode.Position(first, 0), doc.lineAt(line - 1).range.end));
            first = -1;
        }
        if (link) waiting = true;
        else if (waiting && /^\s*#/.test(text)) {
            first = line;
            waiting = false;
        }
    }
    if (first >= 0) ranges.push(new vscode.Range(new vscode.Position(first, 0), doc.lineAt(doc.lineCount - 1).range.end));
    return ranges;
}

export async function activate(context) {
    const uri = vscode.Uri.joinPath(context.extensionUri, "dist", "banelib-gjf.wasm");
    const wasm = await createGjf({ wasmBinary: await vscode.workspace.fs.readFile(uri), locateFile: () => uri.toString() });
    const cache = new WeakMap();
    function routes(doc) {
        const previous = cache.get(doc);
        if (previous && previous.version === doc.version) return previous.ranges;
        const ranges = routeRanges(doc);
        cache.set(doc, { version: doc.version, ranges });
        return ranges;
    }

    const kinds = {
        keyword: vscode.CompletionItemKind.Keyword,
        option: vscode.CompletionItemKind.EnumMember,
        basis: vscode.CompletionItemKind.Constant,
        method: vscode.CompletionItemKind.Function,
    };
    const completions = vscode.languages.registerCompletionItemProvider("gjf", {
        provideCompletionItems(doc, position) {
            const range = routes(doc).find(section => section.contains(position));
            if (!range) return;
            const before = doc.getText(new vscode.Range(range.start, position));
            const { prefixLength, items } = wasm.completeRoute(before);
            const suffix = doc.lineAt(position.line).text.slice(position.character).match(/^[\w+*-]*/)[0];
            const replacement = new vscode.Range(position.translate(0, -prefixLength), position.translate(0, suffix.length));
            const prefix = before.slice(before.length - prefixLength);
            return new vscode.CompletionList(items.map(({ label, kind }) => {
                const item = new vscode.CompletionItem(label, kinds[kind]);
                item.detail = "Gaussian " + kind;
                item.range = replacement;
                if (!label.toLowerCase().startsWith(prefix.toLowerCase())) item.filterText = prefix + " " + label;
                return item;
            }), true);
        },
    }, "#", "/", "(", "=", ",", ":");

    const diagnostics = vscode.languages.createDiagnosticCollection("gjf");
    const timers = new Map();
    function update(doc) {
        const messages = [];
        for (const range of routes(doc)) {
            const base = doc.offsetAt(range.start);
            for (const warning of wasm.diagnoseRoute(doc.getText(range))) {
                const location = new vscode.Range(doc.positionAt(base + warning.start), doc.positionAt(base + warning.end));
                const diagnostic = new vscode.Diagnostic(location, warning.message, vscode.DiagnosticSeverity.Warning);
                diagnostic.source = "BaneLib GJF";
                diagnostic.code = warning.code;
                messages.push(diagnostic);
            }
        }
        diagnostics.set(doc.uri, messages);
    }
    function cancel(doc) {
        clearTimeout(timers.get(doc));
        timers.delete(doc);
    }
    function schedule(doc) {
        if (doc.languageId !== "gjf") return;
        cancel(doc);
        timers.set(doc, setTimeout(() => {
            timers.delete(doc);
            if (!doc.isClosed && doc.languageId === "gjf") update(doc);
        }, 200));
    }
    context.subscriptions.push(completions, diagnostics,
        vscode.workspace.onDidOpenTextDocument(schedule),
        vscode.workspace.onDidChangeTextDocument(event => schedule(event.document)),
        vscode.workspace.onDidCloseTextDocument(doc => {
            cancel(doc);
            diagnostics.delete(doc.uri);
        }),
        { dispose() { for (const doc of timers.keys()) cancel(doc); } });
    for (const doc of vscode.workspace.textDocuments) schedule(doc);
}
