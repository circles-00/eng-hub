import type { FullConfig, FullResult, Reporter, Suite } from '@playwright/test/reporter';

/** Playwright calls a run with skipped or expected failures a success. This one does not. */
export default class EveryTestRanReporter implements Reporter {
  private suite: Suite | undefined;

  onBegin(_config: FullConfig, suite: Suite) {
    this.suite = suite;
  }

  async onEnd(result: FullResult) {
    if (result.status !== 'passed') return;

    const tests = this.suite?.allTests() ?? [];
    if (tests.length === 0) return fail('No tests ran.');

    const excused = tests.filter(
      (test) => test.outcome() === 'skipped' || test.expectedStatus !== 'passed',
    );
    if (excused.length === 0) return;
    const names = excused.map((test) => `  ${test.titlePath().filter(Boolean).join(' › ')}`);
    return fail(`These tests did not have to pass:\n${names.join('\n')}`);
  }
}

function fail(reason: string): { status: 'failed' } {
  process.stderr.write(`\n${reason}\n`);
  return { status: 'failed' };
}
