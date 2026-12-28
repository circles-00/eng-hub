import { useState } from 'react';

interface Setting<Value> {
  read: () => Value;
  remember: (value: Value) => void;
}

/** A setting from `browser-memory` as state. */
export function useSetting<Value>(setting: Setting<Value>) {
  const [value, setValue] = useState(setting.read);
  function change(next: Value) {
    setting.remember(next);
    setValue(next);
  }
  return [value, change] as const;
}
