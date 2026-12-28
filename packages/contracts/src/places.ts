import { z } from 'zod';

const pathSchema = z.string().min(1).max(4_096);
const lineSchema = z.int().min(1);

/** What a remark or comment is about. */
export const placeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('change') }),
  z.object({ kind: z.literal('file'), path: pathSchema }),
  z
    .object({
      kind: z.literal('lines'),
      path: pathSchema,
      /** `old` for lines the change removes, `new` for all others. */
      side: z.enum(['old', 'new']),
      start: lineSchema,
      end: lineSchema,
    })
    .refine(({ start, end }) => start <= end, 'The last line comes before the first.'),
]);

export type Place = z.infer<typeof placeSchema>;
