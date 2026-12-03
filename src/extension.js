import createGjf from "banelib-gjf";
import * as vscode from "vscode";

// Collect just the first route of each Link1 job. A title may itself start with '#'.
function collectJobs(doc) {
    const jobs = [];
    let first = -1, last = -1;
    for (let line = 0; line < doc.lineCount; ++line) {
        const text = doc.lineAt(line).text;
        if (/^\s*--link1--\s*$/i.test(text)) {
            finish(line - 1);
            first = last = -1;
        } else if (first < 0 && /^\s*#/.test(text)) {
            first = line;
        } else if (first >= 0 && last < 0 && !text.trim()) {
            last = line - 1;
        }
    }
    finish(doc.lineCount - 1);
    return jobs;

    function finish(end) {
        if (first < 0) return;
        const route = new vscode.Range(new vscode.Position(first, 0), doc.lineAt(last < 0 ? end : last).range.end);
        jobs.push({ route, end });
    }
}

export async function activate(context) {
    const uri = vscode.Uri.joinPath(context.extensionUri, "dist", "banelib-gjf.wasm");
    const wasm = await createGjf({ wasmBinary: await vscode.workspace.fs.readFile(uri), locateFile: () => uri.toString() });
    const cache = new WeakMap();
    function jobs(doc) {
        const previous = cache.get(doc);
        if (previous && previous.version === doc.version) return previous.jobs;
        const result = collectJobs(doc);
        cache.set(doc, { version: doc.version, jobs: result });
        return result;
    }

    function blocksAt(doc, position) {
        const job = jobs(doc).find(j => j.route.start.line <= position.line && position.line <= j.end);
        if (!job || job.route.end.line === job.end) return [];
        if (!job.blocks) {
            const base = doc.offsetAt(job.route.start);
            const first = job.route.end.line + 1;
            const tail = new vscode.Range(new vscode.Position(first, 0), doc.lineAt(job.end).range.end);
            job.blocks = wasm.locateExtraInputs(doc.getText(job.route), doc.getText(tail)).map(block => ({
                label: block.label,
                expected: block.expected,
                range: new vscode.Range(new vscode.Position(first + block.firstLine, 0),
                    doc.lineAt(first + block.lastLine).range.end),
                owners: block.owners.map(({ start, end }) =>
                    new vscode.Range(doc.positionAt(base + start), doc.positionAt(base + end))),
            }));
        }
        return job.blocks;
    }
    function ownerAt(block, position) {
        return block.owners.find(range => range.contains(position) && position.isBefore(range.end));
    }
    const hover = vscode.languages.registerHoverProvider("gjf", {
        provideHover(doc, position) {
            const blocks = blocksAt(doc, position);
            const block = blocks.find(b => b.range.contains(position));
            if (block) {
                const owners = block.owners.map(range => doc.getText(range)).join(", ");
                const message = block.expected
                    ? "Expected input: " + block.label + (owners ? "\nRoute: " + owners : "")
                    : "Extra input beyond the sections expected for this job.";
                return new vscode.Hover(new vscode.MarkdownString().appendText(message), block.range);
            }
            const targets = blocks.filter(b => ownerAt(b, position));
            if (targets.length) {
                const message = targets.map(b => b.label + " (line " + (b.range.start.line + 1) + ")").join("\n");
                return new vscode.Hover(new vscode.MarkdownString().appendText(message), ownerAt(targets[0], position));
            }
        },
    });
    const definitions = vscode.languages.registerDefinitionProvider("gjf", {
        provideDefinition(doc, position) {
            const blocks = blocksAt(doc, position);
            const block = blocks.find(b => b.range.contains(position));
            const targets = block ? block.owners : blocks.filter(b => ownerAt(b, position)).map(b => b.range);
            return targets.map(range => new vscode.Location(doc.uri, range));
        },
    });
    const kinds = {
        keyword: vscode.CompletionItemKind.Keyword,
        option: vscode.CompletionItemKind.EnumMember,
        basis: vscode.CompletionItemKind.Constant,
        method: vscode.CompletionItemKind.Function,
    };
    const completions = vscode.languages.registerCompletionItemProvider("gjf", {
        provideCompletionItems(doc, position) {
            const range = jobs(doc).find(job => job.route.contains(position))?.route;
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
        for (const { route: range } of jobs(doc)) {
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
    context.subscriptions.push(completions, hover, definitions, diagnostics,
        vscode.workspace.onDidOpenTextDocument(schedule),
        vscode.workspace.onDidChangeTextDocument(event => schedule(event.document)),
        vscode.workspace.onDidCloseTextDocument(doc => {
            cancel(doc);
            diagnostics.delete(doc.uri);
        }),
        { dispose() { for (const doc of timers.keys()) cancel(doc); } });
    for (const doc of vscode.workspace.textDocuments) schedule(doc);
}
