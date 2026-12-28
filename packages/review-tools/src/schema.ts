import { placeSchema, severitySchema, ticketCoverageSchema, verdictSchema } from '@eng/contracts';
import type { ReviewOutput } from '@eng/core';
import { z } from 'zod';

/** The JSON schema can't say everything, such as that a range ends after it starts. */
const usablePlaceSchema = z.union([
  placeSchema,
  z.object({ path: z.string().min(1) }).transform(({ path }) => ({ kind: 'file' as const, path })),
  z.unknown().transform(() => ({ kind: 'change' as const })),
]);
const detailSchema = z.string().nullable().catch(null);

const findingSchema = z.object({
  severity: severitySchema,
  place: usablePlaceSchema.prefault(null),
  text: z.string().trim().min(1).transform(withoutSeverity),
  explanation: detailSchema,
  evidence: detailSchema,
  suggestion: detailSchema,
  possibleDuplicateOf: detailSchema,
});

const outputSchema = z.object({
  summary: z.string().trim().min(1),
  verdict: verdictSchema,
  ticketCoverage: z.unknown().optional(),
  findings: z.array(z.unknown()),
});

/** Keeps what can be used, and counts the rest. Undefined when it is no review at all. */
export function readReviewOutput(
  output: unknown,
): Omit<ReviewOutput, 'sessionId' | 'model' | 'notGiven'> | undefined {
  const parsed = outputSchema.safeParse(output);
  if (!parsed.success) return undefined;
  const { summary, verdict } = parsed.data;
  const coverage = ticketCoverageSchema.nullish().safeParse(parsed.data.ticketCoverage);
  const findings = parsed.data.findings.flatMap((finding) => {
    const read = findingSchema.safeParse(finding);
    return read.success ? [read.data] : [];
  });
  const lost = parsed.data.findings.length - findings.length;
  return {
    summary,
    verdict,
    ticketCoverage: coverage.data ?? null,
    findings,
    unreadable: lost + (coverage.success ? 0 : 1),
  };
}

/** The hub puts the severity in front when it posts (RV-17). */
function withoutSeverity(text: string): string {
  return text.replace(/^\[(?:critical|not blocking|nits?)\]\s*/i, '').trim() || text;
}

/** Within what every tool takes. OpenAI's know no `oneOf`, and require every property. */
export const reviewOutputJsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'verdict', 'ticketCoverage', 'findings'],
  properties: {
    summary: {
      type: 'string',
      description: 'Short overall review summary in plain language.',
    },
    verdict: {
      type: 'string',
      enum: ['approve', 'request_changes', 'comment'],
    },
    ticketCoverage: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: ['ticketKey', 'ticketTitle', 'requirements'],
          properties: {
            ticketKey: { type: 'string' },
            ticketTitle: { type: 'string' },
            requirements: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['requirement', 'status', 'note'],
                properties: {
                  requirement: { type: 'string' },
                  status: {
                    type: 'string',
                    enum: ['met', 'partly_met', 'missing', 'not_verifiable'],
                  },
                  note: { type: 'string' },
                },
              },
            },
          },
        },
      ],
    },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'severity',
          'place',
          'text',
          'explanation',
          'evidence',
          'suggestion',
          'possibleDuplicateOf',
        ],
        properties: {
          severity: { type: 'string', enum: ['critical', 'not_blocking', 'nit'] },
          place: {
            anyOf: [
              {
                type: 'object',
                additionalProperties: false,
                required: ['kind'],
                properties: { kind: { type: 'string', const: 'change' } },
              },
              {
                type: 'object',
                additionalProperties: false,
                required: ['kind', 'path'],
                properties: { kind: { type: 'string', const: 'file' }, path: { type: 'string' } },
              },
              {
                type: 'object',
                additionalProperties: false,
                required: ['kind', 'path', 'side', 'start', 'end'],
                properties: {
                  kind: { type: 'string', const: 'lines' },
                  path: { type: 'string' },
                  side: { type: 'string', enum: ['old', 'new'] },
                  start: { type: 'integer', minimum: 1 },
                  end: { type: 'integer', minimum: 1 },
                },
              },
            ],
          },
          text: {
            type: 'string',
            description: 'One short sentence for the finding, without severity prefixes.',
          },
          explanation: { type: ['string', 'null'] },
          evidence: { type: ['string', 'null'] },
          suggestion: { type: ['string', 'null'] },
          possibleDuplicateOf: { type: ['string', 'null'] },
        },
      },
    },
  },
} as const;
