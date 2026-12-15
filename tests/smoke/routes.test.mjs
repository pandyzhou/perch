// Run on its own with `node tests/smoke/routes.test.mjs` or as smoke.mjs's preflight, before starting a panel.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HERE, REPO } from './lib.mjs';
import { declaredRoutes } from './routes.mjs';

function verify(root, expected) {
  const paths = declaredRoutes(root);
  assert.deepEqual(paths, expected);
  return paths;
}

const dir = mkdtempSync(join(tmpdir(), 'cg-routes-'));
try {
  const nested = join(dir, 'web', 'routes');
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(dir, 'web.rs'), `
    // .route("/comment", get(f))
    /*
       .route("/block", get(f))
    */
    const EXAMPLE: &str = r#".route("/example", get(f))"#;
    Router::new().route("/z", get(f))
  `);
  writeFileSync(join(nested, 'example.txt'), '.route("/not-rust", get(f))');
  const module = join(nested, 'accounts.rs');
  writeFileSync(module, `Router::new().route(
    "/api/accounts/:id", get(f)
  ).route("/z", post(g))`);
  const expected = ['/api/accounts/:id', '/z'];
  verify(dir, expected);
  // A missing path must fail, even if another path keeps the count the same.
  for (const body of ['', '.route("/replacement", get(f))']) {
    writeFileSync(module, body);
    assert.throws(() => verify(dir, expected), { code: 'ERR_ASSERTION' });
  }
  for (const body of ['.route(concat!("/api", "/x"), get(f))', '.nest("/api", routes())']) {
    writeFileSync(module, body);
    assert.throws(() => declaredRoutes(dir), /explicit full-path smoke case/);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Captured once with the old scanner over web.rs, chat.rs and openai.rs. Review intentional
// changes to this list together with the access rules in smoke.mjs; moving a route needs no edit.
export const checkedPaths = verify(join(REPO, 'src'), JSON.parse(readFileSync(join(HERE, 'routes.json'), 'utf8')));
console.log(`PASS route scanner examples and exact baseline (${checkedPaths.length} paths)`);
