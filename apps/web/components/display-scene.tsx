'use client';

// A store display (wall shelf, end cap or floor stand) drawn from the front, the way a
// planogram shows it, filled with the packs a store plans to take. Plain SVG: it renders on
// the server, needs no WebGL, and packs slide into place as the quantities are typed.
import { useId, useMemo, type ReactNode, type SVGProps } from 'react';
import type { Display } from '@yhteispeli/contracts';
import { useT } from '../lib/i18n';

export interface SceneProduct {
  id: string;
  category: string;
  units: number;
}

export interface Model {
  fixture: Display;
  products: SceneProduct[];
  sign?: { title: string; detail?: string };
}

// One pack on the display stands for this many units, so a busy store still fits.
export const UNITS_PER_PACK = 6;

export const PACK_COLORS = ['#ff6a00', '#2b59c3', '#1f8a5b', '#f3b500', '#8f3985', '#0ea5a4', '#d1495b'];

// Everything is measured in centimetres, x from the fixture's middle, y up from the floor.
type Kind = 'carton' | 'bottle' | 'loaf' | 'bag' | 'tray' | 'fruit';
interface Shape {
  kind: Kind;
  w: number;
  h: number;
  d: number;
}

// Pack sizes by category: milk cartons, bottles, loaves, snack bags, frozen boxes and fruit.
const SHAPES: Record<string, Shape> = {
  dairy: { kind: 'carton', w: 7.5, h: 19, d: 7.5 },
  drinks: { kind: 'bottle', w: 7, h: 24, d: 7 },
  bakery: { kind: 'loaf', w: 20, h: 9, d: 10 },
  snacks: { kind: 'bag', w: 13, h: 17, d: 5 },
  frozen: { kind: 'tray', w: 17, h: 4.5, d: 13 },
  produce: { kind: 'fruit', w: 8.5, h: 8.5, d: 8.5 },
};
const shapeOf = (category: string) => SHAPES[category] ?? SHAPES.dairy!;
const GAP = 0.8;

interface Surface {
  y: number;
  x0: number;
  x1: number;
  depth: number;
  clearance: number;
}

interface Fixture {
  kind: Display;
  width: number;
  height: number;
  surfaces: Surface[];
  sign: { x: number; y: number; w: number; h: number; color: string };
}

const SHELF = { width: 150, body: 175, levels: [10, 50, 90, 130], depth: 35 };
const END_CAP = { width: 95, body: 150, levels: [12, 47, 82, 117], depth: 48 };
const TIER = 30;
const STAND = [
  { w: 100, depth: 20, clearance: 27 },
  { w: 84, depth: 20, clearance: 27 },
  { w: 68, depth: 26, clearance: 36 },
];

function fixtureOf(kind: Display): Fixture {
  if (kind === 'floor_stand') {
    // Packs on a lower tier stay below the next tier's top, so every tier shows.
    const surfaces = STAND.map((t, i) => ({
      y: (i + 1) * TIER,
      x0: -t.w / 2 + 3,
      x1: t.w / 2 - 3,
      depth: t.depth,
      clearance: t.clearance,
    }));
    return {
      kind,
      width: 100,
      height: 172,
      surfaces,
      sign: { x: -42, y: 134, w: 84, h: 34, color: '#ff6a00' },
    };
  }
  const f = kind === 'end_cap' ? END_CAP : SHELF;
  // Room up to the next shelf, less the price rail that hangs under its front edge.
  const surfaces = f.levels.map((y, i) => ({
    y,
    x0: -f.width / 2 + 4,
    x1: f.width / 2 - 4,
    depth: f.depth,
    clearance: (f.levels[i + 1] ?? f.body) - y - 6,
  }));
  const sign =
    kind === 'end_cap'
      ? { x: -f.width / 2, y: f.body, w: f.width, h: 34, color: '#ff6a00' }
      : { x: -52, y: f.body, w: 104, h: 26, color: '#2a2a2a' };
  return { kind, width: f.width, height: sign.y + sign.h, surfaces, sign };
}

export function packCount(units: number) {
  return units > 0 ? Math.max(1, Math.round(units / UNITS_PER_PACK)) : 0;
}

interface Pack {
  key: string;
  product: number;
  surface: number;
  x: number;
  y: number;
  order: number;
}

export interface Layout {
  fixture: Fixture;
  packs: Pack[];
  // A shelf-edge label under each product's slot.
  tags: { product: number; x: number; y: number }[];
  // Packs on the display, and packs the units ask for: more wanted than shown means it is full.
  shown: number;
  wanted: number;
}

