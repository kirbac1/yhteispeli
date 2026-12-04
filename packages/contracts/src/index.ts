// The API's request and response shapes, shared by the API (which parses requests with
// them), the web app (which types its calls with them) and the OpenAPI document.
import { z } from 'zod';

export const orgKind = z.enum(['supplier', 'store', 'chain']);
export const campaignStatus = z.enum(['draft', 'proposed', 'confirmed', 'cancelled']);
export const participationStatus = z.enum(['invited', 'accepted', 'declined']);
export const display = z.enum(['shelf', 'end_cap', 'floor_stand']);
const isoDate = z.iso.date();

// Roles: one per person per organization. The API enforces these permissions; the web
// app reads them from /me only to hide what a person cannot do.
export const role = z.enum(['admin', 'key_account', 'viewer', 'retailer', 'manager', 'staff', 'category_manager']);
export const permission = z.enum([
  'campaigns:read',
  'campaigns:write',
  'replies:write',
  'products:read',
  'stores:read',
  'overview:read',
  'members:manage',
]);
export type Role = z.infer<typeof role>;
export type Permission = z.infer<typeof permission>;

export const roles: Record<'supplier' | 'store' | 'chain', Partial<Record<Role, Permission[]>>> = {
  supplier: {
    admin: ['campaigns:read', 'campaigns:write', 'products:read', 'stores:read', 'members:manage'],
    key_account: ['campaigns:read', 'campaigns:write', 'products:read', 'stores:read'],
    viewer: ['campaigns:read', 'products:read'],
  },
  // Each store is the retailer's own business, so the retailer decides who may do what there.
  store: {
    retailer: ['campaigns:read', 'replies:write', 'members:manage'],
    manager: ['campaigns:read', 'replies:write'],
    staff: ['campaigns:read'],
  },
  chain: {
    admin: ['campaigns:read', 'overview:read', 'stores:read', 'members:manage'],
    category_manager: ['campaigns:read', 'overview:read', 'stores:read'],
  },
};

// The two languages of the apps. The API answers in the one the request's
// Accept-Language asks for, English when it asks for neither.
export const langs = ['fi', 'en'] as const;
export type Lang = (typeof langs)[number];

export const roleLabels: Record<Lang, Record<Role, string>> = {
  en: {
    admin: 'Admin',
    key_account: 'Key account manager',
    viewer: 'Viewer',
    retailer: 'Retailer (kauppias)',
    manager: 'Store manager',
    staff: 'Staff',
    category_manager: 'Category manager',
  },
  fi: {
    admin: 'Pääkäyttäjä',
    key_account: 'Avainasiakaspäällikkö',
    viewer: 'Katselija',
    retailer: 'Kauppias',
    manager: 'Myymäläpäällikkö',
    staff: 'Työntekijä',
    category_manager: 'Kategoriapäällikkö',
  },
};

export const permissionTexts: Record<Lang, Record<Permission, string>> = {
  en: {
    'campaigns:read': 'see campaigns',
    'campaigns:write': 'create or change campaigns',
    'replies:write': 'reply for the store',
    'products:read': 'see the product catalog',
    'stores:read': 'see the list of stores',
    'overview:read': 'see the chain overview',
    'members:manage': 'manage people and roles',
  },
  fi: {
    'campaigns:read': 'nähdä kampanjat',
    'campaigns:write': 'luoda ja muuttaa kampanjoita',
    'replies:write': 'vastata kaupan puolesta',
    'products:read': 'nähdä tuoteluetteloa',
    'stores:read': 'nähdä kauppojen listaa',
    'overview:read': 'nähdä ketjun yhteenvetoa',
    'members:manage': 'hallita henkilöitä ja rooleja',
  },
};

export const roleLabel = roleLabels.en;
export const permissionText = permissionTexts.en;
const cents = z.int().min(0).max(100_000_000);

// Requests

export const createCampaignBody = z.object({
  title: z.string().trim().min(3).max(120),
  startsOn: isoDate,
  endsOn: isoDate,
  replyBy: isoDate,
  products: z
    .array(
      z.object({
        productId: z.uuid(),
        promoPriceCents: cents.min(1),
        supportCentsPerUnit: cents,
      }),
    )
    .min(1)
    .max(50),
});

export const proposeBody = z.object({
  storeIds: z.array(z.uuid()).min(1).max(5000),
});

export const replyBody = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('accepted'),
    display,
    lines: z
      .array(z.object({ productId: z.uuid(), plannedUnits: z.int().min(1).max(100_000) }))
      .min(1),
  }),
  z.object({ status: z.literal('declined') }),
]);

export const devTokenBody = z.object({ userId: z.uuid() });

