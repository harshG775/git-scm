// CodeMirror setup shared by the file editor and the diff view. Both are lazy-loaded, so nothing
// here may be imported by code that runs before a file is opened.
import { HighlightStyle, LanguageDescription, syntaxHighlighting } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { Annotation, EditorState, type Extension } from "@codemirror/state";
import { EditorView, highlightSpecialChars, lineNumbers } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { useEffect, useState } from "react";

// Colors are the app's CSS variables, so both themes work without reconfiguring open editors.
const tint = (color: string, percent: number) => `color-mix(in oklab, var(${color}) ${percent}%, transparent)`;

const theme = EditorView.theme({
    "&": { height: "100%", color: "var(--foreground)", backgroundColor: "var(--background)", fontSize: "12px" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "20px" },
    ".cm-content": { caretColor: "var(--foreground)" },
    ".cm-gutters": { backgroundColor: "var(--background)", color: "var(--muted-foreground)", border: "none" },
    ".cm-activeLine": { backgroundColor: tint("--muted-foreground", 8) },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--foreground)" },
    "&.cm-focused .cm-matchingBracket": { backgroundColor: tint("--primary", 25) },
    // search panel
    ".cm-panels": { backgroundColor: "var(--card)", color: "var(--card-foreground)" },
    ".cm-panels-top": { borderBottom: "1px solid var(--border)" },
    ".cm-textfield": {
        backgroundColor: "var(--background)",
        border: "1px solid var(--input)",
        borderRadius: "6px",
        minHeight: "32px",
        fontSize: "13px",
    },
    ".cm-button": {
        backgroundImage: "none",
        backgroundColor: "var(--muted)",
        border: "1px solid var(--border)",
        borderRadius: "6px",
        minHeight: "32px",
        fontSize: "12px",
    },
    ".cm-panel.cm-search": { paddingRight: "40px" }, // room for the close button on narrow screens
    ".cm-panel.cm-search [name=close]": { fontSize: "20px", padding: "4px 10px", color: "var(--foreground)" },
    ".cm-searchMatch": { backgroundColor: tint("--warning", 30) },
    ".cm-searchMatch-selected": { backgroundColor: tint("--primary", 40) },
    // diff view: side "a" is the old text, side "b" the new one (and the only side in the unified view)
    "&.cm-merge-a .cm-changedLine, .cm-deletedChunk": { backgroundColor: tint("--destructive", 12) },
    "&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine": { backgroundColor: tint("--success", 12) },
    "&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText": { background: tint("--destructive", 28) },
    "&.cm-merge-b .cm-changedText": { background: tint("--success", 28) },
    "&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter": { background: "var(--destructive)" },
    "&.cm-merge-b .cm-changedLineGutter": { background: "var(--success)" },
    ".cm-collapsedLines": {
        color: "var(--muted-foreground)",
        background: "var(--muted)",
        padding: "8px 10px",
    },
    // the default marker is missing from many fonts
    ".cm-collapsedLines::before, .cm-collapsedLines::after": { content: '"⋯"' },
});

const highlight = HighlightStyle.define([
    { tag: [t.keyword, t.operatorKeyword, t.modifier], color: "var(--primary)" },
    { tag: [t.string, t.special(t.string), t.regexp, t.inserted], color: "var(--success)" },
    { tag: [t.number, t.bool, t.null, t.atom, t.typeName, t.className, t.namespace], color: "var(--warning)" },
    {
        tag: [t.function(t.variableName), t.function(t.propertyName), t.propertyName, t.attributeName, t.labelName],
        color: "var(--info)",
    },
    { tag: [t.tagName, t.deleted, t.invalid], color: "var(--destructive)" },
    { tag: [t.comment, t.meta], color: "var(--muted-foreground)", fontStyle: "italic" },
    { tag: [t.heading, t.strong], fontWeight: "bold" },
    { tag: t.emphasis, fontStyle: "italic" },
    { tag: t.link, textDecoration: "underline" },
]);

/** Marks a document change that came from disk, not from the user, so it is not treated as an edit. */
export const fromDisk = Annotation.define<boolean>();

export const baseExtensions: Extension = [
    lineNumbers(),
    highlightSpecialChars(),
    syntaxHighlighting(highlight),
    EditorState.tabSize.of(4),
    theme,
];

/**
 * The separator that makes `text` survive a round trip through the editor unchanged. CodeMirror
 * would otherwise split on any line break and join with "\n", rewriting every line of a CRLF file
 * on save. A file that mixes both is split on "\n" only, which leaves each "\r" where it was.
 */
export function lineSeparatorOf(text: string): "\n" | "\r\n" {
    return text.includes("\r\n") && !/(^|[^\r])\n/.test(text) ? "\r\n" : "\n";
}

/** What Tab should insert: tabs if the file indents with them, else its smallest space indent. */
export function indentUnitOf(text: string): string {
    if (/^\t/m.test(text)) return "\t";
    let width = Infinity;
    for (const [, spaces] of text.matchAll(/^( {2,8})(?=[^\s*])/gm)) width = Math.min(width, spaces.length);
    return " ".repeat(width === Infinity ? 4 : width);
}

/** Replaces only the part of the document that differs, so the cursor and scroll position stay put. */
export function replaceDoc(view: EditorView, text: string) {
    const next = view.state.toText(text);
    const a = view.state.doc.toString();
    const b = next.toString();
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let end = 0;
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    view.dispatch({
        changes: { from: start, to: a.length - end, insert: next.slice(start, b.length - end) },
        annotations: fromDisk.of(true),
    });
}

/**
 * Syntax support for a file name, loaded on demand (each language is its own chunk). `null` while
 * loading; an empty extension for unknown file types, or if the chunk cannot be loaded.
 */
export function useLanguage(path: string): Extension | null {
    const [loaded, setLoaded] = useState<{ path: string; extension: Extension } | null>(null);
    useEffect(() => {
        let cancelled = false;
        const name = path.slice(path.lastIndexOf("/") + 1);
        const language = LanguageDescription.matchFilename(languages, name);
        void Promise.resolve(language?.load())
            .catch(() => undefined)
            .then((support) => {
                if (!cancelled) setLoaded({ path, extension: support ?? [] });
            });
        return () => {
            cancelled = true;
        };
    }, [path]);
    return loaded?.path === path ? loaded.extension : null;
}
