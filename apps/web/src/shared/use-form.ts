import { type SubmitEvent, useState } from 'react';
import type { z } from 'zod';

type Errors<Values> = Partial<Record<keyof Values & string, string>>;

/** Checks a form with the hub's own rules before sending it, and goes to the first mistake. */
export function useForm<Values>(schema: z.ZodType<Values>, onValid: (values: Values) => void) {
  const [errors, setErrors] = useState<Errors<Values>>({});

  function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const parsed = schema.safeParse(Object.fromEntries(new FormData(form)));
    if (parsed.success) {
      setErrors({});
      onValid(parsed.data);
      return;
    }
    const found: Record<string, string> = {};
    for (const { path, message } of parsed.error.issues) found[String(path[0])] ??= message;
    setErrors(found as Errors<Values>);
    const first = [...form.elements].find(
      (element) => element.getAttribute('name') && found[element.getAttribute('name') ?? ''],
    );
    if (first instanceof HTMLElement) first.focus();
  }

  return { errors, onSubmit };
}
