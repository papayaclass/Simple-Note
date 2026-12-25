import { Plugin, PluginKey } from 'prosemirror-state';
import { createBlockNoteExtension } from '@blocknote/core';
import { restoreTildes } from './literalTilde';

const KEY = new PluginKey('simple-note-paste-link');

const HTTP_RE = /^https?:\/\//i;

function safeDecode(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/**
 * Turn pasted links into plain text, so a pasted URL shows up as the URL itself
 * instead of a clickable link.
 *
 * - A link whose visible text already is the address is simply unlinked.
 * - When the paste is *nothing but* links, a labelled link is written out too:
 *   the URL for web links, `[label](href)` for anything else (e.g. a Simple
 *   Base page link, whose `#/page/…` address means nothing without its name).
 * - Labelled links inside prose are kept, so copying an article doesn't lose
 *   the addresses behind its words.
 */
function linksToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const anchors = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'));
  if (anchors.length === 0) return html;

  const compact = (text: string | null): string => (text ?? '').replace(/\s+/g, '');
  const linksOnly = compact(doc.body.textContent) === compact(anchors.map((a) => a.textContent).join(''));

  for (const a of anchors) {
    // Images / embeds inside an anchor must survive.
    if (a.querySelector('img, picture, svg, video')) continue;
    // Read the raw attribute so the address is shown exactly as it was copied.
    const href = a.getAttribute('href')!.trim();
    const label = (a.textContent ?? '').trim();
    if (!href || !label) continue;

    const bare = (url: string): string => safeDecode(url).replace(/^(https?:\/\/|mailto:|tel:)/i, '').replace(/\/$/, '');
    if (bare(label) === bare(href)) a.replaceWith(label);
    else if (linksOnly) a.replaceWith(HTTP_RE.test(href) ? href : `[${label}](${href})`);
  }
  return doc.body.innerHTML;
}

export function createPasteLinkExtension() {
  return createBlockNoteExtension({
    key: 'simple-note-paste-link',
    plugins: [
      new Plugin({
        key: KEY,
        props: {
          transformPastedHTML(rawHtml: string) {
            const html = restoreTildes(rawHtml);
            // Copies from inside the editor carry ProseMirror's own slice
            // marker; those already say what the user wants them to say.
            if (html.includes('data-pm-slice')) return html;
            return linksToPlainText(html);
          },
        },
      }),
    ],
  });
}
