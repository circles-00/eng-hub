import { useState } from 'react';
import { applyTheme, Select, type Theme } from '../src';
import { Foundations, Lists, Messages } from './content';
import { Buttons, Fields, Overlays } from './controls';
import styles from './gallery.module.css';
import { AgentSample, FindingSample } from './samples';

const themes = [
  { value: 'system', label: 'Same as the device' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

export function Gallery() {
  const [theme, setTheme] = useState<Theme>('system');

  function changeTheme(chosen: Theme) {
    setTheme(chosen);
    applyTheme(chosen);
  }

  return (
    <main className={styles.page}>
      <div className={styles.header}>
        <h1>Component gallery</h1>
        <Select label="Theme" options={themes} value={theme} onChange={changeTheme} />
      </div>
      <FindingSample />
      <AgentSample />
      <Lists />
      <Buttons />
      <Fields />
      <Overlays />
      <Messages />
      <Foundations />
    </main>
  );
}
