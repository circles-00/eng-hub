import { placeSchema, severitySchema, ticketCoverageSchema, verdictSchema } from '@eng/contracts';
import type { NewFinding } from '@eng/core';
import { z } from 'zod';

const findingSchema = z.object({
  severity: severitySchema,
  place: placeSchema,
  text: z.string().trim().min(1),
  explanation: z.string().nullable().optional().default(null),
  evidence: z.string().nullable().optional().default(null),
  suggestion: z.string().nullable().optional().default(null),
  possibleDuplicateOf: z.string().nullable().optional().default(null),
});

export const claudeReviewOutputSchema = z.object({
  summary: z.string().trim().min(1),
  verdict: verdictSchema,
  ticketCoverage: ticketCoverageSchema.nullable().optional().default(null),
  findings: z.array(findingSchema),
});

export type ClaudeReviewOutput = z.infer<typeof claudeReviewOutputSchema>;

/** Strips any severity prefix Claude may have echoed, since the hub adds it on post (RV-17). */
export function normaliseFindings(findings: ClaudeReviewOutput['findings']): NewFinding[] {
  return findings.map((finding) => ({
    ...finding,
    text:
      finding.text.replace(/^\[(?:critical|not blocking|nits?)\]\s*/i, '').trim() || finding.text,
  }));
}

/** JSON Schema passed to `claude -p --json-schema`. */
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
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                required: ['kind'],
                properties: { kind: { const: 'change' } },
              },
              {
                type: 'object',
                additionalProperties: false,
                required: ['kind', 'path'],
                properties: { kind: { const: 'file' }, path: { type: 'string' } },
              },
              {
                type: 'object',
                additionalProperties: false,
                required: ['kind', 'path', 'side', 'start', 'end'],
                properties: {
                  kind: { const: 'lines' },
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