export const putMemberBody = z.object({
  email: z.email().transform((e) => e.toLowerCase()),
  role,
  categories: z.array(z.string().trim().min(1)).min(1).nullable().optional(),
});

// Responses

export const organization = z.object({
  id: z.uuid(),
  kind: orgKind,
  name: z.string(),
  region: z.string().nullable(),
});

export const membership = z.object({
  organization,
  role,
  categories: z.array(z.string()).nullable(),
  permissions: z.array(permission),
});

export const me = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  memberships: z.array(membership),
});

export const member = z.object({
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  role,
  categories: z.array(z.string()).nullable(),
});

export const members = z.object({
  organization,
  members: z.array(member),
  roles: z.array(role),
  categories: z.array(z.string()),
});

export const product = z.object({
  id: z.uuid(),
  gtin: z.string(),
  name: z.string(),
  category: z.string(),
  listPriceCents: z.int(),
});

export const store = z.object({ id: z.uuid(), name: z.string(), region: z.string() });

// Counts and totals cover only what the caller may see: a store sees its own reply,
// never other stores' plans, because each store is its own business. The one exception is
// reach: how many stores were invited and how many joined, never which ones or how much.
export const campaignSummary = z.object({
  id: z.uuid(),
  title: z.string(),
  status: campaignStatus,
  startsOn: isoDate,
  endsOn: isoDate,
  replyBy: isoDate,
  supplier: z.object({ id: z.uuid(), name: z.string() }),
  replies: z.object({ awaiting: z.int(), accepted: z.int(), declined: z.int() }),
  plannedUnits: z.int(),
  supportCents: z.int(),
  // What the campaign offers every invited store, so a store can weigh it from the list.
  offer: z.object({
    productCount: z.int(),
    categories: z.array(z.string()),
    maxSupportCentsPerUnit: z.int(),
  }),
  // Where it was offered and how it is landing: the regions of the invited stores, how many
  // were invited and how many joined. "Most popular" sorts by joined.
  reach: z.object({
    regions: z.array(z.string()),
    stores: z.int(),
    joined: z.int(),
  }),
});

