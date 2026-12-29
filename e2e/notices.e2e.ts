import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { worldFile } from '../packages/testing/src/fakes/forge-world';
import { expectAccessible, openSection } from './app';
import { daysAgo, test as forgeTest, openReviews, setupProjectAndMachine } from './forges';

interface Fixtures {
  /** A workspace that tells, with agents on a laptop. */
  told: {
    inside: string;
    changeId: string;
    machineId: string;
    start: (prompt: string) => Promise<string>;
    asks: (id: string, text?: string, answers?: string[]) => Promise<unknown>;
  };
}

const settings = {
  enabled: true,
  quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'UTC' },
};

const test = forgeTest.extend<Fixtures>({
  told: async ({ app: { page }, github, call, connected }, use) => {
    const inside = `/api/w/${connected.workspaceId}`;
    const patch = '@@ -1 +1 @@\n-await sendRefund(id);\n+await retry(id);';
    await github({
      do: 'add',
      change: {
        ...{ repository: 'northwind/storefront', number: 1284, title: 'Retry failed refunds' },
        files: [worldFile('src/retry.ts', patch)],
      },
      request: { at: daysAgo(1) },
    });
    const { projectId, machineId } = await setupProjectAndMachine({ github, call, connected });
    await call('PUT', `${inside}/notifications/settings`, settings);
    await openReviews(page);
    const { groups } = await call('GET', `${inside}/changes`);
    await openSection(page, 'Today');
    let asked = 0;
    await use({
      inside,
      machineId: machineId ?? '',
      changeId: groups.flatMap(({ changes }: { changes: { id: string }[] }) => changes)[0].id,
      async start(prompt) {
        const { id } = await call('POST', `${inside}/agents`, {
          source: { kind: 'project', projectId },
          ...{ projectId, machineId, worktree: false, tool: 'claude', model: null },
          ...{ permissions: 'manual', prompt },
        });
        await expect
          .poll(async () => {
            const { agents } = await call('GET', `${inside}/agents`);
            return agents.find((each: { id: string }) => each.id === id).state;
          })
          .toBe('working');
        return id;
      },
      asks(
        id,
        text = 'Bash command\n\n  bun test src/refunds\n\nDo you want to proceed?',
        answers = ['Yes', 'No'],
      ) {
        asked += 1;
        return github({
          ...{ do: 'agent', id, seen: { activity: 'asking' } },
          question: {
            ...{ id: `question-${asked}`, kind: 'question', text, actions: [], leftOut: [] },
            options: answers.map((label, index) => ({
              ...{ key: `${index + 1}`, label, detail: null, isCurrent: false },
            })),
          },
        });
      },
    });
  },
});

const cards = (page: Page) => page.getByRole('region', { name: 'Notices' }).getByRole('article');
const centre = async (button: Locator): Promise<[number, number]> => {
  const box = await button.boundingBox();
  if (!box) throw new Error('It is on the page');
  return [box.x + box.width / 2, box.y + box.height / 2];
};
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 640;

/** Counts the tones that the page plays, as nobody listens. */
const countTones = (page: Page) =>
  page.addInitScript(() => {
    const { start } = OscillatorNode.prototype;
    Object.assign(window, { tones: 0 });
    OscillatorNode.prototype.start = function (...args) {
      (window as unknown as { tones: number }).tones += 1;
      return start.apply(this, args);
    };
  });
const tones = (page: Page) => page.evaluate(() => (window as unknown as { tones: number }).tones);

