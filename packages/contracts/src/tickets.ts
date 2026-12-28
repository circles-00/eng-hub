import { z } from 'zod';

export const ticketKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,49}-\d{1,10}$/, 'A ticket key looks like WEB-123.');