// Each product gets a slot on a surface (product i on surface i mod n). Its packs fill the
// front row, then stack (at most four high), then fill the rows behind, which the front view
// does not show.
export function layout(model: Model): Layout {
  const fixture = fixtureOf(model.fixture);
  const n = fixture.surfaces.length;
  const packs: Pack[] = [];
  const tags: Layout['tags'] = [];
  let shown = 0;
  let wanted = 0;

  fixture.surfaces.forEach((s, index) => {
    const here = model.products.map((product, i) => ({ product, i })).filter(({ i }) => i % n === index);
    const slot = (s.x1 - s.x0) / Math.max(1, here.length);
    here.forEach(({ product, i }, k) => {
      const shape = shapeOf(product.category);
      const want = packCount(product.units);
      const cols = Math.max(1, Math.floor((slot - GAP) / (shape.w + GAP)));
      const rows = Math.max(1, Math.floor(s.depth / (shape.d + GAP)));
      const layers = Math.max(1, Math.min(4, Math.floor(s.clearance / (shape.h + GAP))));
      const count = Math.min(want, cols * rows * layers);
      const front = Math.min(count, cols * layers);
      wanted += want;
      shown += count;
      tags.push({ product: i, x: s.x0 + (k + 0.5) * slot, y: s.y });

      const used = Math.min(cols, front);
      const left = s.x0 + k * slot + (slot - (used * (shape.w + GAP) - GAP)) / 2 + shape.w / 2;
      for (let m = 0; m < front; m++) {
        packs.push({
          key: `${product.id}-${m}`,
          product: i,
          surface: index,
          x: left + (m % cols) * (shape.w + GAP),
          y: s.y + Math.floor(m / cols) * (shape.h + GAP / 2),
          order: m,
        });
      }
    });
  });
  return { fixture, packs, tags, shown, wanted };
}

// --- Drawing ---------------------------------------------------------------------------

function darker(hex: string, by: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v * (1 - by)));
  return `rgb(${c.join(',')})`;
}

// A rectangle given by its bottom edge, in a group whose floor is y = 0 and up is negative.
function R({ x, y, w, h, ...rest }: { x: number; y: number; w: number; h: number } & SVGProps<SVGRectElement>) {
  return <rect x={x} y={-(y + h)} width={w} height={h} {...rest} />;
}

