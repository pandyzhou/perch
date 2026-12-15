// Only the panel's `.route("/literal", …)` convention, not a Rust parser. Skip comments,
// example strings (including raw ones) and character literals before looking for a call.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const skip = /\/\/[^\n]*|\/\*.*?\*\/|r(#*)".*?"\1|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'/;
const call = /\.\s*(?<method>route|route_service|nest|nest_service)\s*\(\s*(?:"(?<path>\/[^"\\\r\n]*)"\s*,)?/;
const tokens = new RegExp(`${skip.source}|${call.source}`, 'gs');

export function declaredRoutes(root) {
  const paths = new Set();
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.rs')) continue;
    const name = join(file.parentPath, file.name);
    const src = readFileSync(name, 'utf8');
    for (const match of src.matchAll(tokens)) {
      const { method, path } = match.groups;
      if (!method) continue;
      if (method !== 'route' || !path) {
        const line = src.slice(0, match.index).split('\n').length;
        throw new Error(`${name}:${line}: .${method} needs an explicit full-path smoke case before using dynamic or nested routes`);
      }
      paths.add(path);
    }
  }
  return [...paths].sort();
}
