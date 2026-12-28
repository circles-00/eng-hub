/**
 * Finds the first Jira ticket key matching any of the project's configured `jiraKeys` in the
 * change title, source branch, or description.
 */
export function findTicketKey(
  jiraKeys: readonly string[],
  change: { title: string; sourceBranch: string; description?: string },
): string | null {
  if (jiraKeys.length === 0) return null;
  const escaped = jiraKeys
    .map((key) => key.trim().toUpperCase())
    .filter((key) => /^[A-Z][A-Z0-9_]{1,49}$/.test(key))
    .map((key) => key.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (escaped.length === 0) return null;
  const pattern = new RegExp(`(?<![A-Za-z0-9_])((?:${escaped.join('|')})-\\d+)(?!\\d)`, 'i');
  for (const source of [change.title, change.sourceBranch, change.description ?? '']) {
    const match = pattern.exec(source);
    if (match?.[1]) return match[1].toUpperCase();
  }
  return null;
}
