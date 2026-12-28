import type { WorkspaceColour } from '../src';

// Invented, but shaped like a real day: long titles, large counts, and things that go wrong.

export interface Change {
  id: string;
  project: string;
  title: string;
  author: string;
  age: string;
  size: string;
  checks: 'passed' | 'failed' | 'running';
  /** Who was asked to review it: the user, or one of their teams. */
  asked: string;
  state?: 'New' | 'Updated' | 'Waiting on author';
}

export interface Agent {
  id: string;
  title: string;
  where: string;
  since: string;
  state: 'needs you' | 'working' | 'done' | 'offline';
  asks?: { why: string; output: string };
}

export interface Ticket {
  id: string;
  title: string;
  project: string;
  status: string;
  tracked: string;
  description: string[];
  open: { kind: 'blocker' | 'waiting' | 'risk'; text: string; detail: string }[];
}

export interface Workspace {
  label: string;
  colour: WorkspaceColour;
  jira: string;
  toReview: Change[];
  mine: Change[];
  others: Change[];
  agents: Agent[];
  tickets: Ticket[];
}

export type WorkspaceId = 'northwind' | 'side';

export const statuses = ['To do', 'In progress', 'In review', 'Done'];

export const workspaces: Record<WorkspaceId, Workspace> = {
  northwind: {
    label: 'Northwind',
    colour: 'cobalt',
    jira: 'northwind.atlassian.net',
    toReview: [
      {
        id: '1291',
        project: 'storefront',
        title: 'Show the delivery date before checkout',
        author: 'Marko Ilić',
        age: '25 min',
        size: '+212 −40',
        checks: 'passed',
        asked: 'you',
        state: 'New',
      },
      {
        id: '1288',
        project: 'storefront',
        title: 'Remove the old cart',
        author: 'Sofia Lindqvist',
        age: '1 h',
        size: '+18 −2,904',
        checks: 'running',
        asked: 'team Checkout',
        state: 'New',
      },
      {
        id: '1284',
        project: 'storefront',
        title: 'Retry failed refunds without paying the customer twice',
        author: 'Ana Petrova',
        age: '3 h',
        size: '+412 −96',
        checks: 'passed',
        asked: 'you',
        state: 'Updated',
      },
      {
        id: '1279',
        project: 'storefront',
        title:
          'Move every price on the product, cart and confirmation pages to the new currency formatter, and keep the old one until all markets have switched',
        author: 'Maximilian Oberhauser-Lindenthal',
        age: '1 day',
        size: '+12,840 −9,117',
        checks: 'failed',
        asked: 'team Checkout',
        state: 'Waiting on author',
      },
      {
        id: '1270',
        project: 'storefront',
        title: 'Load product images only when they are seen',
        author: 'Ana Petrova',
        age: '2 days',
        size: '+64 −31',
        checks: 'passed',
        asked: 'team Checkout',
      },
      {
        id: '318',
        project: 'payments-api',
        title: 'Log why a card was refused',
        author: 'Jonas Weber',
        age: '40 min',
        size: '+37 −5',
        checks: 'passed',
        asked: 'you',
        state: 'New',
      },
      {
        id: '315',
        project: 'payments-api',
        title: 'Rotate webhook secrets every 30 days',
        author: 'Priya Raman',
        age: '5 h',
        size: '+530 −88',
        checks: 'failed',
        asked: 'team Payments',
        state: 'Waiting on author',
      },
      {
        id: '309',
        project: 'payments-api',
        title: 'Close database connections when a worker stops',
        author: 'Jonas Weber',
        age: '3 days',
        size: '+22 −9',
        checks: 'passed',
        asked: 'team Payments',
      },
      {
        id: '94',
        project: 'mobile-app',
        title: 'Keep the basket when the app restarts',
        author: 'Lena Fischer',
        age: '2 h',
        size: '+148 −12',
        checks: 'running',
        asked: 'you',
        state: 'Updated',
      },
      {
        id: '91',
        project: 'mobile-app',
        title: 'Ask for notifications after the first order',
        author: 'Lena Fischer',
        age: '1 day',
        size: '+76 −4',
        checks: 'passed',
        asked: 'team Mobile',
      },
      {
        id: '88',
        project: 'mobile-app',
        title: 'Update the map library',
        author: 'Tomás García',
        age: '6 days',
        size: '+1,204 −1,198',
        checks: 'passed',
        asked: 'team Mobile',
      },
    ],
    mine: [
      {
        id: '1286',
        project: 'storefront',
        title: 'Say what went wrong when a voucher is refused',
        author: 'you',
        age: '4 h',
        size: '+91 −20',
        checks: 'failed',
        asked: 'Ana Petrova',
      },
      {
        id: '312',
        project: 'payments-api',
        title: 'Make refunds idempotent',
        author: 'you',
        age: '2 days',
        size: '+240 −61',
        checks: 'passed',
        asked: 'team Payments',
      },
    ],
    others: [
      {
        id: '1282',
        project: 'storefront',
        title: 'Translate the returns page to Dutch',
        author: 'Eva de Vries',
        age: '1 day',
        size: '+310 −0',
        checks: 'passed',
        asked: 'team Content',
      },
    ],
    agents: [
      {
        id: 'vouchers',
        title: 'Say what went wrong when a voucher is refused',
        where: 'storefront on thinkpad',
        since: '4 min',
        state: 'needs you',
        asks: {
          why: 'It wants to run a command that changes the test database.',
          output:
            '✓ 41 tests passed\n✗ 1 failed: voucher.test.ts, "explains an expired voucher"\n\nThe test database has no expires_reason column.\nRun this command?\n\n  bun run db:migrate --env test',
        },
      },
      {
        id: 'refunds',
        title: 'Make refunds idempotent',
        where: 'payments-api on work-laptop',
        since: '1 h 12 min',
        state: 'working',
      },
      {
        id: 'images',
        title: 'Find out why product images load twice on slow connections',
        where: 'storefront on thinkpad',
        since: '20 min',
        state: 'done',
      },
      {
        id: 'maps',
        title: 'Compare map libraries',
        where: 'mobile-app on attic-server',
        since: '3 days',
        state: 'offline',
      },
    ],
    tickets: [
      {
        id: 'SHOP-412',
        title: 'Failed refunds are never retried',
        project: 'payments-api',
        status: 'In progress',
        tracked: '6 h 45 min',
        description: [
          'When the bank is offline for a moment, a refund fails and stays failed. Support then does it by hand, about 30 times a week.',
          'Retry a failed refund for up to 24 hours. A customer must never be paid twice, even when two retries run at once.',
        ],
        open: [
          {
            kind: 'blocker',
            text: 'The bank sandbox refuses our certificate',
            detail: 'Since Tuesday. Blocks the final test.',
          },
          {
            kind: 'waiting',
            text: 'Priya Raman, for the new API keys',
            detail: 'Asked 2 days ago. Follow up tomorrow.',
          },
          {
            kind: 'risk',
            text: 'Old refunds have no unique reference',
            detail: 'About 1,200 rows may need a manual check.',
          },
        ],
      },
      {
        id: 'SHOP-431',
        title: 'Explain why a voucher is refused',
        project: 'storefront',
        status: 'In progress',
        tracked: '1 h 10 min',
        description: [
          'Customers only see "not valid". Say whether it expired or was already used.',
        ],
        open: [],
      },
      {
        id: 'SHOP-398',
        title: 'Slow product pages in the evening',
        project: 'storefront',
        status: 'To do',
        tracked: '0 min',
        description: ['Pages take more than 4 seconds between 19:00 and 21:00.'],
        open: [
          { kind: 'waiting', text: 'Marko Ilić, for access to the logs', detail: 'Asked today.' },
        ],
      },
    ],
  },
  side: {
    label: 'Side projects',
    colour: 'teal',
    jira: 'side.atlassian.net',
    toReview: [
      {
        id: '12',
        project: 'recipe-box',
        title: 'Import recipes from a photo',
        author: 'Iva Nikolova',
        age: '2 days',
        size: '+402 −18',
        checks: 'passed',
        asked: 'you',
        state: 'New',
      },
    ],
    mine: [],
    others: [],
    agents: [
      {
        id: 'units',
        title: 'Convert cups to grams',
        where: 'recipe-box on home-laptop',
        since: '9 min',
        state: 'working',
      },
    ],
    tickets: [
      {
        id: 'BOX-7',
        title: 'Shopping list for the whole week',
        project: 'recipe-box',
        status: 'In progress',
        tracked: '2 h 05 min',
        description: ['Add up the ingredients of all planned meals.'],
        open: [],
      },
    ],
  },
};

