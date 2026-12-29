import { expect, test } from 'bun:test';
import { latestListener } from './latest-listener';

test('one that stops after another took its place leaves the other listening', () => {
  const screens = latestListener<string>();
  const heard: string[] = [];
  const stopFirst = screens.listen((text) => heard.push(`first ${text}`));
  const stopSecond = screens.listen((text) => heard.push(`second ${text}`));

  stopFirst();
  screens.tell('screen');
  expect(heard).toEqual(['second screen']);

  stopSecond();
  screens.tell('later');
  expect(heard).toEqual(['second screen']);
});
