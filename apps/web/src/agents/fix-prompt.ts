export function buildFixPrompt({
  device,
  toolName,
  problem,
  commandHint,
}: {
  device: string;
  toolName: string;
  problem: string;
  commandHint?: string | null | undefined;
}): string {
  const lines = [
    `Diagnose and fix this issue on ${device}:`,
    '',
    `Tool or component: ${toolName}`,
    `Reported issue: ${problem}`,
    ...(commandHint ? [`Suggested command: ${commandHint}`] : []),
    '',
    'Guidelines:',
    '- Check the environment, PATH, installed version, and read-only sign-in status (`--version`, `login --status`, `command -v`, etc.). Never print tokens or secret files.',
    '- Explain concisely what caused the problem and apply the fix (asking first if an interactive sign-in or package install is required).',
    '- Verify that the tool works cleanly before finishing.',
  ];
  return lines.join('\n');
}
