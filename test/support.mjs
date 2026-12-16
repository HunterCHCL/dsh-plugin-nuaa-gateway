// Shared test runner helpers. Every check is awaited by its caller.
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const testDir = dirname(fileURLToPath(import.meta.url));
export const root = dirname(testDir);

/** Create the pass/fail recorder used by all case modules. */
export function createChecks() {
  const record = { passed: 0, failed: 0, failures: [] };

  async function check(name, fn) {
    try {
      const detail = await fn();
      record.passed += 1;
      console.log('  \u2713 ' + name + (detail === undefined ? '' : '  \u2014 ' + detail));
    } catch (error) {
      record.failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      record.failures.push(name + ': ' + message);
      console.log('  \u2717 ' + name + '  \u2014 ' + message);
    }
  }

  function equal(actual, expected, label) {
    if (actual !== expected) {
      throw new Error((label === undefined ? '' : label + ': ') +
        'expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
    }
  }

  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }

  function deepEqual(actual, expected, label) {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) {
      throw new Error((label === undefined ? '' : label + ': ') + 'expected ' + b + ', got ' + a);
    }
  }

  return { record, check, equal, assert, deepEqual };
}
