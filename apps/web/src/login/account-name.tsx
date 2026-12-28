/** The hub has no user names, but password managers need one to save a password under. */
export function AccountName() {
  return (
    <input type="text" name="username" value="eng-system" autoComplete="username" readOnly hidden />
  );
}
