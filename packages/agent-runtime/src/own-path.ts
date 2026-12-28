/**
 * Lines for a script that take over the path of the user's own shell, because agents need the
 * same programs as the user. A shell that asks something at its start is not waited for.
 */
export const ownPath = `
list=$(mktemp) || exit 1
"\${SHELL:-/bin/sh}" -lic env </dev/null >"$list" 2>/dev/null &
shell=$! waited=0
while kill -0 "$shell" 2>/dev/null && [ "$waited" -lt 50 ]; do sleep 0.1; waited=$((waited + 1)); done
kill -9 "$shell" 2>/dev/null
own_path=$(sed -n 's/^PATH=//p' "$list" | tail -n 1)
rm -f "$list"
PATH=\${own_path:+$own_path:}$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin
export PATH
`;
