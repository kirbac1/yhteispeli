// The OpenAPI document, built from the same zod schemas the API parses requests with,
// so the document cannot describe a body the API would reject. A test checks that every
// registered route is listed here and every listed route exists.
import { z } from 'zod';
import * as c from '@yhteispeli/contracts';

interface Operation {
  method: 'get' | 'post' | 'put' | 'delete';
  path: string;
  summary: string;
  public?: boolean;
  anyOrganization?: boolean;
  dev?: boolean;
  body?: z.ZodType;
  query?: z.ZodObject;
  response?: z.ZodType;
  status?: number;
  headers?: { name: string; description: string }[];
}

const operations: Operation[] = [
  { method: 'get', path: '/health', summary: 'Is the API up and can it reach the database', public: true },
  { method: 'get', path: '/openapi.json', summary: 'This document', public: true },
  { method: 'get', path: '/system', summary: 'Service health: database latency, outbox lag, dead letters and order dispatches, as chain-wide counts', public: true, response: c.systemStatus },
  { method: 'get', path: '/me', summary: 'The signed-in person, their organizations, roles and permissions', anyOrganization: true, response: c.me },
  { method: 'get', path: '/products', summary: "The supplier's own products (supplier)", response: z.array(c.product) },
  { method: 'get', path: '/stores', summary: 'All stores, to choose whom to invite (supplier, chain)', response: z.array(c.store) },
  { method: 'get', path: '/campaigns', summary: 'Campaigns the caller may see, with reply counts, offer and reach: searched, filtered, sorted and paged (total in X-Total-Count)', query: c.campaignListQuery, response: z.array(c.campaignSummary) },
  { method: 'post', path: '/campaigns', summary: 'Create a draft campaign (supplier)', body: c.createCampaignBody, response: c.campaignDetail, status: 201 },
  { method: 'get', path: '/campaigns/{id}', summary: 'One campaign with products and replies', response: c.campaignDetail },
  { method: 'post', path: '/campaigns/{id}/propose', summary: 'Invite stores to a draft campaign (supplier)', body: c.proposeBody, response: c.campaignDetail },
  { method: 'post', path: '/campaigns/{id}/confirm', summary: 'Confirm with the stores that accepted (supplier)', response: c.campaignDetail },
  { method: 'post', path: '/campaigns/{id}/cancel', summary: 'Cancel a draft or proposed campaign (supplier)', response: c.campaignDetail },
  { method: 'get', path: '/campaigns/{id}/dispatches', summary: 'Order dispatches sent to ordering for a confirmed campaign (scoped by organization)', response: z.array(c.orderDispatch) },
  {
    method: 'put',
    path: '/campaigns/{id}/participations/{storeId}',
    summary: "Accept or decline for your store (store). Needs If-Match with the reply's version; returns the new version as ETag.",
    body: c.replyBody,
    response: c.participation,
    headers: [{ name: 'If-Match', description: 'The version you edited, for example "3"' }],
  },
  { method: 'get', path: '/stats', summary: "The store's reply record: replies, early replies, misses, streak and support won (store)", response: c.storeStats },
  { method: 'get', path: '/overview', summary: 'Proposed and confirmed campaigns with totals; category managers see their categories (chain)', response: c.overview },
  { method: 'get', path: '/members', summary: 'People and roles in your organization (members:manage)', response: c.members },
  { method: 'put', path: '/members', summary: 'Add a person by email or change their role (members:manage)', body: c.putMemberBody, response: c.member },
  { method: 'delete', path: '/members/{userId}', summary: 'Remove a person from your organization (members:manage)', status: 204 },
  { method: 'get', path: '/dev/users', summary: 'Seeded users to sign in as, searched by name, organization or region (local development only)', public: true, dev: true, query: c.devUsersQuery, response: c.devUsers },
  { method: 'post', path: '/dev/token', summary: 'A token for a seeded user (local development only)', public: true, dev: true, body: c.devTokenBody },
];

export const documentedRoutes = operations.map((op) => ({
  method: op.method.toUpperCase(),
  url: op.path.replace(/\{(\w+)\}/g, ':$1'),
  dev: op.dev ?? false,
}));

const json = (schema: z.ZodType) => ({ 'application/json': { schema: z.toJSONSchema(schema, { io: 'input' }) } });

export function openApiDocument(includeDev: boolean) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of operations) {
    if (op.dev && !includeDev) continue;
    const parameters = [
      ...[...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({
        name: m[1],
        in: 'path',
        required: true,
        schema: { type: 'string', format: 'uuid' },
      })),
      ...Object.entries(op.query ? (z.toJSONSchema(op.query, { io: 'input' }).properties ?? {}) : {}).map(([name, schema]) => ({
        name,
        in: 'query',
        required: false,
        schema,
      })),
      ...(op.headers ?? []).map((h) => ({ name: h.name, in: 'header', required: true, description: h.description, schema: { type: 'string' } })),
      ...(op.public || op.anyOrganization
        ? []
        : [{
            name: 'X-Organization-Id',
            in: 'header',
            required: false,
            description: 'The organization you act for. Needed only if you belong to several (see /me).',
            schema: { type: 'string', format: 'uuid' },
          }]),
    ];
    paths[op.path] ??= {};
    paths[op.path]![op.method] = {
      summary: op.summary,
      ...(op.public ? { security: [] } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(op.body ? { requestBody: { required: true, content: json(op.body) } } : {}),
      responses: {
        [op.status ?? 200]: { description: 'OK', ...(op.response ? { content: json(op.response) } : {}) },
        default: { description: 'Error', content: json(c.apiError) },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Yhteispeli API', version: '0.1.0' },
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    security: [{ bearer: [] }],
    paths,
  };
}
