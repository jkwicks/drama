import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';

// Each case runs the real src/lib/date.ts in a child process with its own TZ,
// because the time zone is fixed when a process first uses Date.
function inZone(tz, body) {
  const script = `
    import { readFileSync } from 'node:fs';
    import vm from 'node:vm';
    import ts from 'typescript';
    const date = {};
    vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/date.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, { exports: date, Date });
    const result = (${body})(date);
    process.stdout.write(JSON.stringify(result));
  `;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: tz } }).toString());
}

for (const tz of ['America/Los_Angeles', 'Asia/Seoul', 'Australia/Sydney']) {
  test(`Date-only values keep their calendar date in ${tz}`, () => {
    const result = inZone(tz, `date => ({
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      month: date.formatDateOnly(date.monthYearToDate(3, 2026), { month: 'long', year: 'numeric' }),
      first: date.formatDateOnly(date.monthYearToDate(3, 2026)),
      stored: date.monthYearToDate(3, 2026).toISOString(),
      edited: date.formatDateOnly(new Date('2026-03-01T00:00:00.000Z')),
      premiere: date.formatEstimatedDate('2030-01-05'),
      badPremiere: date.formatEstimatedDate('soon'),
    })`);
    assert.equal(result.zone, tz);
    assert.equal(result.month, 'March 2026');
    assert.equal(result.first, '1 Mar 2026');
    assert.equal(result.stored, '2026-03-01T00:00:00.000Z');
    assert.equal(result.edited, '1 Mar 2026');
    assert.equal(result.premiere, '5 January 2030');
    assert.equal(result.badPremiere, null);
  });
}

test('Today is the local calendar date, stored as UTC midnight', () => {
  // 9am on 3 December in Sydney is still 2 December in UTC.
  const result = inZone('Australia/Sydney', `date => {
    const now = new Date('2026-12-02T22:00:00.000Z');
    return { today: date.todayDateOnly(now).toISOString(), local: date.localDateString(now) };
  }`);
  assert.deepEqual(result, { today: '2026-12-03T00:00:00.000Z', local: '2026-12-03' });
});

test('formatViewingDates: ranges, open viewings and approximate dates', () => {
  const out = inZone('Australia/Sydney', (date) => {
    const d = (iso) => new Date(`${iso}T00:00:00.000Z`);
    const f = date.formatViewingDates;
    return [
      f(d('2026-01-03'), d('2026-02-02')),
      f(d('2025-12-03'), d('2026-02-02')),
      f(d('2026-02-02'), d('2026-02-02')),
      f(d('2026-01-03'), null),
      f(null, d('2026-02-02')),
      f(null, null),
      f(null, d('2024-03-01'), true),
      f(d('2024-01-01'), d('2024-03-01'), true),
      f(d('2024-03-01'), d('2024-03-20'), true),
    ];
  });
  assert.deepEqual(out, [
    '3 Jan – 2 Feb 2026', '3 Dec 2025 – 2 Feb 2026', '2 Feb 2026', 'Started 3 Jan 2026', 'Finished 2 Feb 2026', null,
    '~Mar 2024', '~Jan 2024 – ~Mar 2024', '~Mar 2024',
  ]);
});
