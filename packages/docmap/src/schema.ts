import { z } from 'zod';

export const DOCS_PREFIX = 'https://www.mongodb.com/docs/v9.0/';

/** Pages outside the manual: these must NOT carry the /v9.0/ prefix. */
export const OUTSIDE_MANUAL_PREFIXES = [
  'https://www.mongodb.com/docs/community-platform-support/',
  'https://www.mongodb.com/docs/mongodb-versions/',
  'https://www.mongodb.com/docs/mongodb-shell/',
] as const;

const OUTSIDE_SEGMENTS = ['community-platform-support/', 'mongodb-versions/', 'mongodb-shell/'];
const DOCS_ORIGIN_PATH = 'https://www.mongodb.com/docs/';

const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

const kindSchema = z.enum(['official', 'extra', 'lab']);

export const docmapEntrySchema = z
  .object({
    id: z.string().regex(kebab, 'id must be kebab-case'),
    page: z.string().min(1),
    url: z.string().min(1).optional(),
    anchor: z.string().min(1).optional(),
    section: z.string().min(1),
    kind: kindSchema,
    exact: z.string().optional(),
    method: z
      .object({
        command: z.string().min(1),
        kind: kindSchema,
        source: z.string().min(1),
      })
      .optional(),
    notes: z.array(z.string().min(1)).optional(),
    last_verified: z
      .string()
      .regex(isoDate, 'last_verified must be YYYY-MM-DD')
      .refine((s) => {
        const d = new Date(`${s}T00:00:00Z`);
        return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
      }, 'last_verified is not a real date'),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.kind === 'official') {
      if (!entry.url) {
        ctx.addIssue({
          code: 'custom',
          path: ['url'],
          message: 'official entries must have a url',
        });
      }
      if (!entry.anchor) {
        ctx.addIssue({
          code: 'custom',
          path: ['anchor'],
          message: 'official entries must have an anchor',
        });
      }
    }

    if (entry.anchor?.startsWith('#')) {
      ctx.addIssue({
        code: 'custom',
        path: ['anchor'],
        message: 'anchor must not start with "#"',
      });
    }

    const url = entry.url;
    if (url === undefined) return;

    if (url.includes('?')) {
      ctx.addIssue({
        code: 'custom',
        path: ['url'],
        message: 'url must not contain a query string',
      });
    }
    if (url.includes('#')) {
      ctx.addIssue({
        code: 'custom',
        path: ['url'],
        message: 'url must not contain a fragment; put it in anchor',
      });
    }

    if (url.startsWith(DOCS_ORIGIN_PATH)) {
      const outside = OUTSIDE_MANUAL_PREFIXES.some((p) => url.startsWith(p));
      const inManual = url.startsWith(DOCS_PREFIX);
      if (!outside && !inManual) {
        ctx.addIssue({
          code: 'custom',
          path: ['url'],
          message: `mongodb.com/docs urls must start with ${DOCS_PREFIX}`,
        });
      }
      if (
        inManual &&
        OUTSIDE_SEGMENTS.some((seg) => url.slice(DOCS_PREFIX.length).startsWith(seg))
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['url'],
          message: 'pages outside the manual must not carry the /v9.0/ prefix',
        });
      }
    } else if (/^https?:\/\/(www\.)?mongodb\.com\/docs/.test(url)) {
      ctx.addIssue({
        code: 'custom',
        path: ['url'],
        message: `mongodb.com/docs urls must be https://www.mongodb.com/docs/...`,
      });
    }
  });

export type DocmapEntry = z.infer<typeof docmapEntrySchema>;
