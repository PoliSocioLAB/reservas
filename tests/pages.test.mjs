import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, cpSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('Pages actualiza imports indirectos y conserva los recursos sin cambios', t => {
  const temp = mkdtempSync(join(tmpdir(), 'reservas-pages-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  cpSync('web', join(temp, 'web'), { recursive: true });
  function build(name) {
    execFileSync(process.execPath, [resolve('scripts/build-pages.mjs'), name], { cwd: temp });
    const read = file => readFileSync(join(temp, name, file), 'utf8');
    const { release } = JSON.parse(read('version.json'));
    assert.match(release, /^[0-9a-f]{16}$/);
    for (const html of ['index.html', 'admin.html', 'calendario.html']) {
      assert.ok(read(html).includes('check-version.js?v=' + release));
      assert.ok(read(html).includes('styles.css?v=' + release));
    }
    for (const file of ['admin.js', 'app.js', 'calendario.js', 'calendar-layout.js', 'calendar-picker.js']) {
      assert.ok(read(file).includes('./shared.js?v=' + release));
    }
    assert.ok(read('404.html').includes('/reservas/404.js?v=' + release));
    assert.ok(read('privacidad.html').includes('styles.css?v=' + release));
    return { release, font: read('styles.css').match(/woff2\?v=\w+/)[0] };
  }
  const first = build('first');
  assert.deepEqual(build('repeat'), first);
  appendFileSync(join(temp, 'web/shared.js'), '\n// Cambio de prueba\n');
  const second = build('second');
  assert.notEqual(first.release, second.release);
  assert.equal(first.font, second.font);
});
