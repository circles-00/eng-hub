import { expect, type Page } from '@playwright/test';
import type { AgentQuestion, ConversationItem } from '../packages/contracts/src/index';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { openSection } from './app';
import { type Forge, setupProjectAndMachine, test } from './forges';

/** What was painted, once for each frame. */
interface Frame {
  at: number;
  top: number;
  /** How far below the view the end is. */
  below: number;
  items: number;
  /** Where the message box begins. */
  box: number | null;
  /** The first message in view, and where it stands. */
  first: string | null;
  firstAt: number;
}

declare global {
  interface Window {
    painted: Frame[];
    seen?: DocumentVisibilityState;
  }
}

/** From the first frame of a page on, and after a reload again. */
async function recordFrames(page: Page) {
  await page.addInitScript(() => {
    window.painted = [];
    Object.defineProperty(document, 'visibilityState', {
      get: () => window.seen ?? 'visible',
    });
    const look = () => {
      const view = document.querySelector('[aria-label="Conversation"]');
      if (!view) return;
      const edge = view.getBoundingClientRect().top;
      const messages = [...view.querySelectorAll('[aria-label="You"], [aria-label="The agent"]')];
      const first = messages.find((each) => each.getBoundingClientRect().bottom > edge);
      window.painted.push({
        at: Math.round(performance.now()),
        top: Math.round(view.scrollTop),
        below: Math.round(view.scrollHeight - view.scrollTop - view.clientHeight),
        items: messages.length,
        box: document.querySelector('textarea')?.getBoundingClientRect().top ?? null,
        first: first?.textContent?.slice(0, 20) ?? null,
        firstAt: first ? Math.round(first.getBoundingClientRect().top - edge) : 0,
      });
    };
    const { port1, port2 } = new MessageChannel();
    // Right behind the frame, so this is what was painted.
    port1.onmessage = look;
    const next = () => {
      port2.postMessage(null);
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  });
}

const forget = (page: Page) =>
  page.evaluate(() => {
    window.painted = [];
  });
const framesOf = (page: Page) => page.evaluate(() => window.painted);

async function setTab(page: Page, seen: DocumentVisibilityState) {
  await page.evaluate((state) => {
    window.seen = state;
    document.dispatchEvent(new Event('visibilitychange'));
  }, seen);
}

const patch = `@@ -1,3 +1,30 @@\n const a = 1;\n-old();\n${Array.from({ length: 28 }, (_, at) => `+line${at}();`).join('\n')}`;

const history = (count: number, from = 0): ConversationItem[] =>
  Array.from({ length: count }, (_, index) => {
    const at = from + index;
    if (at % 7 === 3) {
      return {
        ...{ id: `m${at}`, kind: 'step', title: `Edit src/${at}.ts`, state: 'done', cut: false },
        ...{ input: 'edit', output: 'done' },
        changes: [{ path: `src/${at}.ts`, status: 'modified', patch }],
      };
    }
    return {
      ...{ id: `m${at}`, kind: 'answer' },
      text: `Message ${at}. ${'It goes on for a while. '.repeat(at % 9)}\n\n\`\`\`ts\nrun(${at});\n\`\`\``,
    };
  });

async function setUp(
  page: Page,
  github: Forge,
  call: Parameters<typeof setupProjectAndMachine>[0]['call'],
  connected: Parameters<typeof setupProjectAndMachine>[0]['connected'],
) {
  await recordFrames(page);
  await github({
    do: 'add',
    change: {
      ...{ repository: 'northwind/storefront', number: 1, title: 'Retry refunds' },
      files: [worldFile('a.ts', '@@ -1 +1 @@\n-a\n+b')],
    },
  });
  await setupProjectAndMachine({ github, call, connected });
  const { workspaceId } = connected;
  await github({
    ...{ do: 'agent_outside', workspaceId, terminal: 't1', items: history(150) },
    seen: { folder: '/home/sam/storefront', doing: 'Tidy the refunds' },
  });
  await github({
    ...{ do: 'agent_outside', workspaceId, terminal: 't2', items: history(150) },
    seen: { folder: '/home/sam/storefront', doing: 'Slow machine session' },
  });
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
  await openSection(page, 'Agents');
}

test('opening, returning from another tab or page, and a slow hub keep their scroll place', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await setUp(page, github, call, connected);

  // Fast hub: opens directly at the end with no travel through history and steady composer box.
  await github({ do: 'agent_reading', ms: 0 });
  await forget(page);
  await page.getByRole('link', { name: 'Tidy the refunds' }).click();
  await expect(page.getByText('Message 149.')).toBeVisible();
  await page.waitForTimeout(200);
  const fastOpen = await framesOf(page);
  const fastWithItems = fastOpen.filter((frame) => frame.items > 0);
  expect(fastWithItems.length).toBeGreaterThan(0);
  for (const frame of fastWithItems) {
    expect(frame.below).toBeLessThanOrEqual(2);
  }
  const boxes = fastOpen.map((frame) => frame.box).filter((top): top is number => top !== null);
  expect(boxes.length).toBeGreaterThan(0);
  const firstBox = boxes[0] ?? 0;
  for (const top of boxes) {
    expect(Math.abs(top - firstBox)).toBeLessThanOrEqual(2);
  }

  // Returning from another browser tab while at the end, even with new messages arriving while away.
  await setTab(page, 'hidden');
  await page.waitForTimeout(100);
  await github({ do: 'agent_says', id: 't1', items: history(2, 200) });
  await forget(page);
  await setTab(page, 'visible');
  await expect(page.getByText('Message 201.')).toBeVisible();
  await page.waitForTimeout(200);
  const tabAtEnd = await framesOf(page);
  expect(tabAtEnd.length).toBeGreaterThan(0);
  for (const frame of tabAtEnd) {
    expect(frame.items).toBeGreaterThan(0);
    expect(frame.below).toBeLessThanOrEqual(2);
  }

  // Load earlier messages and scroll up to Message 90.
  await page.getByRole('button', { name: 'Show earlier messages' }).click();
  await expect(page.getByText('Message 90.')).toBeAttached();
  await page.getByText('Message 90.').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await forget(page);
  await page.waitForTimeout(100);
  const beforeScroll = (await framesOf(page)).at(-1);
  expect(beforeScroll?.below).toBeGreaterThan(100);
  expect(beforeScroll?.first).toBeTruthy();

  // Returning from another browser tab while scrolled up keeps the exact reading place.
  await setTab(page, 'hidden');
  await page.waitForTimeout(100);
  await forget(page);
  await setTab(page, 'visible');
  await page.waitForTimeout(300);
  const tabUp = await framesOf(page);
  expect(tabUp.length).toBeGreaterThan(0);
  for (const frame of tabUp) {
    expect(frame.items).toBeGreaterThan(0);
    expect(frame.first).toBe(beforeScroll?.first);
    expect(Math.abs(frame.firstAt - (beforeScroll?.firstAt ?? 0))).toBeLessThanOrEqual(4);
  }

  // Navigating away to Agents and back paints the saved reading place on the first frame.
  await page.getByRole('link', { name: 'Back to agents' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible();
  await forget(page);
  await page.getByRole('link', { name: 'Tidy the refunds' }).click();
  await expect(page.getByText('Message 90.')).toBeVisible();
  await page.waitForTimeout(250);
  const backFromPage = (await framesOf(page)).filter((frame) => frame.items > 0);
  expect(backFromPage.length).toBeGreaterThan(0);
  for (const frame of backFromPage) {
    expect(frame.first).toBe(beforeScroll?.first);
    expect(Math.abs(frame.firstAt - (beforeScroll?.firstAt ?? 0))).toBeLessThanOrEqual(4);
  }

  // Jump to latest scrolls to the end and hides the button.
  await page.getByRole('button', { name: 'Jump to latest' }).click();
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeHidden();
  await expect(page.getByText('Message 201.')).toBeVisible();

  // Slow hub: shows skeleton with header and composer in place, then arrives at the end in one jump.
  await github({ do: 'agent_reading', ms: 600 });
  await page.getByRole('link', { name: 'Back to agents' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible();
  await forget(page);
  await page.getByRole('link', { name: 'Slow machine session' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Slow machine session' })).toBeVisible();
  await expect(page.getByLabel('Prompt')).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: 'Reading the conversation' }),
  ).toBeAttached();
  await expect(page.getByText('Message 149.')).toBeVisible();
  await page.waitForTimeout(200);
  const slowOpen = await framesOf(page);
  const slowWithItems = slowOpen.filter((frame) => frame.items > 0);
  expect(slowWithItems.length).toBeGreaterThan(0);
  for (const frame of slowWithItems) {
    expect(frame.below).toBeLessThanOrEqual(2);
  }
  const slowBoxes = slowOpen.map((frame) => frame.box).filter((top): top is number => top !== null);
  const firstSlowBox = slowBoxes[0] ?? 0;
  for (const top of slowBoxes) {
    expect(Math.abs(top - firstSlowBox)).toBeLessThanOrEqual(2);
  }
});

test('a sleeping machine shows a message and Try again loads the conversation', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await setUp(page, github, call, connected);
  await github({ do: 'laptop_sleeps', asleep: true });
  await page.getByRole('link', { name: 'Tidy the refunds' }).click();
  await expect(page.getByText("The conversation can't be read now")).toBeVisible();
  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  await tryAgain.click();
  await expect(page.getByText("The conversation can't be read now")).toBeVisible();

  await github({ do: 'laptop_sleeps', asleep: false });
  await expect(page.getByText('Message 149.')).toBeVisible();
});

test('conversation, tables, code, diffs, questions and prompt box fill the panel without overlap', async ({
  app: { page },
  github,
  call,
  connected,
}) => {
  await recordFrames(page);
  await github({
    do: 'add',
    change: {
      ...{ repository: 'northwind/storefront', number: 1, title: 'Retry refunds' },
      files: [worldFile('a.ts', '@@ -1 +1 @@\n-a\n+b')],
    },
  });
  await setupProjectAndMachine({ github, call, connected });
  const { workspaceId } = connected;
  const wideColumns = Array.from({ length: 10 }, (_, index) => `Column ${index + 1}`);
  const wideTable = [
    `| ${wideColumns.join(' | ')} |`,
    `| ${wideColumns.map(() => '---').join(' | ')} |`,
    `| ${wideColumns.map((_, index) => `Value-long-content-${index + 1}`).join(' | ')} |`,
  ].join('\n');
  const richItems: ConversationItem[] = [
    ...history(30),
    {
      id: 'rich-table',
      kind: 'answer',
      text: [
        'This is a long sentence that should fill the full width of the conversation panel on desktop without stopping at a narrow centred column or maximum character width.',
        '',
        '| Key | Link | Summary |',
        '| --- | --- | --- |',
        '| COG-2603 | [Docs](https://example.com/docs) | Retry failed refunds with backoff and keep the idempotency key stable across retries. |',
        '',
        wideTable,
        '',
        '```ts',
        'export const fullWidthCodeLine = "this line should sit in a full-width code block";',
        '```',
      ].join('\n'),
    },
    {
      id: 'rich-diff',
      kind: 'step',
      title: 'Edit src/refund.ts',
      state: 'done',
      input: 'edit',
      output: 'done',
      cut: false,
      changes: [{ path: 'src/refund.ts', status: 'modified', patch }],
    },
  ];
  await github({
    ...{ do: 'agent_outside', workspaceId, terminal: 't-wide', items: richItems },
    seen: { folder: '/home/sam/storefront', doing: 'Full width check' },
  });
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible();
  await openSection(page, 'Agents');
  await page.getByRole('link', { name: 'Full width check' }).click();
  await expect(page.getByText('COG-2603')).toBeVisible();

  // Hide the Changes side panel on desktop so we can verify full width beyond 76ch.
  const hideChanges = page.getByRole('button', { name: 'Hide changes' });
  if (await hideChanges.isVisible()) await hideChanges.click();

  const metrics = await page.evaluate(() => {
    const scroller = document.querySelector('[aria-label="Conversation"]');
    const answer = [...document.querySelectorAll('[aria-label="The agent"]')].at(-1);
    const keyCell = [...document.querySelectorAll('td')].find(
      (cell) => cell.textContent?.trim() === 'COG-2603',
    );
    const keyRange = document.createRange();
    if (keyCell?.firstChild) keyRange.selectNodeContents(keyCell.firstChild);
    const link = document.querySelector('a[href="https://example.com/docs"]');
    const arrow = link?.querySelector('svg');
    const tables = [...document.querySelectorAll('[aria-label="Table"]')];
    const wideTableBox = tables.at(-1);
    const textarea = document.querySelector('textarea');
    return {
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      scrollerWidth: scroller?.getBoundingClientRect().width ?? 0,
      answerWidth: answer?.getBoundingClientRect().width ?? 0,
      textareaWidth: textarea?.getBoundingClientRect().width ?? 0,
      keyLines: keyCell?.firstChild ? keyRange.getClientRects().length : 0,
      linkTop: link?.getBoundingClientRect().top ?? 0,
      linkBottom: link?.getBoundingClientRect().bottom ?? 0,
      arrowTop: arrow?.getBoundingClientRect().top ?? 0,
      arrowBottom: arrow?.getBoundingClientRect().bottom ?? 0,
      wideTableScrolls: wideTableBox ? wideTableBox.scrollWidth > wideTableBox.clientWidth : false,
    };
  });

  // No page-level horizontal overflow; wide table scrolls inside itself.
  expect(metrics.pageOverflow).toBeLessThanOrEqual(1);
  if ((page.viewportSize()?.width ?? 0) < 1440) {
    expect(metrics.wideTableScrolls).toBe(true);
  }
  // Answer fills the scroller (only padding differs, no centred column or 76ch cap).
  expect(metrics.answerWidth).toBeGreaterThan(metrics.scrollerWidth - 48);
  if ((page.viewportSize()?.width ?? 0) >= 1440) {
    expect(metrics.answerWidth).toBeGreaterThan(900);
  }
  // Short key stays on one line; external link arrow stays on the same line as the link text.
  expect(metrics.keyLines).toBe(1);
  expect(metrics.arrowTop).toBeGreaterThanOrEqual(metrics.linkTop - 2);
  expect(metrics.arrowBottom).toBeLessThanOrEqual(metrics.linkBottom + 2);
  // Prompt box fills the panel width (leaving room only for buttons beside it).
  expect(metrics.textareaWidth).toBeGreaterThan(metrics.scrollerWidth * 0.4);

  // "Jump to latest" sits below the scroller and covers no text.
  await page.getByText('Message 0.').scrollIntoViewIfNeeded();
  const latest = page.getByRole('button', { name: 'Jump to latest' });
  await expect(latest).toBeVisible();
  const overlap = await page.evaluate(() => {
    const scroller = document.querySelector('[aria-label="Conversation"]');
    const button = [...document.querySelectorAll('button')].find((each) =>
      each.textContent?.includes('Jump to latest'),
    );
    if (!scroller || !button) return null;
    return {
      scrollerBottom: scroller.getBoundingClientRect().bottom,
      buttonTop: button.getBoundingClientRect().top,
    };
  });
  expect(overlap).not.toBeNull();
  expect(overlap?.buttonTop).toBeGreaterThanOrEqual((overlap?.scrollerBottom ?? 0) - 1);

  // Question box also fills the panel width.
  const question: AgentQuestion = {
    id: 'q-wide',
    kind: 'question',
    text: 'Run bun test across the workspace?',
    options: [
      { key: '1', label: 'Yes', detail: null, isCurrent: false },
      { key: '2', label: 'No', detail: null, isCurrent: false },
    ],
    actions: [],
    leftOut: [],
  };
  await github({ do: 'agent', id: 't-wide', seen: { activity: 'asking' }, question });
  const asked = page.getByRole('region', { name: 'What it asks' });
  await expect(asked).toBeVisible();
  const questionWidth = await asked.evaluate((el) => el.getBoundingClientRect().width);
  expect(questionWidth).toBeGreaterThan(metrics.scrollerWidth - 48);
});
