// Made-up data for a fictional chain: no real stores, suppliers or products.
// GTINs use the 200-prefix range, which is reserved for in-store numbering and so
// never matches a real product.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { sql } from 'kysely';
import { createDb, type Database, type Db } from './db';
import { addDays, gtinCheckDigit, helsinkiDate } from './domain';
import type { Insertable } from 'kysely';
import type { Role } from '@yhteispeli/contracts';

export interface SeedOptions {
  suppliers: number;
  stores: number;
  today: string;
  demoCampaigns: boolean;
  seed?: number;
}

// Someone acting for an organization: what the tests and the sign-in stub act as.
export interface Actor {
  userId: string;
  orgId: string;
}

export interface SeededOrg extends Actor {
  name: string;
}

export interface SeedResult {
  // userId is the organization's admin, or the store's retailer.
  chain: SeededOrg;
  suppliers: (SeededOrg & { productIds: string[]; category: string })[];
  stores: (SeededOrg & { region: string })[];
  people: {
    categoryManager: Actor & { categories: string[] };
    supplierKeyAccount: Actor;
    supplierViewer: Actor;
    // A second person who can reply for the first store, for two people editing one reply.
    storeManager: Actor;
    storeStaff: Actor;
  };
}

const REGIONS: Record<string, string[]> = {
  Uusimaa: ['Helsinki', 'Espoo', 'Vantaa', 'Porvoo'],
  Pirkanmaa: ['Tampere', 'Nokia', 'Ylöjärvi'],
  'Varsinais-Suomi': ['Turku', 'Salo', 'Raisio'],
  'Pohjois-Pohjanmaa': ['Oulu', 'Raahe'],
  'Keski-Suomi': ['Jyväskylä', 'Jämsä'],
  'Pohjois-Savo': ['Kuopio', 'Iisalmi'],
};

const PREFIXES = ['Pohjolan', 'Järviseudun', 'Saariston', 'Tunturin', 'Lakeuden', 'Metsolan', 'Kallion', 'Rannikon', 'Laakson', 'Kuusiston'];

const CATEGORIES: Record<string, { category: string; items: [string, number][] }> = {
  Meijeri: { category: 'dairy', items: [['maito 1 l', 129], ['jogurtti 400 g', 189], ['rahka 250 g', 99], ['juusto 500 g', 649], ['voi 500 g', 489]] },
  Leipomo: { category: 'bakery', items: [['ruisleipä 500 g', 279], ['kauraleipä 400 g', 249], ['pulla 6 kpl', 399], ['karjalanpiirakka 10 kpl', 349], ['paahtoleipä 500 g', 219]] },
  Juomat: { category: 'drinks', items: [['appelsiinimehu 1 l', 239], ['kivennäisvesi 0,5 l', 119], ['omenamehu 1 l', 219], ['kahvi 500 g', 699], ['tee 20 pss', 299]] },
  Herkut: { category: 'snacks', items: [['sipsit 200 g', 299], ['suklaa 200 g', 349], ['keksit 300 g', 249], ['pähkinät 150 g', 399], ['lakritsi 250 g', 279]] },
  Pakasteet: { category: 'frozen', items: [['pizza 350 g', 399], ['jäätelö 1 l', 499], ['herneet 500 g', 189], ['lohifilee 400 g', 899], ['marjasekoitus 500 g', 449]] },
  Puutarha: { category: 'produce', items: [['tomaatti 500 g', 299], ['kurkku', 149], ['peruna 2 kg', 249], ['omena 1 kg', 299], ['salaatti', 199]] },
};

const FIRST_NAMES = ['Aino', 'Eero', 'Helmi', 'Juho', 'Kaisa', 'Lauri', 'Mira', 'Niko', 'Oona', 'Pekka', 'Riikka', 'Sami', 'Tiina', 'Ville', 'Elina', 'Antti'];
const LAST_NAMES = ['Virtanen', 'Korhonen', 'Mäkinen', 'Nieminen', 'Mäkelä', 'Hämäläinen', 'Laine', 'Heikkinen', 'Koskinen', 'Järvinen'];

// Small seeded generator so every run produces the same names and numbers.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function resetData(db: Db) {
  await sql`truncate dead_letter_messages, order_dispatches, processed_messages, outbox_events, audit_log, participation_lines, participations, campaign_products, campaigns, products, memberships, users, organizations restart identity cascade`.execute(db);
}

