// Local Monaco setup (no CDN): the .thr language, and dark/light themes.
import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController';
import 'monaco-editor/esm/vs/editor/contrib/folding/browser/folding';
import 'monaco-editor/esm/vs/editor/contrib/bracketMatching/browser/bracketMatching';
import 'monaco-editor/esm/vs/editor/contrib/comment/browser/comment';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

monaco.languages.register({ id: 'thr', extensions: ['.thr'] });
monaco.languages.setMonarchTokensProvider('thr', {
  keywords: [
    'int',
    'bool',
    'const',
    'thread',
    'final',
    'if',
    'else',
    'while',
    'repeat',
    'atomic',
    'skip',
    'true',
    'false',
  ],
  types: ['semaphore', 'lock'],
  sync: ['wait', 'signal', 'P', 'V', 'down', 'up', 'lock', 'unlock'],
  builtins: ['assert', 'print', 'tid'],
  tokenizer: {
    root: [
      [/\/\/.*$/, 'comment'],
      [/\/\*/, 'comment', '@comment'],
      [/"[^"\n]*"/, 'string'],
      [/\d+/, 'number'],
      [
        /[A-Za-z_]\w*(?=\s*\()/,
        {
          cases: {
            '@sync': 'sync',
            '@builtins': 'builtin',
            '@keywords': 'keyword',
            '@default': 'identifier',
          },
        },
      ],
      [
        /[A-Za-z_]\w*/,
        {
          cases: {
            '@types': 'type',
            '@keywords': 'keyword',
            '@builtins': 'builtin',
            '@default': 'identifier',
          },
        },
      ],
      [/[{}()[\]]/, '@brackets'],
      [/[=<>!&|+\-*/%]+/, 'operator'],
    ],
    comment: [
      [/\*\//, 'comment', '@pop'],
      [/./, 'comment'],
    ],
  },
} as monaco.languages.IMonarchLanguage);
monaco.languages.setLanguageConfiguration('thr', {
  comments: { lineComment: '//', blockComment: ['/*', '*/'] },
  brackets: [
    ['{', '}'],
    ['[', ']'],
    ['(', ')'],
  ],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' },
  ],
});

monaco.editor.defineTheme('br-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: '', foreground: 'd9d7cf' },
    { token: 'comment', foreground: '6b6960', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'a8a69c' },
    { token: 'type', foreground: '8aa4ff' },
    { token: 'sync', foreground: 'ffb86b', fontStyle: 'bold' },
    { token: 'builtin', foreground: 'd6b48c' },
    { token: 'number', foreground: 'b9d98c' },
    { token: 'string', foreground: 'e3a58a' },
    { token: 'operator', foreground: '8c8a81' },
    { token: 'identifier', foreground: 'edece5' },
  ],
  colors: {
    'editor.background': '#121211',
    'editor.foreground': '#edece5',
    'editor.lineHighlightBackground': '#ffffff07',
    'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#8aa4ff33',
    'editorCursor.foreground': '#edece5',
    'editorGutter.background': '#121211',
    'editorLineNumber.foreground': '#45443f',
    'editorLineNumber.activeForeground': '#9b998f',
    'editorIndentGuide.background1': '#22221f',
    'editorBracketMatch.border': '#5f5d56',
    'editorBracketMatch.background': '#00000000',
    'minimap.background': '#121211',
    'editorOverviewRuler.border': '#00000000',
    'scrollbarSlider.background': '#ffffff12',
    'scrollbarSlider.hoverBackground': '#ffffff20',
    'diffEditor.insertedLineBackground': '#4fcb8d14',
    'diffEditor.insertedTextBackground': '#4fcb8d30',
    'diffEditor.removedLineBackground': '#ff534014',
    'diffEditor.removedTextBackground': '#ff534030',
    'diffEditor.diagonalFill': '#ffffff0a',
  },
});
monaco.editor.defineTheme('br-light', {
  base: 'vs',
  inherit: true,
  rules: [
    { token: '', foreground: '2a2a27' },
    { token: 'comment', foreground: '99968b', fontStyle: 'italic' },
    { token: 'keyword', foreground: '5b5951' },
    { token: 'type', foreground: '2f56d0' },
    { token: 'sync', foreground: 'b4530a', fontStyle: 'bold' },
    { token: 'builtin', foreground: '8a6338' },
    { token: 'number', foreground: '4c7a12' },
    { token: 'string', foreground: 'a8452a' },
    { token: 'operator', foreground: '7a776d' },
    { token: 'identifier', foreground: '171715' },
  ],
  colors: {
    'editor.background': '#fbfaf7',
    'editor.foreground': '#171715',
    'editor.lineHighlightBackground': '#0000000a',
    'editor.lineHighlightBorder': '#00000000',
    'editor.selectionBackground': '#2f56d026',
    'editorGutter.background': '#fbfaf7',
    'editorLineNumber.foreground': '#c3c0b5',
    'editorLineNumber.activeForeground': '#5b5951',
    'editorIndentGuide.background1': '#ebe9e2',
    'minimap.background': '#fbfaf7',
    'editorOverviewRuler.border': '#00000000',
    'diffEditor.insertedLineBackground': '#17804f12',
    'diffEditor.insertedTextBackground': '#17804f2a',
    'diffEditor.removedLineBackground': '#d7301f10',
    'diffEditor.removedTextBackground': '#d7301f26',
  },
});

loader.config({ monaco });

export { monaco };
