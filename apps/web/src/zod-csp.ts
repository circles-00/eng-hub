import { z } from 'zod';

// Zod compiles schemas with eval by default, which the hub's content policy refuses.
// It reads this when a schema is created, so main.tsx imports this file first.
z.config({ jitless: true });
