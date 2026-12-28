import { expect, test } from 'bun:test';
import { asPaste, oneLine, onlyScreen, withoutKeys } from './clean-text';
import { readQuestion } from './question';

const esc = '\u001b';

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
  ];
  for (const sequence of harmful) {
    const shown = onlyScreen(`${colours}${sequence}after`);
    expect(shown).toStartWith(colours);
    expect(shown).toEndWith('after');
    expect(shown).not.toContain(`${esc}]`);
    expect(shown).not.toContain(`${esc}P`);
    expect(shown).not.toContain(`${esc}_`);
    expect(shown).not.toMatch(/[\u0080-\u009f]/);
  }
  // One that is cut off must not wait for its end in the next piece.
  expect(onlyScreen(`a${esc}]52;c;eA`)).toBe('a');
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
  const question = readQuestion(permission, 1);
  expect(question?.text).toBe(
    'Bash command\n\n   bun test src/refunds\n\n Do you want to proceed?',
  );
  expect(question?.options).toEqual([
    { key: '1', label: 'Yes' },
    { key: '2', label: "Yes, and don't ask again for bun test commands in /home/sam/web" },
    { key: '3', label: 'No' },
  ]);
  expect(readQuestion(permission, 2)?.id).not.toBe(question?.id);
});

test('leaves what it does not know to the terminal', () => {
  const trust =
    ' Do you trust the files in this folder?\n\n ❯ No, exit\n   Yes, I trust this folder\n';
  expect(readQuestion(trust, 1)).toBeNull();
  expect(readQuestion(' Steps:\n 1. Read it\n 2. Change it\n', 1)).toBeNull();
  expect(readQuestion('', 1)).toBeNull();
});
