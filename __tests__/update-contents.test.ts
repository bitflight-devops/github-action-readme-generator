import GithubSlugger from 'github-slugger';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

import type { ReadmeSection } from '../src/constants.js';
import type Inputs from '../src/inputs.js';
import updateContents from '../src/sections/update-contents.js';

vi.mock('../src/logtask/index.js');

describe('updateContents', () => {
  let mockInputs: Inputs;
  let mockUpdateSection: ReturnType<typeof vi.fn>;
  const sectionToken: ReadmeSection = 'contents';

  beforeEach(() => {
    mockUpdateSection = vi.fn();
    mockInputs = {
      readmeEditor: {
        getReadmeContent: vi.fn(),
        updateSection: mockUpdateSection,
      },
    } as unknown as Inputs;
  });

  describe('basic TOC generation', () => {
    it('should generate TOC for simple headers', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
# Title

## Introduction

Some content here.

## Getting Started

More content.

## Conclusion
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('## Table of Contents');
      expect(result[sectionToken]).toContain('- [Introduction](#introduction)');
      expect(result[sectionToken]).toContain('- [Getting Started](#getting-started)');
      expect(result[sectionToken]).toContain('- [Conclusion](#conclusion)');
      expect(mockUpdateSection).toHaveBeenCalled();
    });

    it('should handle headers with special characters', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Hello, World!

## What's New?

## C++ Guide
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Hello, World!](#hello-world)');
      expect(result[sectionToken]).toContain("- [What's New?](#whats-new)");
      expect(result[sectionToken]).toContain('- [C++ Guide](#c-guide)');
    });
  });

  // Expected anchors are hard-coded or computed by github-slugger, the
  // reference implementation of GitHub's algorithm; never by the production code.
  describe('GitHub-compatible anchors', () => {
    const toc = (readme: string): string[] => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(readme);
      return updateContents(sectionToken, mockInputs)
        [sectionToken].split('\n')
        .filter((l) => l.startsWith('-'));
    };

    it('keeps non-ASCII letters', () => {
      expect(toc('## Ünïcödé Héading\n')).toEqual(['- [Ünïcödé Héading](#ünïcödé-héading)']);
      expect(toc('## 日本語 ガイド\n')).toEqual(['- [日本語 ガイド](#日本語-ガイド)']);
    });

    it('does not collapse hyphens left by dropped punctuation', () => {
      expect(toc('## Setup & Config!\n')).toEqual(['- [Setup & Config!](#setup--config)']);
    });

    it('keeps underscores and existing hyphens, and does not trim edge hyphens', () => {
      expect(toc('## foo_bar - baz\n')).toEqual(['- [foo_bar - baz](#foo_bar---baz)']);
      expect(toc('## 🚀 Launch\n')).toEqual(['- [🚀 Launch](#-launch)']);
    });

    it('strips nested HTML tags completely', () => {
      expect(toc('## <scr<b>ipt>alert\n')).toEqual(['- [<scr<b>ipt>alert](#iptalert)']);
      expect(toc('## <<b>b>x\n')).toEqual(['- [<<b>b>x](#x)']);
    });

    it('does not treat a comment opener inside inline code as a comment', () => {
      expect(toc('Use `<!--` to open a comment.\n\n## Usage\n\n## Examples\n')).toEqual([
        '- [Usage](#usage)',
        '- [Examples](#examples)',
      ]);
    });

    it('ignores reference definitions inside fenced code', () => {
      expect(toc('## [Usage][ref]\n\n```md\n[ref]: https://example.com\n```\n')).toEqual([
        '- [[Usage][ref]](#usageref)',
      ]);
    });

    it('does not read a reference definition above --- as a setext heading', () => {
      expect(toc('[ref]: url\n---\n\n## ref url\n')).toEqual(['- [ref url](#ref-url)']);
    });

    it('strips nested HTML comments completely', () => {
      expect(toc('## <!<!-- x -->-- y -->z\n')).toEqual(['- [<!<!-- x -->-- y -->z](#z)']);
    });

    // Each pair is [heading source, text GitHub renders for it]; the anchor
    // expected is github-slugger's for the rendered text.
    it('slugs the rendered text of tricky markup like GitHub', () => {
      const cases: [string, string][] = [
        ['![alt](s.png) img', ' img'],
        ['Title ![b](x.png)', 'Title '],
        ['Foo <br>', 'Foo '],
        ['[![b](c.png)](http://l) badge', ' badge'],
        ['The `__init__` method', 'The __init__ method'],
        ['`Array<T>` type', 'Array<T> type'],
        ['`<Component>` API', '<Component> API'],
        ['`&amp;` literal', '&amp; literal'],
        ['<!-- c --> x', ' x'],
        ['<http://auto.link>', 'http://auto.link'],
        ['foo__bar__baz', 'foo__bar__baz'],
        ['Use \\<input>', 'Use <input>'],
        ['\\&amp; lit', '&amp; lit'],
        ['\\![x](y) img', '!x img'],
        ['`` `x` ``', '`x`'],
        ['` foo `', 'foo'],
        ['__strong__ word', 'strong word'],
        ['Contact <support@example.com>', 'Contact support@example.com'],
        ['a &copy; b &#35; &hearts;', 'a \u00A9 b # \u2665'],
        ['<scr<b>ipt>alert', 'iptalert'],
      ];
      const slugger = new GithubSlugger();
      const readme = cases.map(([source]) => `## ${source}\n`).join('\n');
      const expected = cases.map(([, rendered]) => slugger.slug(rendered));
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(readme);
      const links = updateContents(sectionToken, mockInputs)
        [sectionToken].split('\n')
        .filter((l) => l.startsWith('-'))
        .map((l) => /\(#([^)]*)\)$/.exec(l)?.[1]);
      expect(links).toEqual(expected);
    });

    it('does not leave an empty link in the TOC text for a linked badge', () => {
      expect(toc('## [![b](c.png)](http://l) badge\n')).toEqual(['- [badge](#-badge)']);
    });

    it('ignores headings inside multi-line HTML comments and info-string-backtick fences', () => {
      expect(toc('## A\n<!--\n## hidden\n-->\n## B\n')).toEqual(['- [A](#a)', '- [B](#b)']);
      expect(toc('```a`b\n## Heading\n')).toEqual(['- [Heading](#heading)']);
    });

    it('counts setext headings in duplicate numbering without listing them', () => {
      expect(toc('Foo\n---\n\n## Foo\n')).toEqual(['- [Foo](#foo-1)']);
      expect(toc('Foo\n===\n\n## Foo\n')).toEqual(['- [Foo](#foo-1)']);
    });

    it('strips a closing ATX sequence', () => {
      expect(toc('## Foo ##\n')).toEqual(['- [Foo](#foo)']);
    });

    it('counts an H1 and a filtered contents heading in duplicate numbering', () => {
      expect(toc('# Setup\n\n## Setup\n')).toEqual(['- [Setup](#setup-1)']);
      expect(toc('## Contents\n\n## Contents 2\n\n## Contents\n\n## Foo\n')).toEqual([
        '- [Foo](#foo)',
      ]);
      expect(toc('## Table of Contents\n\n## Table of Contents 1\n\n## Notes\n')).toEqual([
        '- [Notes](#notes)',
      ]);
    });

    it('slugs the rendered heading text', () => {
      expect(toc('## <b>Bold</b> _em_ **strong** *it*\n')).toEqual([
        '- [<b>Bold</b> _em_ **strong** *it*](#bold-em-strong-it)',
      ]);
      expect(toc('## A &amp; B\n')).toEqual(['- [A &amp; B](#a--b)']);
      expect(toc('## [Link][ref] text\n\n[ref]: http://x\n')).toEqual([
        '- [[Link][ref] text](#link-text)',
      ]);
      expect(toc('## [Link][nope] text\n')).toEqual(['- [[Link][nope] text](#linknope-text)']);
      expect(toc('## snake_case_name\n')).toEqual(['- [snake_case_name](#snake_case_name)']);
      expect(toc('   ## Indented\n')).toEqual(['- [Indented](#indented)']);
    });

    it('matches github-slugger over tricky headings', () => {
      const texts = [
        'Ünïcödé Héading',
        'Setup & Config!',
        'Hello, World!',
        "What's New?",
        'C++ Guide',
        'a - b',
        'foo_bar',
        '🚀 Launch',
        '日本語 ガイド',
        'Café ☕ Menu',
        'H₂O',
        'x²',
        '3½ cups',
        '① circled',
        'Ⓐ b',
        'v2.0.1 release',
        'Q&A: (FAQ) [1]',
        'Привет мир',
        'Setup',
        'Setup',
        'setup-1',
        'Setup',
      ];
      const slugger = new GithubSlugger();
      const expected = texts.map((t) => `- [${t}](#${slugger.slug(t)})`);
      expect(toc(texts.map((t) => `## ${t}\n`).join('\n'))).toEqual(expected);
    });

    it('skips suffixes already taken by an explicit heading', () => {
      expect(toc('## Foo\n\n## Foo\n\n## Foo-1\n')).toEqual([
        '- [Foo](#foo)',
        '- [Foo](#foo-1)',
        '- [Foo-1](#foo-1-1)',
      ]);
      expect(toc('## Foo\n\n## Foo-1\n\n## Foo\n')).toEqual([
        '- [Foo](#foo)',
        '- [Foo-1](#foo-1)',
        '- [Foo](#foo-2)',
      ]);
    });
  });

  describe('empty TOC handling', () => {
    it('should return empty content when no headers found', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
# Just a Title

Some content without any h2-h6 headers.
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toBe('');
      expect(mockUpdateSection).toHaveBeenCalledWith(sectionToken, []);
    });

    it('should return empty content when README is empty', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue('');

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toBe('');
      expect(mockUpdateSection).toHaveBeenCalledWith(sectionToken, []);
    });

    it('should exclude "Contents" headers from TOC entries', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Table of Contents

## Introduction
`);

      const result = updateContents(sectionToken, mockInputs);

      // The TOC should not have an entry for the "Table of Contents" section itself
      const lines = result[sectionToken].split('\n');
      const tocEntries = lines.filter((l) => l.startsWith('-'));
      expect(tocEntries).toHaveLength(1);
      expect(tocEntries[0]).toContain('Introduction');
      expect(result[sectionToken]).toContain('- [Introduction](#introduction)');
    });
  });

  describe('duplicate anchor disambiguation', () => {
    it('should append numeric suffix for duplicate headers', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Features

First features section.

## Features

Second features section.

## Features

Third features section.
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Features](#features)');
      expect(result[sectionToken]).toContain('- [Features](#features-1)');
      expect(result[sectionToken]).toContain('- [Features](#features-2)');
    });

    it('should handle multiple different duplicates correctly', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Usage

## Example

## Usage

## Example

## Notes
`);

      const result = updateContents(sectionToken, mockInputs);

      const lines = result[sectionToken].split('\n');
      expect(lines).toContain('- [Usage](#usage)');
      expect(lines).toContain('- [Example](#example)');
      expect(lines).toContain('- [Usage](#usage-1)');
      expect(lines).toContain('- [Example](#example-1)');
      expect(lines).toContain('- [Notes](#notes)');
    });

    it('should handle headers that differ only by case as duplicates', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Setup

## SETUP

## setup
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Setup](#setup)');
      expect(result[sectionToken]).toContain('- [SETUP](#setup-1)');
      expect(result[sectionToken]).toContain('- [setup](#setup-2)');
    });
  });

  describe('code block handling', () => {
    it('should ignore headers inside code blocks', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Real Header

\`\`\`markdown
## Fake Header in Code
\`\`\`

## Another Real Header
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Real Header](#real-header)');
      expect(result[sectionToken]).toContain('- [Another Real Header](#another-real-header)');
      expect(result[sectionToken]).not.toContain('Fake Header');
    });

    it('should handle nested code blocks correctly', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Before Code

\`\`\`bash
echo "test"
\`\`\`

## After Code
`);

      const result = updateContents(sectionToken, mockInputs);

      const lines = result[sectionToken].split('\n').filter((l) => l.startsWith('-'));
      expect(lines).toHaveLength(2);
    });

    it('should ignore headers inside tilde and longer backtick fences', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Before Code

~~~markdown
## Hidden By Tildes
~~~

\`\`\`\`markdown
## Hidden By Four Backticks
\`\`\`
## Still Hidden By Four Backticks
\`\`\`\`

## After Code
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Before Code](#before-code)');
      expect(result[sectionToken]).toContain('- [After Code](#after-code)');
      expect(result[sectionToken]).not.toContain('Hidden By Tildes');
      expect(result[sectionToken]).not.toContain('Hidden By Four Backticks');
      expect(result[sectionToken]).not.toContain('Still Hidden By Four Backticks');
    });
  });

  describe('nested headers and indentation', () => {
    it('should indent nested headers correctly', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Main Section

### Subsection

#### Sub-subsection

### Another Subsection
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Main Section](#main-section)');
      expect(result[sectionToken]).toContain('  - [Subsection](#subsection)');
      expect(result[sectionToken]).toContain('    - [Sub-subsection](#sub-subsection)');
      expect(result[sectionToken]).toContain('  - [Another Subsection](#another-subsection)');
    });

    it('should calculate indentation from minimum level', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
### Only h3 Headers

### Another h3

#### An h4 Header
`);

      const result = updateContents(sectionToken, mockInputs);

      // h3 should be at root level (no indent) since it's the minimum
      expect(result[sectionToken]).toContain('- [Only h3 Headers](#only-h3-headers)');
      expect(result[sectionToken]).toContain('- [Another h3](#another-h3)');
      expect(result[sectionToken]).toContain('  - [An h4 Header](#an-h4-header)');
    });
  });

  describe('markdown formatting in headers', () => {
    it('should remove inline images from header text', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## Features <img src="icon.png" alt="icon">
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Features](#features-)');
    });

    it('should extract text from markdown links in headers', () => {
      vi.mocked(mockInputs.readmeEditor.getReadmeContent).mockReturnValue(`
## [Installation Guide](https://example.com)
`);

      const result = updateContents(sectionToken, mockInputs);

      expect(result[sectionToken]).toContain('- [Installation Guide](#installation-guide)');
    });
  });
});
