/**
 * Keep tildes inside paths and identifiers as plain characters.
 *
 * iCloud folder names such as `com~~apple~~CloudDocs` and `iCloud~md~obsidian`
 * look like GFM strikethrough to the Markdown parser, which drops the tildes.
 * A `~` or `~~` with an ASCII letter / digit on both sides is therefore swapped
 * for a private-use character before parsing and put back afterwards (a
 * backslash escape would show up literally inside inline code). Deliberate
 * strikethrough (`~~文字~~`, `a ~~b~~ c`) never has that shape at its opening
 * marker, so it still works.
 */
const PLACEHOLDER = '\uE07E';
const TILDE_RE = /(?<=[A-Za-z0-9])~{1,2}(?=[A-Za-z0-9])/g;
// The parser percent-encodes the placeholder when it ends up in a link's href.
const PLACEHOLDER_RE = /\uE07E|%EE%81%BE/gi;
const ESCAPED_TILDE_RE = /(?<=[A-Za-z0-9])(?:\\~){1,2}(?=[A-Za-z0-9])/g;

export function protectTildes(markdown: string): string {
  return markdown.replace(TILDE_RE, (run) => PLACEHOLDER.repeat(run.length));
}

export function restoreTildes(text: string): string {
  return text.replace(PLACEHOLDER_RE, '~');
}

/** Undo the serializer's `\~` in copied plain text, so a path pastes as is. */
export function unescapeTildes(markdown: string): string {
  return markdown.replace(ESCAPED_TILDE_RE, (run) => run.replace(/\\/g, ''));
}
