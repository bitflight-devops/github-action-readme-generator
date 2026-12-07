import GithubSlugger from 'github-slugger';
import { marked, type Token, type Tokens } from 'marked';
import { describe, expect, it, vi } from 'vite-plus/test';

import type Inputs from '../src/inputs.js';
import updateContents from '../src/sections/update-contents.js';

vi.mock('../src/logtask/index.js');

/**
 * Differential check against an independent implementation: marked parses the
 * README, github-slugger slugs the rendered heading text. Every heading the TOC
 * lists must resolve to the anchor that oracle assigns the same heading, in
 * document order, duplicates included. The oracle is a dev dependency only.
 */
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', copy: '©' };
const decode = (s: string): string =>
  s.replaceAll(/&(?:#(\d+)|#[xX]([\da-f]+)|(\w+));/gi, (m, d, h, n) => {
    if (d) return String.fromCodePoint(Number(d));
    if (h) return String.fromCodePoint(Number.parseInt(h, 16));
    return ENTITIES[n] ?? m;
  });
// Rendered from the document's own inline tokens, so reference links resolve
// against definitions elsewhere in the README, as they do on GitHub.
const renderedText = (tokens: Token[]): string => {
  let html = marked.Parser.parseInline(tokens);
  // Repeat until stable so removing one tag cannot assemble another.
  for (let prev = ''; prev !== html;) {
    prev = html;
    html = html.replaceAll(/<[^>]*>/g, '');
  }
  return decode(html);
};

const oracleHeadings = (
  md: string,
): { depth: number; text: string; slug: string; setext: boolean }[] => {
  const found: { depth: number; text: string; tokens: Token[]; setext: boolean }[] = [];
  const walk = (tokens: Token[]): void => {
    for (const t of tokens) {
      if (t.type === 'heading') {
        const h = t as Tokens.Heading;
        found.push({
          depth: h.depth,
          text: h.text,
          tokens: h.tokens,
          setext: !h.raw.trimStart().startsWith('#'),
        });
      } else if (t.type === 'list') for (const item of (t as Tokens.List).items) walk(item.tokens);
      else if ('tokens' in t && t.type !== 'paragraph') walk((t as { tokens: Token[] }).tokens);
    }
  };
  walk(marked.lexer(md));
  const slugger = new GithubSlugger();
  return found.map((h) => ({
    depth: h.depth,
    text: h.text,
    setext: h.setext,
    slug: slugger.slug(renderedText(h.tokens)),
  }));
};

const M = '<!-- start contents -->\n<!-- end contents -->\n';
const corpus: Record<string, string> = {
  duplicates: `# Title\n\n${M}\n## Foo\n### Foo\n#### Foo\n## Foo\n`,
  closingHashes: `# T\n${M}\n## Foo ##\n## Bar ###   \n## Baz #x\n## C# ##\n`,
  fences: `# T\n${M}\n## Real\n\`\`\`\n## in fence\n\`\`\`\n## After\n~~~\n## tilde\n~~~\n## After2\n`,
  inlineMarkup: `# T\n${M}\n## <b>Bold</b> text\n## _em_ word\n## [x][ref] y\n## a &amp; b\n## esc \\* \\_ \\# x\n## \`code\` here\n\n[ref]: http://x\n`,
  emoji: `# T\n${M}\n## 🚀 Launch\n## ⚠️ Warning\n## ❤️ Love\n## ™ Trademark\n## © Copy\n`,
  punctuation: `# T\n${M}\n## What's New?\n## a--b\n## - lead\n## trail -\n## C++ & C#\n## a.b.c\n## 100%\n## $5 deal\n`,
  unicode: `# T\n${M}\n## Ünï\n## İstanbul\n## ß straße\n## ½ half\n## ٣ arabic\n`,
  images: `# T\n${M}\n## ![img](x.png) lead\n## [![b](c.png)](http://l) badge\n## text ![x](y) tail\n`,
  links: `# T\n${M}\n## [Link](http://x.com/a_b_c) text\n## [a](u) and [b](v)\n## [x](u "title")\n`,
  emphasis: `# T\n${M}\n## snake_case and _em_\n## **bold** and __strong__\n## foo_bar_baz\n## ~~strike~~\n`,
  entities: `# T\n${M}\n## &lt;div&gt;\n## &#35; hash\n## AT&amp;T\n`,
  codeSpans: `# T\n${M}\n## \`a_b\` _c_\n## \`<b>\` tag\n## The \`__init__\` method\n## Using \`*args\` and \`**kwargs\`\n`,
  htmlComments: `# T\n${M}\n## A\n<!--\n## hidden\n-->\n## B\n`,
  setextNumbering: `# T\n${M}\nFoo\n---\n\n## Foo\n\n## Foo\n`,
  indentedCode: `# T\n${M}\n    ## code indented\n## ok\n`,
  inlineHtml: `# T\n${M}\n## <span class="x">a</span><br>b\n## <kbd>Ctrl</kbd>+<kbd>C</kbd>\n`,
};

describe('TOC anchors agree with an independent Markdown renderer', () => {
  for (const [name, readme] of Object.entries(corpus)) {
    it(`resolves every listed heading: ${name}`, () => {
      const inputs = {
        readmeEditor: { getReadmeContent: () => readme, updateSection: vi.fn() },
      } as unknown as Inputs;
      const anchors = updateContents('contents', inputs)
        .contents.split('\n')
        .map((l) => /\]\(#([^)]*)\)\s*$/.exec(l)?.[1])
        .filter((a): a is string => a !== undefined);

      const expected = oracleHeadings(readme)
        // Setext headings take part in numbering but the TOC does not list them.
        .filter((h) => h.depth > 1 && !h.setext && !h.text.toLowerCase().includes('contents'))
        .map((h) => h.slug);

      expect(anchors).toEqual(expected);
    });
  }
});
