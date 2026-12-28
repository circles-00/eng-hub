// Converts Atlassian Document Format (ADF) to plain readable text/Markdown without raw HTML.
// Output is treated as untrusted text and rendered safely without HTML interpolation.

interface AdfMark {
  type?: unknown;
  attrs?: Record<string, unknown> | undefined;
}

interface AdfNode {
  type?: unknown;
  text?: unknown;
  attrs?: Record<string, unknown> | undefined;
  marks?: unknown;
  content?: unknown;
}

function asNode(value: unknown): AdfNode | null {
  return typeof value === 'object' && value !== null ? (value as AdfNode) : null;
}

function childNodes(node: AdfNode): AdfNode[] {
  if (!Array.isArray(node.content)) return [];
  return node.content.map(asNode).filter((child): child is AdfNode => child !== null);
}

function readAttrString(node: AdfNode, key: string): string {
  const value = node.attrs?.[key];
  return typeof value === 'string' ? value : '';
}

function formatTextMarks(text: string, rawMarks: unknown): string {
  if (!Array.isArray(rawMarks)) return text;
  let result = text;
  for (const item of rawMarks) {
    const mark = asNode(item) as AdfMark | null;
    if (!mark || typeof mark.type !== 'string') continue;
    if (mark.type === 'code') {
      result = `\`${result}\``;
    } else if (mark.type === 'link') {
      const href = typeof mark.attrs?.href === 'string' ? mark.attrs.href : '';
      if (href && /^https?:\/\//i.test(href) && href !== result) {
        result = `${result} (${href})`;
      }
    }
  }
  return result;
}

function renderInline(nodes: AdfNode[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return typeof node.text === 'string' ? formatTextMarks(node.text, node.marks) : '';
        case 'hardBreak':
          return '\n';
        case 'mention': {
          const text = readAttrString(node, 'text') || readAttrString(node, 'displayName');
          return text ? (text.startsWith('@') ? text : `@${text}`) : '';
        }
        case 'inlineCard':
          return readAttrString(node, 'url');
        case 'emoji':
          return readAttrString(node, 'shortName');
        case 'status':
          return `[${readAttrString(node, 'text')}]`;
        default:
          return renderInline(childNodes(node));
      }
    })
    .join('');
}

function renderBlocks(nodes: AdfNode[], indent = ''): string[] {
  const blocks: string[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case 'paragraph': {
        const text = renderInline(childNodes(node)).trimEnd();
        if (text) blocks.push(indent ? `${indent}${text}` : text);
        break;
      }
      case 'heading': {
        const level =
          typeof node.attrs?.level === 'number' ? Math.min(6, Math.max(1, node.attrs.level)) : 2;
        const text = renderInline(childNodes(node)).trim();
        if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
        break;
      }
      case 'bulletList': {
        const items = childNodes(node)
          .map((item) => renderListItem(item, `${indent}- `))
          .filter(Boolean);
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'orderedList': {
        const items = childNodes(node)
          .map((item, index) => renderListItem(item, `${indent}${index + 1}. `))
          .filter(Boolean);
        if (items.length > 0) blocks.push(items.join('\n'));
        break;
      }
      case 'codeBlock': {
        const lang = readAttrString(node, 'language');
        const code = renderInline(childNodes(node));
        blocks.push(`\`\`\`${lang}\n${code}\n\`\`\``);
        break;
      }
      case 'blockquote': {
        const inner = renderBlocks(childNodes(node)).join('\n\n');
        if (inner) {
          blocks.push(
            inner
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n'),
          );
        }
        break;
      }
      case 'rule':
        blocks.push('---');
        break;
      case 'panel': {
        const inner = renderBlocks(childNodes(node), indent).join('\n\n');
        if (inner) blocks.push(inner);
        break;
      }
      case 'table': {
        const rows = childNodes(node).map((row) =>
          childNodes(row)
            .map((cell) => renderBlocks(childNodes(cell)).join(' ').replace(/\n+/g, ' '))
            .join(' | '),
        );
        if (rows.length > 0) blocks.push(rows.join('\n'));
        break;
      }
      case 'mediaSingle':
      case 'mediaGroup':
      case 'media':
        blocks.push('[attachment]');
        break;
      default: {
        const children = childNodes(node);
        if (children.length > 0) {
          blocks.push(...renderBlocks(children, indent));
        } else if (typeof node.text === 'string' && node.text.trim()) {
          blocks.push(node.text.trim());
        }
      }
    }
  }
  return blocks;
}

function renderListItem(item: AdfNode, prefix: string): string {
  const parts = renderBlocks(childNodes(item));
  if (parts.length === 0) return '';
  const [first, ...rest] = parts;
  const pad = ' '.repeat(prefix.length);
  return [`${prefix}${first}`, ...rest.map((part) => `${pad}${part}`)].join('\n');
}

/** Converts a Jira Cloud ADF document (or plain text / null) into safe plain text. */
export function adfToText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  const root = asNode(value);
  if (!root) return '';
  if (root.type === 'doc') return renderBlocks(childNodes(root)).join('\n\n').trim();
  return renderBlocks([root]).join('\n\n').trim();
}

/** Converts plain text into a valid Jira Cloud ADF document. */
export function textToAdf(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const paragraphs = trimmed ? trimmed.split(/\r?\n\r?\n/) : [];
  return {
    type: 'doc',
    version: 1,
    content:
      paragraphs.length === 0
        ? []
        : paragraphs.map((paragraph) => ({
            type: 'paragraph',
            content: paragraph
              .split(/\r?\n/)
              .flatMap((line, index, all) => [
                ...(line ? [{ type: 'text', text: line }] : []),
                ...(index < all.length - 1 ? [{ type: 'hardBreak' }] : []),
              ]),
          })),
  };
}

/** Formats an ISO timestamp for Jira REST API v3 worklogs (`yyyy-MM-ddTHH:mm:ss.SSS+0000`). */
export function formatJiraTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid timestamp');
  return date.toISOString().replace('Z', '+0000');
}

/** Normalises a Jira timestamp (`+0000` or `+0200` or `Z`) to ISO 8601 UTC (`Z`). */
export function normalizeJiraTimestamp(raw: string): string {
  const fixed = raw.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const date = new Date(fixed);
  if (Number.isNaN(date.getTime())) return new Date(0).toISOString();
  return date.toISOString();
}
