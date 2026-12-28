/** Why a machine did not do what it was asked. The words for the user are made in `core`. */
export type MachineProblem =
  /** Only Tailscale could tell where it is, and it is missing, stopped or signed out. */
  | 'no_network'
  /** No network of the hub has a device with this name. */
  | 'unknown_device'
  /** The name leads out of the user's own networks. */
  | 'not_private'
  /** It needs no SSH, because the hub runs there. */
  | 'this_computer'
  /** Kept as the hub's own computer, which it no longer is. */
  | 'not_this_computer'
  | 'no_answer'
  /** Its SSH server refuses every connection from the hub for a while, after too many of them. */
  | 'turned_away'
  /** The machine answers, and has no SSH server. */
  | 'ssh_off'
  /** Its host key is not the pinned one. */
  | 'identity_changed'
  /** The SSH server refuses the hub's key for this user. */
  | 'access_refused'
  | 'took_too_long'
  | 'too_much_output'
  | 'no_such_folder'
  /** A link stands where the hub keeps its own files. */
  | 'folder_is_link'
  /** The machine ran the hub's commands, and one failed or answered something unexpected. */
  | 'failed';

export type MachineResult<Value> =
  { ok: true; value: Value } | { ok: false; problem: MachineProblem };

/** What is needed to work on a machine. */
export interface MachineAccess {
  id: string;
  /**
   * Its name on Tailscale, or its name or address on the local network, such as `laptop.local`.
   * With a login, only the host key decides which device it is.
   */
  device: string;
  /** Null for the hub's own computer, where commands run directly. */
  login: { user: string; hostKey: string } | null;
}
