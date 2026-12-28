import { ExternalLink } from '@eng/ui';
import styles from './day.module.css';
import { splitLinks } from './split-links';

interface SafeTextProps {
  text: string;
  empty?: string;
}

type Block =
  | { kind: 'code'; content: string }
  | { kind: 'heading'; content: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'paragraph'; content: string };

/**
 * Renders untrusted ticket descriptions and comments strictly as React text nodes.
 * Never parses or injects HTML, preventing XSS from Jira content.
 */
export function SafeText({ text, empty }: SafeTextProps) {
  const trimmed = text.trim();
  if (!trimmed) {
    return empty ? <p className={styles.muted}>{empty}</p> : null;
  }

  const blocks = splitBlocks(trimmed);
  return (
    <div className={styles.proseStack}>
      {blocks.map((block, index) => {
        const key = `${block.kind}-${index}`;
        if (block.kind === 'code') {
          return (
            <pre key={key} className={styles.codeBlock}>
              <code>{block.content}</code>
            </pre>
          );
        }
        if (block.kind === 'heading') {
          return (
            <h3 key={key} className={styles.proseHeading}>
              <LinkedText text={block.content} />
            </h3>
          );
        }
        if (block.kind === 'list') {
          return (
            <ul key={key} className={styles.proseList}>
              {block.items.map((item, itemIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static split lines of a rendered text block.
                <li key={itemIndex}>
                  <LinkedText text={item} />
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={key} className={styles.prose}>
            <LinkedText text={block.content} />
          </p>
        );
      })}
    </div>
  );
}

function LinkedText({ text }: { text: string }) {
  return splitLinks(text).map((part, index) =>
    part.isLink ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text never change places.
      <ExternalLink key={index} href={part.text}>
        {part.text}
      </ExternalLink>
    ) : (
      part.text
    ),
  );
}

function splitBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.split(/\r?\n/);
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim().startsWith('```')) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[index] ?? '');
        index += 1;
      }
      index += 1;
      blocks.push({ kind: 'code', content: codeLines.join('\n') });
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    const headingMatch = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (headingMatch?.[1]) {
      blocks.push({ kind: 'heading', content: headingMatch[1] });
      index += 1;
      continue;
    }

    if (/^(?:[-*]|\d+\.)\s+/.test(trimmed)) {
      const items: string[] = [];
      while (index < lines.length && /^(?:[-*]|\d+\.)\s+/.test((lines[index] ?? '').trim())) {
        items.push((lines[index] ?? '').trim().replace(/^(?:[-*]|\d+\.)\s+/, ''));
        index += 1;
      }
      blocks.push({ kind: 'list', items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      index < lines.length &&
      (lines[index] ?? '').trim() !== '' &&
      !(lines[index] ?? '').trim().startsWith('```') &&
      !/^#{1,6}\s+/.test((lines[index] ?? '').trim()) &&
      !/^(?:[-*]|\d+\.)\s+/.test((lines[index] ?? '').trim())
    ) {
      paragraphLines.push(lines[index] ?? '');
      index += 1;
    }
    blocks.push({ kind: 'paragraph', content: paragraphLines.join('\n') });
  }

  return blocks;
}
