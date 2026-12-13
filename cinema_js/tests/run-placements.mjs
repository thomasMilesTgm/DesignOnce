// Copyright (C) 2026 Admix Pty. Ltd.
// SPDX-License-Identifier: MIT OR Apache-2.0

// Run with NODE this-file DIST PLAYWRIGHT_MODULE; uses the system Chrome with SwiftShader.

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dist, playwright] = process.argv.slice(2);
const directory = dirname(fileURLToPath(import.meta.url));
const server = createServer(async (req, res) => {
  try {
    const path = req.url.split('?')[0];
    const file = path.startsWith('/dist/')
      ? join(dist, path.slice(6))
      : join(directory, 'browser', path === '/' ? 'placements.html' : path.slice(1));
    const data = await readFile(file);
    res.setHeader(
      'Content-Type',
      file.endsWith('.html')
        ? 'text/html'
        : file.endsWith('.wasm')
          ? 'application/wasm'
          : 'text/javascript',
    );
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await createRequire(import.meta.url)(playwright).chromium.launch({
  executablePath: '/opt/google/chrome/chrome',
  headless: true,
  args: [
    '--no-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
});
try {
  for (const hierarchy of ['nested', 'flat']) {
    const page = await browser.newPage();
    page.on('console', (message) => console.log(message.text()));
    page.on('pageerror', (error) => console.error(error));
    await page.goto(
      `http://127.0.0.1:${server.address().port}/${hierarchy === 'flat' ? '?flat' : ''}`,
    );
    await page.waitForFunction(() => window.__result, null, { timeout: 180000 });
    const result = await page.evaluate(() => window.__result);
    console.log(
      JSON.stringify({ chrome: browser.version(), rendering: 'SwiftShader (software)', ...result }),
    );
    if (!result.ok) process.exitCode = 1;
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
