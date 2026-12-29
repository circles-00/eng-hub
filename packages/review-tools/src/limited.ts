/**
 * For scripts that start programs of the user's, which may hang.
 *
 * `limited <file> <seconds> <command...>` runs a command, writes what it prints to the file (and its
 * errors to `<file>.err`), and answers 124 when it took too long. Everything the command started is
 * then ended with it: what is still below it, and with `setsid` also what it left behind.
 */
export const limited = `
own_session=$(command -v setsid)
end_with_children() {
  for child in $(ps -A -o pid= -o ppid= | awk -v parent="$1" '$2 == parent { print $1 }'); do
    end_with_children "$child"
  done
  kill -9 "$1" 2>/dev/null
}
limited() {
  limited_file=$1 tenths=$(($2 * 10))
  shift 2
  $own_session "$@" >"$limited_file" 2>"$limited_file.err" </dev/null &
  limited_pid=$!
  while kill -0 "$limited_pid" 2>/dev/null; do
    if [ "$tenths" -le 0 ]; then
      end_with_children "$limited_pid"
      [ -n "$own_session" ] && kill -9 -- "-$limited_pid" 2>/dev/null
      wait "$limited_pid" 2>/dev/null
      return 124
    fi
    sleep 0.1
    tenths=$((tenths - 1))
  done
  wait "$limited_pid"
}
`;

/** Adds the path of the user's own shell, whose startup files may set it. */
export const addShellPath = `
shell_list=$(mktemp) && {
  limited "$shell_list" 3 "\${SHELL:-/bin/sh}" -lic env
  shell_path=$(sed -n 's/^PATH=//p' "$shell_list" | tail -n 1)
  rm -f "$shell_list" "$shell_list.err"
  PATH=\${shell_path:+$shell_path:}$PATH
  export PATH
}
`;

/** Only in the user's real home, since the startup files of another one are not theirs. */
export const loadUserShellPath = `${limited}
real_home=$(eval "printf '%s' ~$(id -un)")
if [ "$HOME" -ef "$real_home" ]; then ${addShellPath} fi
`;
