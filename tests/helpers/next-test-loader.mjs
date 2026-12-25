import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = process.cwd();

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const targetPath = path.join(ROOT, specifier.slice(2));
    return nextResolve(pathToFileURL(targetPath).href, context);
  }
  if (specifier === 'next/server') {
    return nextResolve('next/server.js', context);
  }
  if (specifier === 'next/headers') {
    return nextResolve('next/headers.js', context);
  }
  if (specifier === 'next/navigation') {
    return nextResolve('next/navigation.js', context);
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.endsWith('.json')) {
    const filePath = fileURLToPath(url);
    return {
      format: 'json',
      shortCircuit: true,
      source: fs.readFileSync(filePath, 'utf8'),
    };
  }
  return nextLoad(url, context);
}