export interface Finding {
  id: string;
  file: string;
  line: number;
  severity: 'Critical' | 'Not blocking' | 'Nit';
  title: string;
  explanation: string;
  thread: { author: 'Claude' | 'You'; time: string; text: string }[];
}

export interface DiffLine {
  kind: ' ' | '+' | '-';
  number: number;
  text: string;
}

export const findings: Finding[] = [
  {
    id: 'twice',
    file: 'src/refunds/retry.ts',
    line: 20,
    severity: 'Critical',
    title: 'Two retries at once pay the customer twice',
    explanation:
      'The status is read before the transaction starts. Two workers can both see "failed", and both send the money. Lock the row first, or make the payment reference unique.',
    thread: [
      { author: 'You', time: '10:42', text: 'Does the queue not already prevent this?' },
      {
        author: 'Claude',
        time: '10:42',
        text: 'No. After 30 seconds the queue gives the same refund to another worker, even if the first is still busy. That makes it more likely, not less.',
      },
    ],
  },
  {
    id: 'forever',
    file: 'src/refunds/retry.ts',
    line: 23,
    severity: 'Not blocking',
    title: 'A refund the bank rejects is retried for 24 hours',
    explanation:
      'A closed account will never accept the money. Stop when the bank gives a final reason, and tell support.',
    thread: [],
  },
  {
    id: 'memory',
    file: 'src/refunds/queue.ts',
    line: 12,
    severity: 'Not blocking',
    title: 'This loads all 1,204,318 refunds into memory',
    explanation: 'Only the failed ones are needed. Filter in the query and read them in batches.',
    thread: [],
  },
  {
    id: 'name',
    file: 'src/refunds/queue.ts',
    line: 14,
    severity: 'Nit',
    title: 'The name "done" holds refunds that are not done',
    explanation: 'Call it "failed", as in the ticket.',
    thread: [],
  },
];

