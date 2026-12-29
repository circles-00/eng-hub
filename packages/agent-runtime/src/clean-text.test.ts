import { expect, test } from 'bun:test';
import { withoutKeys } from '@eng/contracts';
import { asPaste, oneLine, screenFilter, withoutFaint } from './clean-text';
import { readOnScreen } from './question';

const esc = '\u001b';
const readQuestion = (screen: string) => readOnScreen('claude', true, screen)?.shown ?? null;

test('a prompt keeps its lines and presses no key', () => {
  expect(withoutKeys(`a\r\nb\rc\td${esc}[A\u0003\u009b201~é`)).toBe('a\nb\nc\td[A201~é');
  expect(asPaste(`x${esc}[201~\rrm -rf ~\r`)).toBe(`${esc}[200~x[201~\nrm -rf ~\n${esc}[201~`);
});

test('a screen reaches nothing but itself', () => {
  const colours = `${esc}[31mred${esc}[0m${esc}[2;5H`;
  const harmful = [
    `${esc}]0;title\u0007`,
    `${esc}]2;title${esc}\\`,
    `${esc}]52;c;cm0gLXJm\u0007`,
    `${esc}]8;;https://evil.example${esc}\\`,
    `${esc}P+q544e${esc}\\`,
    `${esc}_Gpayload${esc}\\`,
    '\u009d52;c;eA==\u009c',
    `${esc}[c${esc}[>0c${esc}[6n${esc}[?u${esc}[?2026$p`,
  ];
  for (const sequence of harmful) {
    const shown = screenFilter()(`${colours}${sequence}after`);
    expect(shown).toStartWith(colours);
    expect(shown).toEndWith('after');
    expect(shown).not.toContain(`${esc}]`);
    expect(shown).not.toContain(`${esc}P`);
    expect(shown).not.toContain(`${esc}_`);
    expect(shown).not.toMatch(/[\u0080-\u009f]/);
  }
});

test('a sequence that comes in pieces is left out too, and nothing after it is lost', () => {
  const whole = `one${esc}]52;c;cm0gLXJm${esc}\\two${esc}[31mthree${esc}]0;title\u0007four`;
  for (let size = 1; size < 12; size += 1) {
    const filter = screenFilter();
    let shown = '';
    for (let at = 0; at < whole.length; at += size) shown += filter(whole.slice(at, at + size));
    expect(shown).toBe(`onetwo${esc}[31mthreefour`);
  }
});

test('a title becomes one short line', () => {
  expect(oneLine(` Fix\n\u202Ethe${esc}  tests `)).toBe('Fix the tests');
  expect(oneLine('x'.repeat(500))).toHaveLength(200);
});

const permission = `
 Earlier text
 1. An item of a list
 2. Another one
────────────────────────────
 Bash command

   bun test src/refunds

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for bun test commands
      in /home/sam/web
   3. No

 Esc to cancel
`;

test('reads what Claude asks, and answers that take two lines', () => {
  const question = readQuestion(permission);
  expect(question?.text).toBe(
    'Bash command\n\n   bun test src/refunds\n\n Do you want to proceed?',
  );
  expect(question?.options.map(({ key, label }) => ({ key, label }))).toEqual([
    { key: '1', label: 'Yes' },
    { key: '2', label: "Yes, and don't ask again for bun test commands in /home/sam/web" },
    { key: '3', label: 'No' },
  ]);
});

test('leaves what it does not know to the terminal', () => {
  const trust =
    ' Do you trust the files in this folder?\n\n ❯ No, exit\n   Yes, I trust this folder\n';
  expect(readQuestion(trust)).toBeNull();
  expect(readQuestion(' Steps:\n 1. Read it\n 2. Change it\n')).toBeNull();
  expect(readQuestion('')).toBeNull();
});

test('what a tool suggests in its empty box is told from what was typed there', () => {
  const box = (text: string) => `${esc}[38;2;2;22;0m──${esc}[0m\r\n❯ ${text}\r\n──`;
  expect(withoutFaint(box(`${esc}[0m${esc}[2mTry "fix it"${esc}[0m`))).toBe('──\n❯ \n──');
  expect(withoutFaint(box(`${esc}[1;2;38;5;2mTry${esc}[22m this`))).toBe('──\n❯  this\n──');
  expect(withoutFaint(box(`${esc}[38;2;2;2;2mmine${esc}[m`))).toBe('──\n❯ mine\n──');
});