test('an agent that asks is answered from any page, and what is over goes by itself', async ({
  app: { page },
  github,
  call,
  told,
}) => {
  const [first, second] = [await told.start('Retry refunds'), await told.start('Sort the list')];
  await told.asks(first);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Retry refunds needs you');
  await expect(cards(page)).toContainText('Acme');
  await expect(cards(page)).toContainText('bun test src/refunds');
  await expectAccessible(page);

  // Only what does not wait for an answer goes away.
  await github({ do: 'agent', id: second, seen: { activity: 'waiting' } });
  await expect(cards(page).first()).toContainText('Sort the list finished');
  await expect(cards(page)).toHaveCount(isPhone(page) ? 1 : 2);
  await page.mouse.move(0, 0);
  await expect(cards(page).first()).toContainText('Retry refunds needs you', { timeout: 12_000 });
  await expect(cards(page)).toHaveCount(1);

  await page.waitForTimeout(700);
  await cards(page).getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(cards(page)).toHaveCount(0);
  await expect
    .poll(async () => {
      const { agents } = await call('GET', `${told.inside}/agents`);
      return agents.find(({ id }: { id: string }) => id === first).state;
    })
    .toBe('working');

  // Answered elsewhere, it needs nobody any more.
  await told.asks(first);
  await expect(cards(page)).toHaveCount(1);
  await github({ do: 'agent', id: first, seen: { activity: 'working' } });
  await expect(cards(page)).toHaveCount(0);

  // The half of a command is not approved. The rest of it is one press away.
  await told.asks(first, `rm -rf ${'a/very/long/path '.repeat(40)}`);
  await expect(cards(page).getByRole('button', { name: 'Yes', exact: true })).toHaveCount(0);
  await cards(page).getByRole('button', { name: 'Open' }).click();
  await expect(page).toHaveURL(new RegExp(`/agents/${first}$`));
  await expect(page.getByRole('region', { name: 'What it asks' })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);

  // Nothing is told about what is on the screen, and nothing covers it either.
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'Yes', exact: true }).click();
  await github({ do: 'agent', id: first, seen: { activity: 'working' } });
  await told.asks(first);
  await expect(page.getByRole('region', { name: 'What it asks' })).toBeVisible();
  await github({ do: 'agent', id: first, seen: { activity: 'waiting' } });
  await github({ do: 'agent', id: second, seen: { activity: 'working', turn: 5 } });
  await told.asks(second);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('Sort the list');
  const card = await cards(page).boundingBox();
  for (const inTheWay of [
    page.getByLabel('Prompt'),
    page.getByRole('button', { name: 'Send', exact: true }),
    page.locator('main header').first(),
  ]) {
    const box = await inTheWay.boundingBox();
    if (!card || !box) throw new Error('Both are on the page');
    const overlaps =
      card.x < box.x + box.width &&
      box.x < card.x + card.width &&
      card.y < box.y + box.height &&
      box.y < card.y + card.height;
    expect(overlaps).toBe(false);
  }
});

test('a press meant for one notice answers no other one', async ({
  app: { page },
  github,
  call,
  told,
}) => {
  const [lower, upper] = [await told.start('Retry refunds'), await told.start('Sort the list')];
  const stateOf = async (wanted: string) => {
    const { agents } = await call('GET', `${told.inside}/agents`);
    return agents.find(({ id }: { id: string }) => id === wanted).state;
  };
  const yes = cards(page).first().getByRole('button', { name: 'Yes', exact: true });
  const aim = async () => page.mouse.move(...(await centre(yes)));
  const isOnTop = (name: string) => expect(cards(page).first()).toContainText(name);
  await told.asks(lower);
  await isOnTop('Retry refunds');
  await told.asks(upper);
  await isOnTop('Sort the list');

  // It is answered elsewhere, and the other one is under the pointer as it is pressed.
  await page.waitForTimeout(700);
  await aim();
  await github({ do: 'agent', id: upper, seen: { activity: 'working' } });
  await isOnTop('Retry refunds');
  await page.mouse.down();
  await page.mouse.up();
  // Also when the button went down before that, and when it is held until it is still.
  await told.asks(upper);
  await isOnTop('Sort the list');
  await page.waitForTimeout(700);
  await aim();
  await page.mouse.down();
  await github({ do: 'agent', id: upper, seen: { activity: 'working' } });
  await isOnTop('Retry refunds');
  await page.waitForTimeout(900);
  await page.mouse.up();
  await page.waitForTimeout(500);
  expect(await stateOf(lower)).toBe('needs_you');
  await isOnTop('Retry refunds');

  // A double click is for the one that it began on.
  await told.asks(upper);
  await isOnTop('Sort the list');
  await page.waitForTimeout(700);
  await page.mouse.dblclick(...(await centre(yes)));
  await isOnTop('Retry refunds');
  await page.mouse.dblclick(...(await centre(yes)));
  await page.waitForTimeout(300);
  expect([await stateOf(upper), await stateOf(lower)]).toEqual(['working', 'needs_you']);

  await page.waitForTimeout(700);
  await yes.click();
  await expect.poll(() => stateOf(lower)).toBe('working');
});