export const diffs: Record<string, DiffLine[]> = {
  'src/refunds/retry.ts': [
    { kind: ' ', number: 17, text: 'export async function retryRefund(id: string) {' },
    { kind: '-', number: 18, text: '  const refund = await refunds.get(id);' },
    { kind: '-', number: 19, text: '  if (refund.failed) notifySupport(refund);' },
    { kind: '+', number: 18, text: '  const refund = await refunds.find(id);' },
    { kind: '+', number: 19, text: "  if (refund?.status !== 'failed') return;" },
    {
      kind: '+',
      number: 20,
      text: '  const payment = await bank.send(refund.amount, refund.account);',
    },
    { kind: '+', number: 21, text: '' },
    { kind: '+', number: 22, text: '  if (!payment.ok) {' },
    {
      kind: '+',
      number: 23,
      text: '    return queue.add(refund, { after: minutes(5), until: refund.createdAt.plus(hours(24)) });',
    },
    { kind: '+', number: 24, text: '  }' },
    { kind: '+', number: 25, text: "  await refunds.update(id, { status: 'paid' });" },
    { kind: ' ', number: 26, text: '}' },
  ],
  'src/refunds/queue.ts': [
    { kind: ' ', number: 10, text: 'export async function fillQueue() {' },
    { kind: '-', number: 11, text: '  // TODO retry' },
    { kind: '+', number: 11, text: '  // Runs every five minutes.' },
    { kind: '+', number: 12, text: '  const all = await refunds.list();' },
    { kind: '+', number: 13, text: '' },
    {
      kind: '+',
      number: 14,
      text: "  const done = all.filter((refund) => refund.status === 'failed');",
    },
    { kind: '+', number: 15, text: '  for (const refund of done) queue.add(refund);' },
    { kind: ' ', number: 16, text: '}' },
  ],
  'src/refunds/retry.test.ts': [
    { kind: '+', number: 1, text: "test('pays a failed refund', async () => {" },
    { kind: '+', number: 2, text: "  await retryRefund('r1');" },
    { kind: '+', number: 3, text: '  expect(bank.payments).toHaveLength(1);' },
    { kind: '+', number: 4, text: '});' },
  ],
};
