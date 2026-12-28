import { ExternalLink } from '@eng/ui';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './markdown.module.css';

const plugins = [remarkGfm];

const components: Components = {
  a: ({ href = '', children }) => <ExternalLink href={href}>{children}</ExternalLink>,
  // The content policy refuses pictures from elsewhere.
  img: ({ src, alt }) => (
    <ExternalLink href={String(src ?? '')}>{alt ? `Picture: ${alt}` : 'Picture'}</ExternalLink>
  ),
  table: ({ children }) => (
    <div className={styles.table}>
      <table>{children}</table>
    </div>
  ),
};

/** Text by others. HTML in it is shown as text, and links that would run code are dropped. */
export function Markdown({ children }: { children: string }) {
  return (
    <div className={styles.markdown}>
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {children}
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
