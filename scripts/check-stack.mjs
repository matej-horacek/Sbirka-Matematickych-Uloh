#!/usr/bin/env node
// Is the running app (docker compose up) really usable? Goes through the web address like a browser does:
// page, client-side route, login, a list from the database, an image upload and download.
//
// Usage: node scripts/check-stack.mjs [url]   (default http://localhost:8080)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] ?? 'http://localhost:8080';
const csrf = { 'X-Requested-With': 'XMLHttpRequest' };
let cookie = '';

async function check(name, path, init = {}, status = 200) {
  const res = await fetch(base + path, { ...init, headers: { ...csrf, cookie, ...init.headers } });
  if (res.status !== status) {
    throw new Error(`${name}: expected ${status}, got ${res.status}\n${(await res.text()).slice(0, 500)}`);
  }
  console.log(`ok  ${name}`);
  return res;
}
const expectThat = (condition, message) => {
  if (!condition) throw new Error(message);
};

const page = await (await check('page', '/')).text();
expectThat(page.includes('<div id="app">'), 'page: not the web app');
await check('route of the web app', '/login');
const script = /src="(\/assets\/[^"]+\.js)"/.exec(page);
expectThat(script, 'page: no script in the page');
await check('script of the web app', script[1]);
await check('API docs', '/openapi.yaml');
await check('not logged in', '/api/v1/problems?scope=mine', {}, 401);

const login = await check('login', '/api/v1/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'jan@example.test', password: 'password123' }),
});
cookie = login.headers
  .getSetCookie()
  .map((c) => c.split(';')[0])
  .join('; ');
const problems = await (await check('problems from the database', '/api/v1/problems?scope=mine')).json();
expectThat(problems.meta.total > 0, 'problems: the sample data is missing');

const form = new FormData();
const image = readFileSync(join(import.meta.dirname, '../apps/api/test/support/pixel.png'));
form.append('file', new Blob([image], { type: 'image/png' }), 'check.png');
const asset = await (await check('image upload', '/api/v1/assets', { method: 'POST', body: form }, 201)).json();
await check('image download', asset.contentUrl);
await check('image delete', `/api/v1/assets/${asset.id}`, { method: 'DELETE' }, 204);
console.log('\nThe app works.');
