import type { ApiError } from '@eng/contracts';

/** What a client is told about any unexpected failure. The details go to the log. */
export const internalError: ApiError = {
  error: { code: 'internal', message: 'The hub failed to handle this request.' },
};
