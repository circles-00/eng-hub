import { Button, Notice } from '@eng/ui';

/** Shown in place of a page that broke, or whose code could not be loaded. */
export function PageFailed() {
  return (
    <Notice
      kind="error"
      title="This page could not be shown"
      action={<Button onClick={() => window.location.reload()}>Reload the page</Button>}
    >
      The hub may be out of reach or may have been updated. What is saved is not affected.
    </Notice>
  );
}
