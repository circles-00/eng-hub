import { ExternalLink } from '@eng/ui';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './markdown.module.css';
import { cleanMarkdown } from './markdown-text';

const plugins = [remarkGfm];

/** Names, keys and dates. They stay on one line in a table, and longer texts share the rest. */
const shortText = 24;

type Node = NonNullable<ExtraProps['node']>;

function lengthOf(node: Node | Node['children'][number]): number {
  if (node.type === 'text') return node.value.length;
  return 'children' in node ? node.children.reduce((sum, each) => sum + lengthOf(each), 0) : 0;
}

const cell = (node: Node | undefined) => (node && lengthOf(node) <= shortText) || undefined;

const components: Components = {
  a: ({ href = '', children }) => <ExternalLink href={href}>{children}</ExternalLink>,
  th: ({ node, children, style }) => (
    <th style={style} data-short={cell(node)}>
      {children}
    </th>
  ),
  td: ({ node, children, style }) => (
    <td style={style} data-short={cell(node)}>
      {children}
    </td>
  ),
  // The content policy refuses pictures from elsewhere.
  img: ({ src, alt }) => (
    <ExternalLink href={String(src ?? '')}>{alt ? `Picture: ${alt}` : 'Picture'}</ExternalLink>
  ),
  table: ({ children }) => (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it.
    <section className={styles.table} aria-label="Table" tabIndex={0}>
      <table>{children}</table>
    </section>
  ),
};

/**
 * Text by others. HTML in it is shown as text, and links that would run code are dropped. `wide`
 * takes all the width there is, and not only as much as is easy to read.
 */
export function Markdown({ children, wide }: { children: string; wide?: boolean }) {
  return (
    <div className={styles.markdown} data-wide={wide || undefined}>
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {cleanMarkdown(children)}
      </ReactMarkdown>
    </div>
  );
}

/** For one line inside a button or a title, where only `code` is worth showing as such. */
export function InlineCode({ children }: { children: string }) {
  return children.split(/`([^`]+)`/).map((part, index) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of a text have no other name.
    index % 2 === 1 ? <code key={index}>{part}</code> : part,
  );
}
