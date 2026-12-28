/** What a machine needs so that agents keep running on it. Decision 0018 was made with 0.1.22. */
export const agentProgram = {
  program: 'herdr-core',
  oldestVersion: '0.1.22',
  install: 'curl -fsSL https://releases.herdr.dev/core/install.sh | sh',
  update: 'herdr-core update',
};
