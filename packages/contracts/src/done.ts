import { z } from 'zod';

/** The answer of a route that has nothing to say beyond having worked. */
export const doneSchema = z.object({ done: z.literal(true) });
