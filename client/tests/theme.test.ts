import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readChoice, resolveTheme } from '../src/theme';

void test('anything but a stored light or dark follows the device', () => {
  assert.equal(readChoice('light'), 'light');
  assert.equal(readChoice('dark'), 'dark');
  assert.equal(readChoice(null), 'system');
  assert.equal(readChoice('purple'), 'system');
});

void test('a choice wins over the device', () => {
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});
