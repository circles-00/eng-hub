import {
  addPasskeyRoute,
  logInWithPasskeyRoute,
  passkeyCreationRoute,
  passkeyRequestRoute,
} from '@eng/contracts';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { callHub, HubError } from '../hub/call-hub';

// The hub asks for no extensions, so browsers have nothing to say about them.
const noExtensions = { type: 'public-key', clientExtensionResults: {} } as const;

export function useLogInWithPasskey() {
  return usePasskeyMutation('No passkey was used.', async () => {
    const optionsJSON = await callHub(passkeyRequestRoute, {});
    const answer = await startAuthentication({ optionsJSON });
    await callHub(logInWithPasskeyRoute, { body: { ...answer, ...noExtensions } });
  });
}

export function useAddPasskey() {
  return usePasskeyMutation('No passkey was added.', async () => {
    const optionsJSON = await callHub(passkeyCreationRoute, {});
    const answer = await startRegistration({ optionsJSON });
    await callHub(addPasskeyRoute, { body: { ...answer, ...noExtensions } });
  });
}

function usePasskeyMutation(cancelled: string, ask: () => Promise<void>) {
  const queryClient = useQueryClient();
  return useMutation<void, Error>({
    mutationFn: async () => {
      try {
        await ask();
      } catch (error) {
        throw error instanceof HubError ? error : new Error(explain(error, cancelled));
      }
    },
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

/** Browsers say little on purpose, and the same thing for cancelling and for running out of time. */
function explain(error: unknown, cancelled: string): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  if (cause instanceof Error && cause.name === 'InvalidStateError') {
    return 'This device already has a passkey for the hub.';
  }
  if (cause instanceof Error && cause.name === 'NotAllowedError') {
    return `${cancelled} It was cancelled or took too long.`;
  }
  return `${cancelled} This browser or device can't do it here.`;
}