export async function seed(db: Db, options: SeedOptions): Promise<SeedResult> {
  const random = rng(options.seed ?? 42);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!;

  const orgs: Insertable<Database['organizations']>[] = [];
  const users: Insertable<Database['users']>[] = [];
  const memberships: Insertable<Database['memberships']>[] = [];
  const products: Insertable<Database['products']>[] = [];
  const emails = new Map<string, number>();

  // A made-up person, with a role in one organization. Emails use the reserved .test domain.
  const person = (orgId: string, role: Role, categories: string[] | null = null) => {
    const name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
    const base = name.toLowerCase().replaceAll('ä', 'a').replaceAll('ö', 'o').replace(' ', '.');
    const n = (emails.get(base) ?? 0) + 1;
    emails.set(base, n);
    const id = randomUUID();
    users.push({ id, name, email: `${base}${n > 1 ? n : ''}@example.test` });
    memberships.push({ user_id: id, organization_id: orgId, role, categories });
    return id;
  };

  const chainId = randomUUID();
  orgs.push({ id: chainId, kind: 'chain', name: 'Ruokapiste chain office', region: null });
  const chain = { orgId: chainId, userId: person(chainId, 'admin'), name: 'Ruokapiste chain office' };

  const combos = PREFIXES.flatMap((p) => Object.keys(CATEGORIES).map((s) => [p, s] as const));
  for (let i = combos.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [combos[i], combos[j]] = [combos[j]!, combos[i]!];
  }
  if (options.suppliers > combos.length) throw new Error(`At most ${combos.length} suppliers can be generated.`);

  let gtin = 1;
  // Alphabetical, so the supplier with the demo campaigns is the first one in the sign-in list.
  const chosen = combos.slice(0, options.suppliers).sort((a, b) => `${a[0]} ${a[1]}`.localeCompare(`${b[0]} ${b[1]}`, 'fi'));
  const suppliers = chosen.map(([prefix, kind]) => {
    const orgId = randomUUID();
    const name = `${prefix} ${kind}`;
    orgs.push({ id: orgId, kind: 'supplier', name, region: null });
    const supplier = { orgId, userId: person(orgId, 'admin'), name, category: CATEGORIES[kind]!.category, productIds: [] as string[] };
    for (const [item, price] of CATEGORIES[kind]!.items) {
      const first12 = `200${String(gtin++).padStart(9, '0')}`;
      const id = randomUUID();
      supplier.productIds.push(id);
      products.push({
        id,
        supplier_id: orgId,
        gtin: first12 + gtinCheckDigit(first12),
        name: `${prefix} ${item}`,
        category: supplier.category,
        list_price_cents: price,
      });
    }
    return supplier;
  });

  const towns = Object.entries(REGIONS).flatMap(([region, list]) => list.map((town) => ({ region, town })));
  const perTown = new Map<string, number>();
  const stores: SeedResult['stores'] = [];
  for (let i = 0; i < options.stores; i++) {
    const { region, town } = towns[i % towns.length]!;
    const n = (perTown.get(town) ?? 0) + 1;
    perTown.set(town, n);
    const orgId = randomUUID();
    const name = `Ruokapiste ${town} ${n}`;
    orgs.push({ id: orgId, kind: 'store', name, region });
    // The retailer of the third store also runs the fourth: one person, two stores.
    const previous = stores[2];
    let userId: string;
    if (i === 3 && previous) {
      userId = previous.userId;
      memberships.push({ user_id: userId, organization_id: orgId, role: 'retailer', categories: null });
    } else {
      userId = person(orgId, 'retailer');
    }
    stores.push({ orgId, userId, name, region });
  }

  const firstSupplier = suppliers[0];
  const firstStore = stores[0];
  if (!firstSupplier || !firstStore) throw new Error('Seeding needs at least one supplier and one store.');
  const categories = [firstSupplier.category];
  const people = {
    categoryManager: { userId: person(chainId, 'category_manager', categories), orgId: chainId, categories },
    supplierKeyAccount: { userId: person(firstSupplier.orgId, 'key_account'), orgId: firstSupplier.orgId },
    supplierViewer: { userId: person(firstSupplier.orgId, 'viewer'), orgId: firstSupplier.orgId },
    storeManager: { userId: person(firstStore.orgId, 'manager'), orgId: firstStore.orgId },
    storeStaff: { userId: person(firstStore.orgId, 'staff'), orgId: firstStore.orgId },
  };

  await db.transaction().execute(async (trx) => {
    await trx.insertInto('organizations').values(orgs).execute();
    await trx.insertInto('users').values(users).execute();
    await trx.insertInto('memberships').values(memberships).execute();
    if (products.length) await trx.insertInto('products').values(products).execute();
  });

  const result = { chain, suppliers, stores, people };
  if (options.demoCampaigns) await seedDemoCampaigns(db, result, options.today, random);
  return result;
}

