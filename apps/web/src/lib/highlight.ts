import { useEffect, useState } from 'react';
import type { HighlighterCore } from 'shiki/core';

// Each language is its own file and is fetched when code in it is shown for the first time.
export const languages = {
  bash: () => import('shiki/langs/bash.mjs'),
  bat: () => import('shiki/langs/bat.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  dart: () => import('shiki/langs/dart.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
};
type Language = keyof typeof languages;
const aliases: Record<string, Language> = {
  'c#': 'csharp',
  cc: 'cpp',
  cjs: 'javascript',
  cmd: 'bat',
  cs: 'csharp',
  csproj: 'xml',
  dockerfile: 'docker',
  env: 'ini',
  h: 'cpp',
  hpp: 'cpp',
  htm: 'html',
  js: 'javascript',
  json: 'jsonc',
  kt: 'kotlin',
  md: 'markdown',
  mjs: 'javascript',
  mts: 'typescript',
  ps1: 'powershell',
  psm1: 'powershell',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'bash',
  shell: 'bash',
  svg: 'xml',
  ts: 'typescript',
  xaml: 'xml',
  yml: 'yaml',
  zsh: 'bash',
};
// Accepts the name after the fence of a code block or the path of a file.
export function languageOf(name: string): Language | undefined {
  const last = name.toLowerCase().split(/[\\/]/).at(-1) ?? '';
  const key = last.split('.').at(-1) ?? '';
  if (Object.hasOwn(languages, key)) return key as Language;
  return Object.hasOwn(aliases, key) ? aliases[key] : undefined;
}

export interface CodeSpan {
  text: string;
  style: Record<string, string>;
}
export interface CodeLine {
  text: string;
  spans: CodeSpan[];
}
let core: Promise<HighlighterCore> | undefined;
// The engine works without WebAssembly, which the page's security policy does not allow.
function highlighter() {
  core ??= Promise.all([
    import('shiki/core'),
    import('shiki/engine/javascript'),
    import('shiki/themes/github-dark-default.mjs'),
    import('shiki/themes/github-light-default.mjs'),
  ]).then(([{ createHighlighterCore }, { createJavaScriptRegexEngine }, dark, light]) =>
    createHighlighterCore({
      themes: [dark.default, light.default],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    }),
  );
  return core;
}
export async function highlight(code: string, lang: Language): Promise<CodeLine[]> {
  const shiki = await highlighter();
  await shiki.loadLanguage(languages[lang]());
  const { tokens } = shiki.codeToTokens(code, {
    lang,
    themes: { dark: 'github-dark-default', light: 'github-light-default' },
    defaultColor: false,
    tokenizeMaxLineLength: 1000,
  });
  return tokens.map((line) => ({
    text: line.map((t) => t.content).join(''),
    spans: line.map((t) => ({ text: t.content, style: t.htmlStyle ?? {} })),
  }));
}

// Lines appear plain and get their colours a moment later. While an answer is being written,
// the finished lines keep the colours they already have.
export function useHighlight(code: string, name: string) {
  const [lines, setLines] = useState<CodeLine[]>([]);
  const lang = languageOf(name);
  useEffect(() => {
    if (!lang || code.length > 60_000) return setLines([]);
    let active = true;
    const timer = setTimeout(
      () =>
        void highlight(code, lang)
          .then((result) => active && setLines(result))
          .catch(() => active && setLines([])),
      60,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [code, lang]);
  return lines;
}
