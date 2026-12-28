import { z } from 'zod';

/** A form with a new password that is typed twice, so that a typo doesn't lock the user out. */
export function repeated<Shape extends { password: z.ZodType<string> }>(shape: Shape) {
  return z
    .object({ ...shape, repeat: z.string() })
    .refine((values) => 'password' in values && values.password === values.repeat, {
      path: ['repeat'],
      message: 'This is not the same password.',
    });
}
