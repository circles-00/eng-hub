/** What a machine needs so that agents keep running on it. Decision 0003 was made with 0.9.5. */
export const agentProgram = {
  program: 'herdr',
  oldestVersion: '0.9.5',
  install: 'curl -fsSL https://herdr.dev/install.sh | sh',
  update: 'herdr update',
};