// Three campaigns in different states, so every view has something to show.
async function seedDemoCampaigns(db: Db, data: SeedResult, today: string, random: () => number) {
  const [first, second] = data.suppliers;
  if (!first || !second) return;
  const regions = Object.keys(REGIONS);
  const prices = new Map(
    (await db.selectFrom('products').select(['id', 'list_price_cents']).execute()).map((p) => [p.id, p.list_price_cents]),
  );

  const plans: { supplier: (typeof data.suppliers)[number]; title: string; status: 'draft' | 'proposed' | 'confirmed'; replyBy: string; startsOn: string; days: number; regions: string[]; accept: number; decline: number }[] = [
    { supplier: first, title: `${first.name}: spring week`, status: 'proposed', replyBy: addDays(today, 5), startsOn: addDays(today, 12), days: 6, regions: regions.slice(0, 2), accept: 0.45, decline: 0.15 },
    { supplier: second, title: `${second.name}: weekend offer`, status: 'confirmed', replyBy: addDays(today, -10), startsOn: addDays(today, -3), days: 6, regions: regions.slice(2, 4), accept: 0.7, decline: 0.3 },
    { supplier: first, title: `${first.name}: midsummer`, status: 'draft', replyBy: addDays(today, 30), startsOn: addDays(today, 40), days: 5, regions: [], accept: 0, decline: 0 },
  ];

  for (const plan of plans) {
    const campaignId = randomUUID();
    const productIds = plan.supplier.productIds.slice(0, 3);
    const stores = data.stores.filter((s) => plan.regions.includes(s.region));
    await db.transaction().execute(async (trx) => {
      await trx.insertInto('campaigns').values({
        id: campaignId,
        supplier_id: plan.supplier.orgId,
        title: plan.title,
        starts_on: plan.startsOn,
        ends_on: addDays(plan.startsOn, plan.days),
        reply_by: plan.replyBy,
        status: plan.status,
      }).execute();
      await trx.insertInto('campaign_products').values(
        productIds.map((id) => {
          const list = prices.get(id)!;
          return {
            campaign_id: campaignId,
            product_id: id,
            promo_price_cents: Math.round((list * 0.8) / 5) * 5,
            support_cents_per_unit: Math.round(list * 0.15),
          };
        }),
      ).execute();
      if (!stores.length) return;
      const rows = stores.map((store) => {
        const roll = random();
        const status = roll < plan.accept ? 'accepted' : roll < plan.accept + plan.decline ? 'declined' : 'invited';
        return { store, status } as const;
      });
      await trx.insertInto('participations').values(
        rows.map(({ store, status }) => ({
          campaign_id: campaignId,
          store_id: store.orgId,
          status,
          display: status === 'accepted' ? (['shelf', 'end_cap', 'floor_stand'] as const)[Math.floor(random() * 3)]! : null,
          responded_at: status === 'invited' ? null : new Date(),
          responded_by: status === 'invited' ? null : store.userId,
        })),
      ).execute();
      const lines = rows
        .filter((r) => r.status === 'accepted')
        .flatMap(({ store }) =>
          productIds.map((productId) => ({
            campaign_id: campaignId,
            store_id: store.orgId,
            product_id: productId,
            planned_units: 12 * (1 + Math.floor(random() * 10)),
          })),
        );
      if (lines.length) await trx.insertInto('participation_lines').values(lines).execute();
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is not set. Run "npm run db:seed" from the repo root.');
    process.exit(1);
  }
  const db = createDb(url);
  try {
    await resetData(db);
    const result = await seed(db, { suppliers: 40, stores: 300, today: helsinkiDate(new Date()), demoCampaigns: true });
    console.log(`seeded 1 chain office, ${result.suppliers.length} suppliers, ${result.stores.length} stores, their people and 3 demo campaigns`);
  } catch (error) {
    console.error(`Seeding failed: ${(error as Error).message}`);
    console.error('Is Postgres running ("npm run db:up") and migrated ("npm run db:migrate")?');
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}
