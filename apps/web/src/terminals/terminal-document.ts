import type { Terminal } from '@xterm/xterm';

// xterm.js writes its rules into `<style>` elements and colours into `style` attributes, and the
// hub's content policy refuses both. Here the same text goes through the style sheet and style
// objects of the browser, which the policy allows.

/** The page's document, as xterm's `documentOverride`. */
export function documentForTerminal(): Document {
  return new Proxy(document, {
    get(target, name) {
      if (name === 'createElement') return createElement;
      const value: unknown = Reflect.get(target, name, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * xterm 6.0 makes the styles of its scrollbar with the page's own document all the same, and later
 * each piece of text. So the page's own spans stay as those here, which does them no harm.
 */
export function openInPage(terminal: Terminal, box: HTMLElement): void {
  Object.defineProperty(document, 'createElement', { value: createElement, configurable: true });
  try {
    terminal.open(box);
  } finally {
    Object.defineProperty(document, 'createElement', { value: createOwn, configurable: true });
  }
}

function createOwn(tag: string, options?: ElementCreationOptions): HTMLElement {
  return tag === 'span'
    ? createElement(tag)
    : Document.prototype.createElement.call(document, tag, options);
}

function createElement(tag: string): HTMLElement {
  // The policy refuses even an empty `<style>`, so something else stands in for it.
  const element = Document.prototype.createElement.call(
    document,
    tag === 'style' ? 'template' : tag,
  );
  if (tag === 'style') {
    const sheet = new CSSStyleSheet();
    document.adoptedStyleSheets.push(sheet);
    Object.defineProperty(element, 'textContent', { set: (text) => sheet.replaceSync(text) });
    element.remove = () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((each) => each !== sheet);
      Element.prototype.remove.call(element);
    };
  }
  if (tag === 'span') {
    element.setAttribute = (name, value) => {
      if (name === 'style') element.style.cssText = value;
      else Element.prototype.setAttribute.call(element, name, value);
    };
  }
  return element;
}
