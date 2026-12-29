import { expect, test } from 'bun:test';
import type { Remark, Submission } from '@eng/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { SubmissionResult, UnfinishedSubmission } from './submission';

const target = 'northwind/storefront !1284 on GitLab';
const place = {
  kind: 'lines',
  path: 'src/refunds/retry.ts',
  side: 'new',
  start: 12,
  end: 14,
} as const;

const remark: Remark = {
  id: 'r1',
  author: 'ai',
  place,
  outdated: false,
  severity: 'critical',
  text: 'A refund can be paid twice',
  originalText: null,
  explanation: null,
  evidence: null,
  suggestion: null,
  possibleDuplicateOf: null,
  decision: 'undecided',
  posted: null,
  mayBePosted: false,
  fix: null,
  createdAt: '2026-01-03T09:00:00.000Z',
};

function makeSubmission(overrides: Partial<Submission>): Submission {
  return {
    id: 's1',
    state: 'partly_posted',
    unfinished: true,
    verdict: 'approve',
    summary: '',
    comments: [
      {
        remarkId: 'c1',
        place,
        body: 'Check timeout',
        state: 'posted',
        url: 'https://gitlab.example/northwind/storefront/-/merge_requests/1284#note_1',
        reason: null,
      },
    ],
    skipped: [],
    problem: 'GitLab did not answer.',
    startedAt: '2026-01-03T09:00:00.000Z',
    ...overrides,
  };
}

test('UnfinishedSubmission says when comments posted and only the verdict failed', () => {
  const approval = renderToStaticMarkup(
    <UnfinishedSubmission
      submission={makeSubmission({ verdict: 'approve' })}
      target={target}
      problem={undefined}
      continuing={false}
      stopping={false}
      onContinue={() => undefined}
      onStop={() => undefined}
    />,
  );
  expect(approval).toContain('your approval is not recorded yet');

  const changes = renderToStaticMarkup(
    <UnfinishedSubmission
      submission={makeSubmission({ verdict: 'request_changes' })}
      target={target}
      problem={undefined}
      continuing={false}
      stopping={false}
      onContinue={() => undefined}
      onStop={() => undefined}
    />,
  );
  expect(changes).toContain('your request for changes is not recorded yet');

  const summaryOnly = renderToStaticMarkup(
    <UnfinishedSubmission
      submission={makeSubmission({ verdict: 'approve', comments: [], summary: 'Looks good.' })}
      target={target}
      problem={undefined}
      continuing={false}
      stopping={false}
      onContinue={() => undefined}
      onStop={() => undefined}
    />,
  );
  expect(summaryOnly).toContain('Posted your summary');
  expect(summaryOnly).toContain('your approval is not recorded yet');
});

test('SubmissionResult names skipped findings with place, text, author, and link', () => {
  const html = renderToStaticMarkup(
    <SubmissionResult
      submission={makeSubmission({
        state: 'posted',
        unfinished: false,
        problem: null,
        skipped: [
          {
            remarkId: 'r1',
            commentAuthor: 'ana',
            commentUrl: 'https://gitlab.example/northwind/storefront/-/merge_requests/1284#note_9',
          },
        ],
      })}
      remarks={[remark]}
      target={target}
    >
      <span />
    </SubmissionResult>,
  );
  expect(html).toContain('src/refunds/retry.ts');
  expect(html).toContain('lines 12 to 14');
  expect(html).toContain('A refund can be paid twice');
  expect(html).toContain('ana');
  expect(html).toContain('Read that comment');
  expect(html).toContain(
    'href="https://gitlab.example/northwind/storefront/-/merge_requests/1284#note_9"',
  );
});

test('SubmissionResult says when a stopped review posted comments without the verdict', () => {
  const html = renderToStaticMarkup(
    <SubmissionResult
      submission={makeSubmission({
        state: 'partly_posted',
        unfinished: false,
        verdict: 'approve',
      })}
      remarks={[remark]}
      target={target}
    >
      <span />
    </SubmissionResult>,
  );
  expect(html).toContain('your approval was not recorded');
});
