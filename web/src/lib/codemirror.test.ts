import { EditorState } from "@codemirror/state";
import { expect, test } from "vite-plus/test";
import { indentUnitOf, lineSeparatorOf } from "./codemirror";
import { decodeText } from "./api";

/** What a save would send for a file that was opened and not changed. */
const roundTrip = (text: string) =>
    EditorState.create({ doc: text, extensions: EditorState.lineSeparator.of(lineSeparatorOf(text)) }).sliceDoc();

test.each([
    ["LF", "a\nb\n"],
    ["CRLF", "a\r\nb\r\n"],
    ["mixed", "a\r\nb\nc\r\n"],
    ["lone CR", "a\rb\nc"],
    ["no final newline", "a\r\nb"],
    ["empty", ""],
])("opening and saving keeps the bytes: %s", (_, text) => {
    expect(roundTrip(text)).toBe(text);
});

test("a new line in a CRLF file ends in CRLF", () => {
    const state = EditorState.create({ doc: "a\r\nb", extensions: EditorState.lineSeparator.of("\r\n") });
    const next = state.update({ changes: { from: state.doc.length, insert: state.toText("\r\nc") } }).state;
    expect(next.sliceDoc()).toBe("a\r\nb\r\nc");
});

test("indent unit follows the file", () => {
    expect(indentUnitOf("func a() {\n\treturn\n}")).toBe("\t");
    expect(indentUnitOf("a:\n  b:\n    c: 1")).toBe("  ");
    expect(indentUnitOf("/**\n * doc\n */\nx = {\n    y: 1,\n}")).toBe("    ");
    expect(indentUnitOf("flat")).toBe("    ");
});

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

test("decoding keeps a byte order mark, so saving writes it back", () => {
    const { text, lossy } = decodeText(bytes(0xef, 0xbb, 0xbf, 0x61));
    expect([...new TextEncoder().encode(text)]).toEqual([0xef, 0xbb, 0xbf, 0x61]);
    expect(lossy).toBeUndefined();
});

test("bytes that are not UTF-8 are marked as lossy", () => {
    expect(decodeText(bytes(0x63, 0x61, 0x66, 0xe9)).lossy).toBe(true);
});
