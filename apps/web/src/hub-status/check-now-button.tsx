import { Button } from '@eng/ui';
import { useState } from 'react';

export function CheckNowButton({ check }: { check: () => Promise<unknown> }) {
  const [checking, setChecking] = useState(false);

  async function checkNow() {
    setChecking(true);
    try {
      await check();
    } finally {
      setChecking(false);
    }
  }

  return (
    <Button pending={checking} onClick={checkNow}>
      Check now
    </Button>
  );
}
