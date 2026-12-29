/**
 * Copies on any address. False when the browser let neither way do it, and then `shown`, which has
 * the text on the page, is selected for the user to copy.
 */
export async function copyText(text: string, shown?: HTMLElement | null): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Browsers only offer that on https and localhost. The older way copies what is selected.
    const selected = shown ?? document.body.appendChild(document.createElement('span'));
    if (!shown) selected.textContent = '\u00a0';
    getSelection()?.selectAllChildren(selected);
    const isCopied = copySelection(text);
    if (isCopied || !shown) getSelection()?.removeAllRanges();
    if (!shown) selected.remove();
    return isCopied;
  }
}

/** Copies through the current selection, but puts exactly `text` on the clipboard. */
function copySelection(text: string): boolean {
  let written = false;
  function write(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    written = true;
  }
  document.addEventListener('copy', write, { capture: true, once: true });
  try {
    return document.execCommand('copy') && written;
  } catch {
    return false;
  } finally {
    document.removeEventListener('copy', write, { capture: true });
  }
}