test('a page that lost the hub gets what waits now, and loses what does not', async ({
  app: { page },
  github,
  told,
}) => {
  const ids = [await told.start('One'), await told.start('Two'), await told.start('Three')];
  const [one = '', two = '', three = ''] = ids;
  let cut = () => {};
  await page.routeWebSocket(/\/api\/notices$/, (socket) => {
    socket.connectToServer();
    cut = () => void socket.close({ code: 1001 });
  });
  const notices = page.getByRole('region', { name: 'Notices' });
  await told.asks(one, 'Which way?', ['Left', 'Right', 'Neither']);
  await page.reload();
  // It waited before the page was there. All of the answers are, or none.
  await expect(cards(page)).toContainText('One needs you');
  for (const name of ['Left', 'Right', 'Neither']) {
    await expect(cards(page).getByRole('button', { name })).toBeVisible();
  }
  await expectAccessible(page);
  await page.screenshot({ path: test.info().outputPath('three.png') });
  await told.asks(two);
  await expect(cards(page).first()).toContainText('Two needs you');
  await cards(page).first().getByRole('button', { name: 'Dismiss' }).click();
  await expect(notices).not.toContainText('Two needs you');

  cut();
  await github({ do: 'agent', id: one, seen: { activity: 'working' } });
  await told.asks(
    three,
    'Which one?',
    ['1', '2', '3', '4', 'None'].map((each) => `Way ${each}`),
  );
  await expect(cards(page)).toContainText('Three needs you');
  await expect(cards(page).getByRole('button')).toHaveText(['', 'Open']);
  // What the user put away stays so.
  await page.waitForTimeout(500);
  await expect(cards(page)).toHaveCount(1);
  await expect(notices).not.toContainText('Two needs you');
});