// One pack, standing on (0, 0), in its product's colour. The shading overlay gives it volume.
function PackArt({ shape, color, ids }: { shape: Shape; color: string; ids: { shade: string; round: string } }) {
  const { w, h } = shape;
  const shade = `url(#${ids.shade})`;
  switch (shape.kind) {
    case 'carton': {
      const body = `M ${-w / 2} 0 V ${-h + 3} L ${-w / 2 + 0.9} ${-h + 1} H ${w / 2 - 0.9} L ${w / 2} ${-h + 3} V 0 Z`;
      return (
        <>
          <path d={body} fill={color} />
          <rect x={-w / 2 + 0.9} y={-h} width={w - 1.8} height={1.2} rx={0.3} fill={darker(color, 0.25)} />
          <rect x={-w / 2} y={-h * 0.62} width={w} height={h * 0.3} fill="#fff" opacity={0.92} />
          <circle cx={0} cy={-h * 0.47} r={w * 0.17} fill={color} />
          <path d={body} fill={shade} />
        </>
      );
    }
    case 'bottle': {
      const body = `M ${-w / 2} -1 Q ${-w / 2} 0 ${-w / 2 + 1} 0 H ${w / 2 - 1} Q ${w / 2} 0 ${w / 2} -1 V -14 C ${w / 2} -17.5 1.3 -17 1.3 -20.5 V -22 H -1.3 V -20.5 C -1.3 -17 ${-w / 2} -17.5 ${-w / 2} -14 Z`;
      return (
        <>
          <path d={body} fill={color} />
          <rect x={-1.6} y={-h} width={3.2} height={2.4} rx={0.5} fill={darker(color, 0.45)} />
          <rect x={-w / 2} y={-12.5} width={w} height={6.5} fill="#fff" opacity={0.92} />
          <rect x={-w / 2 + 1.2} y={-10.4} width={w - 2.4} height={1.4} rx={0.4} fill={color} />
          <path d={body} fill={shade} />
        </>
      );
    }
    case 'loaf': {
      const body = `M ${-w / 2} -1 Q ${-w / 2} 0 ${-w / 2 + 1} 0 H ${w / 2 - 1} Q ${w / 2} 0 ${w / 2} -1 V ${-h * 0.55} C ${w / 2} ${-h * 1.08} ${-w / 2} ${-h * 1.08} ${-w / 2} ${-h * 0.55} Z`;
      return (
        <>
          <path d={body} fill={color} />
          {[-5, 0, 5].map((x) => (
            <path
              key={x}
              d={`M ${x - 1.6} ${-h * 0.62} Q ${x} ${-h * 0.92} ${x + 1.6} ${-h * 0.78}`}
              stroke="#fff"
              strokeOpacity={0.5}
              strokeWidth={0.7}
              fill="none"
              strokeLinecap="round"
            />
          ))}
          <rect x={-4} y={-3.9} width={8} height={2.4} rx={0.6} fill="#fff" opacity={0.92} />
          <path d={body} fill={shade} />
        </>
      );
    }
    case 'bag': {
      const c = 1.4;
      const body = `M ${-w / 2 + 0.4} ${-c} Q ${-w / 2 - 0.5} ${-h / 2} ${-w / 2 + 0.4} ${-h + c} H ${w / 2 - 0.4} Q ${w / 2 + 0.5} ${-h / 2} ${w / 2 - 0.4} ${-c} Z`;
      const teeth = (y0: number, y1: number) => {
        const steps = 10;
        const pts = Array.from({ length: steps + 1 }, (_, i) => `${-w / 2 + 0.4 + ((w - 0.8) * i) / steps},${i % 2 ? y1 : y0}`);
        return `${-w / 2 + 0.4},${y0} ${pts.join(' ')} ${w / 2 - 0.4},${y0}`;
      };
      return (
        <>
          <polygon points={teeth(-h + c, -h)} fill={darker(color, 0.2)} />
          <polygon points={teeth(-c, 0)} fill={darker(color, 0.2)} />
          <path d={body} fill={color} />
          <ellipse cx={0} cy={-h / 2} rx={w * 0.3} ry={h * 0.2} fill="#fff" opacity={0.92} />
          <ellipse cx={0} cy={-h / 2} rx={w * 0.13} ry={h * 0.07} fill={color} />
          <path d={body} fill={shade} />
        </>
      );
    }
    case 'tray':
      return (
        <>
          <rect x={-w / 2} y={-h} width={w} height={h} rx={0.5} fill={color} />
          <rect x={-w / 2 + 1.5} y={-h + 0.9} width={5.5} height={h - 1.8} rx={0.4} fill="#fff" opacity={0.92} />
          <rect x={-w / 2 + 0.5} y={-h} width={w - 1} height={0.6} fill="#fff" opacity={0.45} />
          <rect x={-w / 2} y={-h} width={w} height={h} rx={0.5} fill={shade} />
        </>
      );
    case 'fruit':
      return (
        <>
          <circle cx={0} cy={-w / 2} r={w / 2} fill={color} />
          <circle cx={0} cy={-w / 2} r={w / 2} fill={`url(#${ids.round})`} />
          <path d={`M 0 ${-w + 0.4} q 0.3 -1.2 1 -1.6`} stroke="#5b3a1e" strokeWidth={0.5} fill="none" strokeLinecap="round" />
          <ellipse cx={1.7} cy={-w - 0.6} rx={1.3} ry={0.55} fill="#3f8f3a" transform={`rotate(-25 1.7 ${-w - 0.6})`} />
        </>
      );
  }
}

// The campaign sign: the title shrunk to fit, the price or note under it.
function SignArt({ sign, text, clip }: { sign: Fixture['sign']; text: NonNullable<Model['sign']>; clip: string }) {
  const pad = sign.h * 0.24;
  const room = sign.w - pad * 2;
  const fit = (s: string, size: number) => Math.min(size, room / Math.max(1, s.length * 0.58));
  const titleSize = fit(text.title, sign.h * (text.detail ? 0.4 : 0.5));
  const top = -(sign.y + sign.h);
  return (
    <g clipPath={`url(#${clip})`}>
      <clipPath id={clip}>
        <rect x={sign.x} y={top} width={sign.w} height={sign.h} rx={1.6} />
      </clipPath>
      <rect x={sign.x} y={top} width={sign.w} height={sign.h} rx={1.6} fill={sign.color} />
      <circle cx={sign.x + sign.w - sign.h * 0.2} cy={top + sign.h * 0.12} r={sign.h * 0.62} fill="#fff" opacity={0.12} />
      <rect x={sign.x} y={top + sign.h - 1.4} width={sign.w} height={1.4} fill="#000" opacity={0.12} />
      <text x={sign.x + pad} y={top + sign.h * (text.detail ? 0.5 : 0.66)} fontSize={titleSize} fontWeight={800} fill="#fff">
        {text.title}
      </text>
      {text.detail && (
        <text
          x={sign.x + pad}
          y={top + sign.h * 0.82}
          fontSize={fit(text.detail, sign.h * 0.24)}
          fontWeight={600}
          fill="#fff"
          opacity={0.92}
        >
          {text.detail}
        </text>
      )}
    </g>
  );
}

