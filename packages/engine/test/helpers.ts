import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileOrThrow, type Program } from '../src/index.ts';

export const EXAMPLES_DIR = fileURLToPath(new URL('../../../examples/', import.meta.url));

export function example(name: string): Program {
  return compileOrThrow(readFileSync(EXAMPLES_DIR + name, 'utf8'));
}

export function exampleNames(): string[] {
  return readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith('.thr'));
}

export const prog = (src: string) => compileOrThrow(src);