test('the rules of each workspace count, and a notice opens in its own', async ({
  app: { page },
  call,
  told,
}) => {
  const id = await told.start('Retry refunds');
  const home = page.url();
  const other = await call('POST', '/api/workspaces', { name: 'Side job', colour: 'plum' });
  await page.goto(`/w/${other.id}/today`);
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  const mute = (muted: boolean) => call('PUT', `${told.inside}/agents/${id}/mute`, { muted });

  await mute(true);
  await told.asks(id);
  await page.waitForTimeout(500);
  await expect(cards(page)).toHaveCount(0);
  await mute(false);
  await call('PUT', `${told.inside}/notifications/settings`, { ...settings, enabled: false });

  const review = `${told.inside}/changes/${told.changeId}/ai-reviews`;
  const startReview = () =>
    call('POST', review, {
      machineId: told.machineId,
      tool: 'claude',
      model: 'opus',
      effort: 'high',
    });
  await startReview();
  await page.waitForTimeout(1_500);
  await expect(cards(page)).toHaveCount(0);

  await call('PUT', `${told.inside}/notifications/settings`, settings);
  await startReview();
  await expect(cards(page)).toContainText('AI review finished');
  await expect(cards(page)).toContainText('Acme');
  await cards(page).getByRole('button', { name: 'Open' }).click();
  const workspaceId = new URL(home).pathname.split('/')[2];
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/reviews/${told.changeId}`));
  await expect(page.getByRole('heading', { name: /Retry failed refunds/ })).toBeVisible();

  // It is on the screen now.
  await startReview();
  await page.waitForTimeout(1_500);
  await expect(cards(page)).toHaveCount(0);
});

test('there is a sound once it is switched on, and one for several at once', async ({
  app: { page },
  github,
  told,
}) => {
  const ids = [await told.start('One'), await told.start('Two'), await told.start('Three')];
  await countTones(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await page.waitForTimeout(300);
  await told.asks(ids[0] ?? '');
  await expect(cards(page)).toHaveCount(1);
  expect(await tones(page)).toBe(0);

  await openSection(page, 'Settings');
  const sound = page.getByRole('switch', { name: 'Play a sound' });
  await expect(sound).not.toBeChecked();
  await sound.click();
  // It is heard at once, as an example.
  await expect.poll(() => tones(page)).toBe(2);
  await expectAccessible(page);

  // Before the first press the browser allows none, and that is no error.
  await page.reload();
  await expect(sound).toBeChecked();
  await page.waitForTimeout(1_600);
  await github({ do: 'agent', id: ids[1] ?? '', seen: { activity: 'waiting' } });
  await expect(cards(page).first()).toContainText('Two finished');
  await page.getByRole('heading', { level: 1 }).click();
  await page.waitForTimeout(1_600);
  const before = await tones(page);
  await told.asks(ids[1] ?? '');
  await told.asks(ids[2] ?? '');
  await expect(page.getByRole('region', { name: 'Notices' })).toContainText('Three needs you');
  await page.waitForTimeout(300);
  expect((await tones(page)) - before).toBe(2);
});

test('a page that is open shows a push itself, once', async ({ app: { page }, hub, context }) => {
  await context.grantPermissions(['notifications'], { origin: new URL(page.url()).origin });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  const workspaceId = new URL(page.url()).pathname.split('/')[2] ?? '';
  const browser = await context.newCDPSession(page);
  const registered = Promise.withResolvers<string>();
  browser.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    const [first] = registrations;
    if (first) registered.resolve(first.registrationId);
  });
  await browser.send('ServiceWorker.enable');
  const registrationId = await registered.promise;
  const push = (id: string) =>
    browser.send('ServiceWorker.deliverPushMessage', {
      origin: new URL(page.url()).origin,
      registrationId,
      data: JSON.stringify({
        ...{ id, workspaceId, kind: 'agent_finished', title: 'Refunds finished', body: 'Done' },
        ...{ url: `/w/${workspaceId}/agents/a1`, tag: `agent-${id}` },
      }),
    });
  const onDevice = () =>
    page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return (await registration.getNotifications()).map(({ title }) => title);
    });
  expect(hub.url).toContain('127.0.0.1');
  await push('n1');
  await expect(cards(page)).toContainText('Refunds finished');
  await push('n1');
  await page.waitForTimeout(300);
  await expect(cards(page)).toHaveCount(1);
  expect(await onDevice()).toEqual([]);
});

/** What the notices cover and no scrolling frees, found by scrolling and looking. */
const keptFromUse = (page: Page) =>
  page.evaluate(() => {
    const isCovered = (control: Element) => {
      const { x, y, width, height } = control.getBoundingClientRect();
      const on = document.elementFromPoint(x + width / 2, y + height / 2);
      return on?.closest('[aria-label="Notices"]') != null;
    };
    const covered = [...document.querySelectorAll('main :is(a[href], button, input, textarea)')]
      .filter(isCovered)
      .filter((control) => {
        for (const block of ['start', 'center', 'end'] as const) {
          control.scrollIntoView({ block });
          if (!isCovered(control)) return false;
        }
        return true;
      });
    return covered.map((control) => control.getAttribute('aria-label') ?? control.textContent);
  });

test('notices keep no button of any page from being used', async ({
  app: { page },
  told,
}, testInfo) => {
  test.setTimeout(60_000);
  const ids = [await told.start('One'), await told.start('Two'), await told.start('Three')];
  const [workspace] = page.url().split('/today');
  for (const id of ids) await told.asks(id);
  const other = await told.start('Four');
  for (const path of [
    `reviews/${told.changeId}`,
    `reviews/${told.changeId}/submit`,
    `agents/${other}`,
    `machines/${told.machineId}`,
    `machines/${told.machineId}/terminals`,
    ...['today', 'reviews', 'agents', 'projects', 'connections', 'library', 'settings'],
  ]) {
    await page.goto(`${workspace}/${path}`);
    await expect(cards(page).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath(`${path.replaceAll('/', '-')}.png`) });
    expect.soft(await keptFromUse(page), path).toEqual([]);
  }
});
