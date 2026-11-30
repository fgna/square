import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

/**
 * Admin pages take their texts from messages/{de,en}.json (fgna/square#14):
 * written into the page, they stay English in a German community.
 * Flags words in JSX text and string literals passed to toasts and dialogs.
 */
const ADMIN = join(__dirname);

function* pages(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* pages(path);
    else if (entry.name.endsWith('.tsx') && !entry.name.includes('.spec.')) yield path;
  }
}

// Abbreviations such as "CSV" read the same in every language.
const WORDS = /[A-Za-z]{2,}/;
const ABBREVIATION = /^[A-Z0-9]{2,5}$/;
const LITERAL_CALLS = /^(?:toast\.\w+|window\.confirm|window\.alert|confirm|alert)$/;

function literalTexts(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const at = (node: ts.Node) => `${relative(ADMIN, file)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node) && WORDS.test(node.text) && !ABBREVIATION.test(node.text.trim())) found.push(`${at(node)} ${node.text.trim()}`);
    if (ts.isCallExpression(node) && LITERAL_CALLS.test(node.expression.getText())) {
      for (const arg of node.arguments) {
        if ((ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg) || ts.isTemplateExpression(arg)) && WORDS.test(arg.getText())) {
          found.push(`${at(arg)} ${arg.getText()}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('admin pages', () => {
  it('have no texts written into the page', () => {
    expect([...pages(ADMIN)].flatMap(literalTexts)).toEqual([]);
  });
});