function ShelfBody({ f, dark, ids }: { f: Fixture; dark: boolean; ids: string }) {
  const W = f.width;
  const body = f.kind === 'end_cap' ? END_CAP.body : SHELF.body;
  const base = f.surfaces[0]!.y;
  const frame = dark ? '#26292d' : '#c7ccd3';
  return (
    <>
      <R x={-W / 2} y={base} w={W} h={body - base} fill={dark ? '#3a3e44' : '#eceff2'} />
      {f.surfaces.map((s) => (
        <R key={s.y} x={-W / 2} y={s.y - 10} w={W} h={8} fill={`url(#${ids}-under)`} />
      ))}
      <R x={-W / 2} y={0} w={W} h={base} fill={frame} />
      <R x={-W / 2} y={0} w={W} h={2} fill="#000" opacity={0.12} />
      {f.surfaces.map((s) => (
        <R key={s.y} x={-W / 2 + 3} y={s.y - 2} w={W - 6} h={2} fill={dark ? '#e9ebee' : '#f8f9fa'} />
      ))}
    </>
  );
}

function ShelfFront({ f, dark, tags }: { f: Fixture; dark: boolean; tags: Layout['tags'] }) {
  const W = f.width;
  const body = f.kind === 'end_cap' ? END_CAP.body : SHELF.body;
  const frame = dark ? '#26292d' : '#c7ccd3';
  return (
    <>
      {f.surfaces.map((s) => (
        <R key={s.y} x={-W / 2 + 3} y={s.y - 5.5} w={W - 6} h={3.5} rx={0.6} fill="#ff6a00" />
      ))}
      {tags.map((t) => (
        <R key={t.product} x={t.x - 3.5} y={t.y - 5} w={7} h={2.6} rx={0.4} fill="#fff" />
      ))}
      <R x={-W / 2} y={0} w={3} h={body} fill={frame} />
      <R x={W / 2 - 3} y={0} w={3} h={body} fill={frame} />
      <R x={-W / 2} y={body - 3} w={W} h={3} fill={frame} />
    </>
  );
}

function Tier({ i, ids }: { i: number; ids: string }) {
  const w = STAND[i]!.w;
  return (
    <>
      <R x={-w / 2} y={i * TIER} w={w} h={TIER} rx={0.8} fill={`url(#${ids}-kraft)`} />
      <R x={-w / 2} y={(i + 1) * TIER - 1} w={w} h={1} fill="#ecd0aa" />
      <R x={-w / 2} y={(i + 1) * TIER - 6} w={w} h={4} fill="#ff6a00" />
    </>
  );
}

function FixtureArt({
  model,
  layout: l,
  ids,
  index,
  packArt,
}: {
  model: Model;
  layout: Layout;
  ids: string;
  index: number;
  packArt: (p: Pack) => ReactNode;
}) {
  const f = l.fixture;
  const on = (surface: number) => l.packs.filter((p) => p.surface === surface).map(packArt);
  const sign = model.sign && <SignArt sign={f.sign} text={model.sign} clip={`${ids}-sign${index}`} />;
  const shadow = <ellipse cx={0} cy={0} rx={f.width / 2 + 8} ry={2.6} fill="#000" opacity={0.18} filter={`url(#${ids}-blur)`} />;

  if (f.kind === 'floor_stand') {
    return (
      <>
        {shadow}
        <R x={-46} y={60} w={92} h={112} rx={1.5} fill="#c99c6c" />
        {sign}
        {[2, 1, 0].map((i) => (
          <g key={i}>
            <Tier i={i} ids={ids} />
            {on(i)}
          </g>
        ))}
      </>
    );
  }
  const dark = f.kind === 'end_cap';
  return (
    <>
      {shadow}
      <ShelfBody f={f} dark={dark} ids={ids} />
      {f.surfaces.map((_, i) => on(i))}
      <ShelfFront f={f} dark={dark} tags={l.tags} />
      {sign}
    </>
  );
}