// GET /campaigns query. At chain scale (about 1,000 stores, tens of thousands of suppliers) lists
// are searched, filtered and paged on the server; the total comes back in X-Total-Count.
// open: replies still open; awaiting / replied: open, and the reply is (not) yet in (for a store,
// its own); closed: confirmed, cancelled, or past the reply-by day; joined: at least one store
// accepted (for a store: it did), open or not.
export const campaignListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(40).optional(),
  region: z.string().trim().max(60).optional(),
  state: z.enum(['open', 'awaiting', 'replied', 'closed', 'joined']).optional(),
  sort: z.enum(['newest', 'replyBy', 'popular']).default('newest'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export const participation = z.object({
  storeId: z.uuid(),
  storeName: z.string(),
  region: z.string(),
  status: participationStatus,
  display: display.nullable(),
  version: z.int(),
  respondedAt: z.string().nullable(),
  lines: z.array(z.object({ productId: z.uuid(), plannedUnits: z.int() })),
});

export const campaignDetail = campaignSummary.extend({
  replyOpen: z.boolean(),
  products: z.array(
    product.extend({ promoPriceCents: z.int(), supportCentsPerUnit: z.int() }),
  ),
  participations: z.array(participation),
});

// GET /stats, for a store: how reliably it replies. It rewards replying in time, never volume:
// nothing here grows with how many units a store plans, except the support it has won.
export const storeStats = z.object({
  // Replies sent, and how many of those came at least 2 days before the reply-by day.
  replied: z.int(),
  early: z.int(),
  // Invitations whose reply window closed without a reply.
  missed: z.int(),
  // Replies in a row, newest first, among invitations that were replied to or have closed.
  streak: z.int(),
  bestStreak: z.int(),
  // Still to reply to, and how many of those are due within 7 days.
  awaiting: z.int(),
  dueThisWeek: z.int(),
  // Supplier support from the campaigns the store joined and that were not cancelled.
  supportCents: z.int(),
});

export const overview = z.object({
  campaigns: z.array(campaignSummary),
  totals: z.object({
    campaigns: z.int(),
    awaiting: z.int(),
    accepted: z.int(),
    declined: z.int(),
    plannedUnits: z.int(),
    supportCents: z.int(),
  }),
  // The regions the chain's stores are in, for filtering the campaign list.
  regions: z.array(z.string()),
});

export const devUser = z.object({
  userId: z.uuid(),
  userName: z.string(),
  organizationId: z.uuid(),
  organization: z.string(),
  role,
  region: z.string().nullable(),
});

// At chain scale there are tens of thousands of people, so the list is searched on the server:
// up to `limit` per kind, and how many matched in all.
export const devUsers = z.object({
  supplier: z.array(devUser),
  store: z.array(devUser),
  chain: z.array(devUser),
  matches: z.object({ supplier: z.int(), store: z.int(), chain: z.int() }),
});

export const devUsersQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const apiError = z.object({
  error: z.string(),
  message: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

// Integration contracts (versioned events published via the transactional outbox to Azure Service Bus)

export const CAMPAIGN_CONFIRMED_EVENT = 'campaign.confirmed.v1' as const;

export const campaignConfirmedEvent = z.object({
  version: z.literal(1),
  eventType: z.literal(CAMPAIGN_CONFIRMED_EVENT),
  campaignId: z.uuid(),
  title: z.string(),
  supplierId: z.uuid(),
  supplierName: z.string(),
  startsOn: isoDate,
  endsOn: isoDate,
  confirmedAt: z.string(),
  confirmedBy: z.uuid(),
  orders: z
    .array(
      z.object({
        storeId: z.uuid(),
        storeName: z.string(),
        region: z.string(),
        display,
        lines: z
          .array(
            z.object({
              productId: z.uuid(),
              gtin: z.string(),
              productName: z.string(),
              plannedUnits: z.int().min(1),
              promoPriceCents: cents.min(1),
              supportCentsPerUnit: cents,
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});

// GET /system: how the running service is doing, as chain-wide counts only. No names, ids or
// figures of any one organization, so it can be shown without signing in.
export const systemStatus = z.object({
  // degraded: the database answers, but the outbox is behind or messages wait in the dead letters.
  status: z.enum(['ok', 'degraded', 'down']),
  checkedAt: z.string(),
  database: z.object({ ok: z.boolean(), latencyMs: z.number() }),
  auth: z.enum(['entra', 'demo', 'entra+demo']),
  tracing: z.enum(['application-insights', 'otlp', 'off']),
  outbox: z.object({
    // Written with a confirm and not yet on the bus.
    pending: z.int(),
    oldestPendingSeconds: z.int().nullable(),
    published: z.int(),
    // Gave up after the retries; needs a look.
    deadLettered: z.int(),
    lastPublishedAt: z.string().nullable(),
  }),
  ordering: z.object({
    dispatched: z.int(),
    failed: z.int(),
    // Messages the ordering consumer could not process and that are not replayed yet.
    openDeadLetters: z.int(),
  }),
  // What made the status degraded, in the request's language. Empty when ok.
  reasons: z.array(z.string()),
});

export const orderDispatchStatus = z.enum(['dispatched', 'failed']);

export const orderDispatch = z.object({
  campaignId: z.uuid(),
  storeId: z.uuid(),
  storeName: z.string(),
  region: z.string(),
  messageId: z.uuid(),
  status: orderDispatchStatus,
  externalOrderRef: z.string().nullable(),
  lineCount: z.int(),
  plannedUnits: z.int(),
  supportCents: z.int(),
  dispatchedAt: z.string(),
});

export type OrgKind = z.infer<typeof orgKind>;
export type CampaignStatus = z.infer<typeof campaignStatus>;
export type ParticipationStatus = z.infer<typeof participationStatus>;
export type Display = z.infer<typeof display>;
export type CreateCampaignBody = z.infer<typeof createCampaignBody>;
export type ProposeBody = z.infer<typeof proposeBody>;
export type ReplyBody = z.infer<typeof replyBody>;
export type Me = z.infer<typeof me>;
export type Membership = z.infer<typeof membership>;
export type Member = z.infer<typeof member>;
export type Members = z.infer<typeof members>;
export type PutMemberBody = z.infer<typeof putMemberBody>;
export type Product = z.infer<typeof product>;
export type Store = z.infer<typeof store>;
export type CampaignSummary = z.infer<typeof campaignSummary>;
export type CampaignListQuery = z.input<typeof campaignListQuery>;
export type Participation = z.infer<typeof participation>;
export type CampaignDetail = z.infer<typeof campaignDetail>;
export type Overview = z.infer<typeof overview>;
export type StoreStats = z.infer<typeof storeStats>;
export type SystemStatus = z.infer<typeof systemStatus>;
export type DevUsers = z.infer<typeof devUsers>;
export type ApiError = z.infer<typeof apiError>;
export type CampaignConfirmedEvent = z.infer<typeof campaignConfirmedEvent>;
export type OrderDispatchStatus = z.infer<typeof orderDispatchStatus>;
export type OrderDispatch = z.infer<typeof orderDispatch>;
