import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addDays, dhakaTime, longDate, minorToTaka, money, takaToMinor } from '../src/format.ts';

void describe('amounts', () => {
  void it('reads what people type, without rounding errors', () => {
    assert.equal(takaToMinor('85'), 8500);
    assert.equal(takaToMinor(' 1.15 '), 115);
    assert.equal(takaToMinor('0'), 0);
    assert.equal(takaToMinor('100000'), 10_000_000);
  });

  void it('refuses anything that is not a plain amount', () => {
    for (const text of ['', '-5', '1e5', '1.234', '1,000', 'abc', '100000.01', '5.']) {
      assert.equal(takaToMinor(text), undefined, text);
    }
  });

  void it('writes an amount back the way it is typed', () => {
    for (const text of ['85', '85.50', '0', '1200']) {
      assert.equal(minorToTaka(takaToMinor(text)!), text);
    }
  });

  void it('puts the minus sign first', () => {
    assert.equal(money(-5000), '-৳50.00');
    assert.equal(money(0), '৳0.00');
  });
});

void describe('dates', () => {
  void it('moves over the end of a month and a year', () => {
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  });

  void it('shows the day itself, wherever the browser is', () => {
    assert.equal(longDate('2026-12-25'), 'Fri, 25 Dec 2026');
  });

  void it('shows moments on the clock in Dhaka', () => {
    assert.match(dhakaTime('2026-12-25T20:30:00.000Z'), /^26 Dec, 02:30$/);
  });
});