const SPACING = 24;
const MARGIN = 14;
const FLOOR = 14;

// Without a height the drawing keeps its own proportions; with one it is fitted into that box.
export default function DisplayScene({ models, height }: { models: Model[]; height?: number }) {
  const t = useT();
  const ids = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const key = JSON.stringify(models);
  // Compared by value through key: a new array with the same content is no change.
  const layouts = useMemo(() => models.map(layout), [key]);

  const widths = layouts.map((l) => l.fixture.width);
  const total = widths.reduce((a, b) => a + b, 0) + SPACING * (layouts.length - 1);
  const top = Math.max(...layouts.map((l) => l.fixture.height)) + 10;
  let cursor = -total / 2;
  const offsets = widths.map((w) => {
    const x = cursor + w / 2;
    cursor += w + SPACING;
    return x;
  });

  const shown = layouts.reduce((n, l) => n + l.shown, 0);
  const wanted = layouts.reduce((n, l) => n + l.wanted, 0);
  const summary = layouts
    .map((l, i) => t.common.displaySummary(t.display[l.fixture.kind], l.shown, models[i]!.products.filter((p) => p.units > 0).length))
    .join(' ');

  return (
    <>
      <div className="scene" style={{ height }}>
        <svg
          role="img"
          aria-label={summary}
          viewBox={`${-total / 2 - MARGIN} ${-top} ${total + MARGIN * 2} ${top + FLOOR}`}
          preserveAspectRatio="xMidYMax meet"
        >
          <defs>
            <linearGradient id={`${ids}-shade`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#fff" stopOpacity={0.28} />
              <stop offset="0.3" stopColor="#fff" stopOpacity={0} />
              <stop offset="0.68" stopColor="#000" stopOpacity={0} />
              <stop offset="1" stopColor="#000" stopOpacity={0.2} />
            </linearGradient>
            <radialGradient id={`${ids}-round`} cx="0.35" cy="0.3" r="0.75">
              <stop offset="0" stopColor="#fff" stopOpacity={0.45} />
              <stop offset="0.35" stopColor="#fff" stopOpacity={0} />
              <stop offset="1" stopColor="#000" stopOpacity={0.25} />
            </radialGradient>
            <linearGradient id={`${ids}-under`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#000" stopOpacity={0.14} />
              <stop offset="1" stopColor="#000" stopOpacity={0} />
            </linearGradient>
            <linearGradient id={`${ids}-kraft`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#dcb487" />
              <stop offset="1" stopColor="#c99d6d" />
            </linearGradient>
            <linearGradient id={`${ids}-floor`} x1="0" x2="0" y1="0" y2={FLOOR} gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#e6ddd1" />
              <stop offset="1" stopColor="#f1ebe3" />
            </linearGradient>
            <filter id={`${ids}-blur`} x="-20%" y="-300%" width="140%" height="700%">
              <feGaussianBlur stdDeviation="1.8" />
            </filter>
            {layouts.map((l, mi) =>
              models[mi]!.products.map((p, i) => (
                <g key={`${mi}-${i}`} id={`${ids}-m${mi}-p${i}`}>
                  <PackArt
                    shape={shapeOf(p.category)}
                    color={PACK_COLORS[i % PACK_COLORS.length]!}
                    ids={{ shade: `${ids}-shade`, round: `${ids}-round` }}
                  />
                </g>
              )),
            )}
          </defs>

          {/* The floor runs past the drawing, into any space the box leaves at the sides. */}
          <rect x={-5000} y={0} width={10000} height={5000} fill={`url(#${ids}-floor)`} />
          <rect x={-5000} y={0} width={10000} height={0.6} fill="#d9cfc2" />

          {layouts.map((l, mi) => (
            <g key={`${mi}-${l.fixture.kind}`} transform={`translate(${offsets[mi]} 0)`}>
              <FixtureArt
                model={models[mi]!}
                layout={l}
                ids={ids}
                index={mi}
                packArt={(p) => (
                  <g key={p.key} className="pack-slot" style={{ transform: `translate(${p.x}px, ${-p.y}px)` }}>
                    <use
                      className="pack"
                      href={`#${ids}-m${mi}-p${p.product}`}
                      style={{
                        animationDelay: `${Math.min(p.order * 12, 240)}ms`,
                      }}
                    />
                  </g>
                )}
              />
            </g>
          ))}
        </svg>
      </div>
      {wanted > shown && <p className="scene-note">{t.common.displayFull(shown, wanted)}</p>}
    </>
  );
}
