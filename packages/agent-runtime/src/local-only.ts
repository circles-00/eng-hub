// The command is read as JSON writes it: a quote has a backslash in front, and a line ends with \n.

/** Options of git itself, such as `-C folder`, with a value that can be in quotes. */
const options = String.raw`([[:space:]]+-[^[:space:]]+([[:space:]]+(\\"[^"]*\\"|'[^']*'|[^-[:space:]"'][^[:space:]"]*))?)*`;
const push = String.raw`(^|[^[:alnum:]_.-]|\\[nt])git${options}[[:space:]]+push([^[:alnum:]_-]|$)`;
/** Only where a command begins, as these are short enough to be part of a folder's name. */
const forges = String.raw`(["\`;&|(]|\\[nt])[[:space:]]*([^[:space:]"]*/)?(gh|glab)([[:space:]"\\]|$)`;

/**
 * Reads the whole command, as Claude's own rules don't see `git -C . push`. It errs on the side of
 * refusing: a text that names such a command is refused too, and so is what it can't read.
 */
const check = `
command=$(grep -Eo '"command" *: *"([^"\\\\]|\\\\.)*"') &&
  printf '%s' "$command" | { grep -Eq -- "$1"; [ $? = 1 ]; } && exit 0
echo 'This agent works on this machine only. Leave pushing, and all of GitHub and GitLab, to the user.' >&2
exit 2
`;

/** For agents that must not push: what each tool documents for refusing commands. */
export const localOnly = {
  claude: ['Bash(git push)', 'Bash(git push *)', 'Bash(gh *)', 'Bash(glab *)'],
  claudeHooks: {
    PreToolUse: [
      {
        matcher: 'Bash|Monitor',
        hooks: [
          {
            type: 'command',
            command: '/bin/sh',
            args: ['-c', check, 'sh', `${push}|${forges}`],
            timeout: 10,
            onFailure: 'block',
          },
        ],
      },
    ],
  },
  agy: ['command(git push)', 'command(regex:git -[Cc] .* push)', 'command(gh)', 'command(glab)'],
};
