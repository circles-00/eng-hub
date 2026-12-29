import type { KeyList } from './keys-dialog';

/** They work outside the terminal, which takes every key for itself. */
export const terminalKeys: KeyList = [
  [['F6'], 'Leave the terminal, for these keys'],
  [['i'], 'Go into the terminal'],
  [['t', 's'], 'New tab or space'],
  [['r', 'b'], 'Split right or below'],
  [['z'], 'Zoom, or show all again'],
  [[']', '['], 'Next or previous tab'],
  [['}', '{'], 'Next or previous space'],
  [['n', 'p'], 'Next or previous terminal in the tab'],
  [['m', 'M'], 'Move the terminal or the tab'],
  [['e', 'E'], 'Rename the tab or the space'],
  [['/'], 'Search'],
  [['y'], 'Copy'],
  [['x', 'X', 'Q'], 'Close the terminal, the tab or the space'],
  [['?'], 'Show this list'],
];
