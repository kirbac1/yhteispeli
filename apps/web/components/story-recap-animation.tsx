'use client';

import { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';

const SCENE_COUNT = 5;
const SCENE_MS = 5000;
const TOTAL_MS = SCENE_COUNT * SCENE_MS;

const easeOutCubic = (t: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
const easeInOutCubic = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/* ==================== CRISP VECTOR ICONS (ZERO EMOJIS) ==================== */

function BrandMark({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <rect x="0" y="0" width="9" height="9" rx="2.2" fill="#ff6a00" />
      <rect x="11" y="0" width="9" height="9" rx="2.2" fill="#1c1917" />
      <rect x="0" y="11" width="20" height="7" rx="2.2" fill="#ffbe8f" />
    </g>
  );
}

function IconPhone({ x, y, color = '#0f172a', scale = 1 }: { x: number; y: number; color?: string; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="-5.5" y="-8.5" width="11" height="17" rx="2.4" />
      <line x1="-2" y1="-6" x2="2" y2="-6" />
      <circle cx="0" cy="5.5" r="0.8" fill={color} stroke="none" />
    </g>
  );
}

function IconLaptop({ x, y, color = '#2b59c3', scale = 1 }: { x: number; y: number; color?: string; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <rect x="-8" y="-6.5" width="16" height="10.5" rx="1.8" />
      <line x1="-10.5" y1="6" x2="10.5" y2="6" />
    </g>
  );
}

function IconStore({ x, y, color = '#ff6a00', scale = 1 }: { x: number; y: number; color?: string; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`} fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M -8 -2 L -6.5 -7.5 L 6.5 -7.5 L 8 -2 Z" fill={color} fillOpacity="0.16" />
      <path d="M -7 -2 L -7 7.5 L 7 7.5 L 7 -2" />
      <rect x="-2.5" y="1.5" width="5" height="6" rx="0.6" />
    </g>
  );
}

function IconBell({ x, y, color = '#ffffff', scale = 1 }: { x: number; y: number; color?: string; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`} fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M -5 3.5 L 5 3.5 C 4 2 4 -1.5 4 -2.5 A 4 4 0 0 0 -4 -2.5 C -4 -1.5 -4 2 -5 3.5 Z" />
      <path d="M -1.6 5.5 A 1.8 1.8 0 0 0 1.6 5.5" />
    </g>
  );
}

function IconCheck({ x, y, color = '#ffffff', scale = 1 }: { x: number; y: number; color?: string; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="-4.5,0.5 -1.2,3.8 5,-3.2" />
    </g>
  );
}

function IconStar({ x, y, filled = true, scale = 1 }: { x: number; y: number; filled?: boolean; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <polygon
        points="0,-8 2.3,-2.7 8,-2.2 3.6,1.6 5,7.2 0,4.2 -5,7.2 -3.6,1.6 -8,-2.2 -2.3,-2.7"
        fill={filled ? '#f59e0b' : '#e7e5e4'}
        stroke={filled ? '#d97706' : '#d6d3d1'}
        strokeWidth="1"
        strokeLinejoin="round"
      />
    </g>
  );
}

/** Crisp geometric retail product pack (clean Nordic editorial vector). */
function ProductPack({ kind, x, y, scale = 1 }: { kind: 'milk' | 'bread' | 'apple' | 'cheese'; x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      {kind === 'milk' && (
        <g transform="translate(-7, -11)">
          <path d="M 2 6 L 4.2 1.8 L 9.8 1.8 L 12 6 Z" fill="#dbeafe" stroke="#1d4ed8" strokeWidth="1.2" strokeLinejoin="round" />
          <rect x="2" y="6" width="10" height="14.5" rx="1.6" fill="#ffffff" stroke="#1d4ed8" strokeWidth="1.2" />
          <rect x="2.6" y="10.5" width="8.8" height="6" fill="#2563eb" />
          <circle cx="7" cy="13.5" r="1.4" fill="#ffffff" />
        </g>
      )}
      {kind === 'bread' && (
        <g transform="translate(-10, -7)">
          <path d="M 1 11.5 Q 1 2.5 10 2.5 Q 19 2.5 19 11.5 Q 19 14.5 15 14.5 L 5 14.5 Q 1 14.5 1 11.5 Z" fill="#e59a3a" stroke="#92400e" strokeWidth="1.2" />
          <path d="M 6 6.5 L 8.5 10 M 11 6 L 13.5 9.5" stroke="#fef3c7" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      )}
      {kind === 'apple' && (
        <g transform="translate(-7.5, -8.5)">
          <path d="M 7.5 3.5 Q 8.5 1 10 0.5" stroke="#78350f" strokeWidth="1.4" fill="none" strokeLinecap="round" />
          <ellipse cx="11" cy="2.8" rx="2.6" ry="1.3" transform="rotate(-22 11 2.8)" fill="#15803d" />
          <circle cx="7.5" cy="9.5" r="5.8" fill="#dc2626" stroke="#991b1b" strokeWidth="1.1" />
          <ellipse cx="5.4" cy="7.6" rx="1.1" ry="2.2" transform="rotate(-20 5.4 7.6)" fill="#ffffff" opacity="0.4" />
        </g>
      )}
      {kind === 'cheese' && (
        <g transform="translate(-10, -7)">
          <path d="M 1 7 L 17 2 L 19 7 L 1 10 Z" fill="#fde047" stroke="#a16207" strokeWidth="1.1" strokeLinejoin="round" />
          <path d="M 1 7 L 19 7 L 19 14 L 1 14 Z" fill="#facc15" stroke="#a16207" strokeWidth="1.2" strokeLinejoin="round" />
          <circle cx="7" cy="10.8" r="1.5" fill="#ca8a04" opacity="0.65" />
          <circle cx="14" cy="10.4" r="1.2" fill="#ca8a04" opacity="0.65" />
        </g>
      )}
    </g>
  );
}

/** Refined Nordic editorial SaaS character (tapered proportions, clean wardrobe, natural posture). */
function EditorialPerson({
  x,
  y,
  topColor,
  pantsColor = '#1e293b',
  skin = '#f3c6a5',
  hair = '#292524',
  accent,
  hairStyle = 'short',
  glasses,
  pose = 'stand',
  t = 0,
  scale = 1,
}: {
  x: number;
  y: number;
  topColor: string;
  pantsColor?: string;
  skin?: string;
  hair?: string;
  accent?: string;
  hairStyle?: 'short' | 'bob' | 'bun' | 'parted';
  glasses?: boolean;
  pose?: 'stand' | 'walk' | 'pushCart' | 'celebrate';
  t?: number;
  scale?: number;
}) {
  const hop = pose === 'celebrate' ? -Math.abs(Math.sin(t * 5.2)) * 5 : pose === 'walk' ? -Math.abs(Math.sin(t * 4.5)) * 1.6 : 0;
  const stride = pose === 'walk' || pose === 'pushCart' ? Math.sin(t * 4.5) * 9 : 0;
  const cheerWave = pose === 'celebrate' ? Math.sin(t * 6.5) * 9 : 0;

  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      {/* Soft ambient contact shadow */}
      <ellipse cx="0" cy="2" rx="16" ry="3.6" fill="#0f172a" opacity="0.1" />
      <g transform={`translate(0, ${hop})`}>
        {/* Tapered trousers + clean footwear */}
        <g transform={`translate(-4.8, -36) rotate(${stride})`}>
          <path d="M -3.5 0 L 3.5 0 L 2.8 33 L -2.6 33 Z" fill={pantsColor} />
          <path d="M -3.2 31.5 L 6.8 31.5 Q 8.5 31.5 8.5 34.5 Q 8.5 36.2 6 36.2 L -3.2 36.2 Z" fill="#0f172a" />
        </g>
        <g transform={`translate(4.8, -36) rotate(${-stride})`}>
          <path d="M -3.5 0 L 3.5 0 L 2.8 33 L -2.6 33 Z" fill={pantsColor} />
          <path d="M -3.2 31.5 L 6.8 31.5 Q 8.5 31.5 8.5 34.5 Q 8.5 36.2 6 36.2 L -3.2 36.2 Z" fill="#0f172a" />
        </g>

        {/* Left arm */}
        <g
          transform={`translate(-12, -64) rotate(${
            pose === 'celebrate' ? 146 + cheerWave : pose === 'pushCart' ? -58 : 12
          })`}
        >
          <path d="M -3.2 0 Q -3.5 11 -2.4 22 L 2.6 22 Q 3.5 11 3.2 0 Z" fill={topColor} stroke="rgba(15,23,42,0.08)" strokeWidth="0.7" />
          <circle cx="0" cy="23.5" r="3.4" fill={skin} />
        </g>

        {/* Right arm */}
        <g
          transform={`translate(12, -64) rotate(${
            pose === 'celebrate' ? -146 - cheerWave : pose === 'pushCart' ? -64 : -12
          })`}
        >
          <path d="M -3.2 0 Q -3.5 11 -2.4 22 L 2.6 22 Q 3.5 11 3.2 0 Z" fill={topColor} stroke="rgba(15,23,42,0.08)" strokeWidth="0.7" />
          <circle cx="0" cy="23.5" r="3.4" fill={skin} />
        </g>

        {/* Tailored torso / jacket with crisp V-collar */}
        <path
          d="M -12.5 -64 Q -13 -70 -6 -71 L 6 -71 Q 13 -70 12.5 -64 L 11 -34 Q 11 -31 7.5 -31 L -7.5 -31 Q -11 -31 -11 -34 Z"
          fill={topColor}
          stroke="rgba(15,23,42,0.08)"
          strokeWidth="0.7"
        />
        {/* Crisp collar / shirt neckline */}
        <path d="M -5.5 -71 L 0 -64 L 5.5 -71 Z" fill="#ffffff" opacity="0.9" />
        {/* Optional store apron or supplier lanyard */}
        {accent && (
          <path d="M -9 -58 L 9 -58 L 10 -31.5 L -10 -31.5 Z" fill={accent} opacity="0.95" />
        )}

        {/* Neck */}
        <rect x="-3.4" y="-76" width="6.8" height="7" rx="2.5" fill={skin} />

        {/* Head with sculpted editorial hair */}
        <g transform="translate(0, -85)">
          {hairStyle === 'bun' && <circle cx="-10" cy="-9" r="5.5" fill={hair} />}
          {hairStyle === 'bob' && <path d="M -12.5 -1 Q -13.5 10 -8 11 L 8 11 Q 13.5 10 12.5 -1 Z" fill={hair} />}
          <ellipse cx="0" cy="0" rx="10.8" ry="11.6" fill={skin} />
          {/* Top hair cap */}
          <path
            d={
              hairStyle === 'parted'
                ? 'M -11 -2 Q -10 -13 1 -13 Q 11.5 -12.5 11 -1 Q 5 -8 -4 -5 Q -8 -3.5 -11 -2 Z'
                : 'M -11 -1.5 Q -11 -13 0 -13 Q 11 -13 11 -1.5 Q 6 -7.5 0 -7.5 Q -6 -7.5 -11 -1.5 Z'
            }
            fill={hair}
          />
          {/* Minimal refined facial features */}
          <circle cx="-3.6" cy="-0.8" r="1.25" fill="#1c1917" />
          <circle cx="3.6" cy="-0.8" r="1.25" fill="#1c1917" />
          {glasses && (
            <g fill="none" stroke="#1c1917" strokeWidth="1">
              <rect x="-6.6" y="-3.2" width="5.8" height="4.4" rx="1.6" />
              <rect x="0.8" y="-3.2" width="5.8" height="4.4" rx="1.6" />
              <line x1="-0.8" y1="-1" x2="0.8" y2="-1" />
            </g>
          )}
          <path
            d={pose === 'celebrate' ? 'M -3.8 3.6 Q 0 7.2 3.8 3.6' : 'M -3.2 3.8 Q 0 6.2 3.2 3.8'}
            stroke="#7c2d12"
            strokeWidth="1.4"
            fill="none"
            strokeLinecap="round"
          />
        </g>
      </g>
    </g>
  );
}

/* ==================== ACT 1: SUPPLIER CREATES CAMPAIGN ==================== */

function SceneCreate({ u, copy }: { u: number; copy: ReturnType<typeof useT>['landing']['story'] }) {
  const cardIn = easeOutCubic(clamp01(u / 0.16));
  const row1 = easeOutCubic(clamp01((u - 0.12) / 0.16));
  const row2 = easeOutCubic(clamp01((u - 0.25) / 0.16));
  const row3 = easeOutCubic(clamp01((u - 0.38) / 0.16));
  const hoverProg = easeInOutCubic(clamp01((u - 0.54) / 0.15));
  const clicked = u >= 0.7;
  const clickPop = clicked ? easeOutCubic(clamp01((u - 0.7) / 0.16)) : 0;

  const cursorX = 785 - hoverProg * 205;
  const cursorY = 198 + hoverProg * 114;

  return (
    <g>
      {/* Soft ambient focal radial glow */}
      <circle cx="670" cy="195" r="240" fill="url(#warmOrb)" />
      <circle cx="195" cy="210" r="160" fill="url(#blueOrb)" />

      {/* Left Column: Supplier Workspace Summary Card */}
      <g transform={`translate(42, ${48 + (1 - cardIn) * 14})`} opacity={cardIn} filter="url(#cardShadow)">
        <rect x="0" y="0" width="290" height="294" rx="18" fill="#ffffff" stroke="#e7e1d8" strokeWidth="1.4" />

        {/* Header */}
        <rect x="18" y="18" width="98" height="22" rx="11" fill="#eff6ff" />
        <text x="67" y="32.5" textAnchor="middle" fontSize="10" fontWeight="800" fill="#1d4ed8" letterSpacing="0.04em">
          {copy.scene1.roleBadge}
        </text>

        {/* Supplier editorial avatar + laptop desk vignette */}
        <rect x="18" y="52" width="254" height="140" rx="12" fill="#f8fafc" stroke="#eef2f6" strokeWidth="1" />
        <EditorialPerson x={110} y={182} topColor="#1d4ed8" pantsColor="#0f172a" skin="#f3c6a5" hair="#3b2417" hairStyle="parted" scale={0.95} />
        {/* Sleek aluminum laptop on desk */}
        <rect x="46" y="154" width="198" height="7" rx="3.5" fill="#e2e8f0" />
        <path d="M 156 154 L 166 116 L 222 116 L 214 154 Z" fill="#1e293b" />
        <path d="M 162 150 L 170 121 L 216 121 L 209 150 Z" fill="#fff7ed" />
        <rect x="172" y="128" width="32" height="4" rx="2" fill="#ff6a00" />
        <rect x="172" y="136" width="26" height="3" rx="1.5" fill="#cbd5e1" />
        <rect x="172" y="142" width="20" height="3.5" rx="1.5" fill="#16a34a" />

        {/* Role metadata & state transition indicator */}
        <text x="20" y="218" fontSize="14" fontWeight="800" fill="#0f172a">
          {copy.scene1.supplierOrg}
        </text>
        <text x="20" y="236" fontSize="11" fontWeight="500" fill="#64748b">
          {copy.scene1.supplierTag}
        </text>

        {/* State machine pill: Draft -> Proposed */}
        <g transform="translate(20, 252)">
          <rect x="0" y="0" width="90" height="24" rx="12" fill={clicked ? '#f1f5f9' : '#fef3c7'} />
          <text x="45" y="15.5" textAnchor="middle" fontSize="10" fontWeight="800" fill={clicked ? '#94a3b8' : '#b45309'}>
            {copy.scene1.stateDraft}
          </text>
          <path d="M 99 12 L 118 12 M 114 8 L 118 12 L 114 16" stroke="#94a3b8" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="126" y="0" width="124" height="24" rx="12" fill={clicked ? '#15803d' : '#f1f5f9'} />
          <text x="188" y="15.5" textAnchor="middle" fontSize="10" fontWeight="800" fill={clicked ? '#ffffff' : '#94a3b8'}>
            {clicked ? `✓ ${copy.scene1.stateProposed}` : copy.scene1.stateProposed}
          </text>
        </g>
      </g>

      {/* Subtle animated connector arrow from workspace card to app composer */}
      <g opacity="0.55">
        <path d="M 338 195 L 392 195" stroke="#ff6a00" strokeWidth="2" strokeDasharray="5 5" />
        <polygon points="392,190 400,195 392,200" fill="#ff6a00" />
      </g>

      {/* Right Column: High-craft Realistic Yhteispeli Web Campaign Composer */}
      <g transform={`translate(406, ${30 + (1 - cardIn) * 10})`} opacity={cardIn} filter="url(#deviceShadow)">
        <rect x="0" y="0" width="552" height="328" rx="16" fill="#ffffff" stroke="#e2dbd2" strokeWidth="1.5" />

        {/* macOS Window Titlebar */}
        <path d="M 0 16 Q 0 0 16 0 L 536 0 Q 552 0 552 16 L 552 38 L 0 38 Z" fill="#faf7f2" />
        <line x1="0" y1="38" x2="552" y2="38" stroke="#ece6de" strokeWidth="1" />
        <circle cx="20" cy="19" r="4.5" fill="#f87171" />
        <circle cx="35" cy="19" r="4.5" fill="#fbbf24" />
        <circle cx="50" cy="19" r="4.5" fill="#34d399" />
        <BrandMark x={74} y={10.5} scale={0.9} />
        <text x="100" y="23" fontSize="11.5" fontWeight="800" fill="#1c1917">
          Yhteispeli
        </text>
        <rect x="186" y="10" width="196" height="18" rx="9" fill="#ffffff" stroke="#e5dfd7" strokeWidth="1" />
        <text x="284" y="22.5" textAnchor="middle" fontSize="9.8" fontWeight="600" fill="#78716c">
          app.yhteispeli.fi/supplier/new
        </text>

        {/* Composer Header */}
        <text x="26" y="64" fontSize="9.8" fontWeight="800" fill="#b54800" letterSpacing="0.08em">
          {copy.scene1.formEyebrow}
        </text>
        <rect x="26" y="73" width="500" height="36" rx="9" fill="#fffbf6" stroke="#f6d5b8" strokeWidth="1.4" />
        <text x="40" y="96" fontSize="14.5" fontWeight="800" fill="#0f172a">
          {copy.scene1.campaignName}
        </text>
        <rect x="424" y="81" width="90" height="20" rx="10" fill="#ecfdf5" stroke="#bbf7d0" strokeWidth="1" />
        <text x="469" y="94.5" textAnchor="middle" fontSize="10" fontWeight="800" fill="#15803d">
          {copy.scene1.period}
        </text>

        {/* Table Column Headers */}
        <text x="38" y="127" fontSize="9" fontWeight="700" fill="#94a3b8" letterSpacing="0.06em">
          {copy.scene1.colProduct}
        </text>
        <text x="330" y="127" textAnchor="middle" fontSize="9" fontWeight="700" fill="#94a3b8" letterSpacing="0.06em">
          {copy.scene1.colPromo}
        </text>
        <text x="448" y="127" textAnchor="middle" fontSize="9" fontWeight="700" fill="#94a3b8" letterSpacing="0.06em">
          {copy.scene1.colSupport}
        </text>

        {/* 3 Animated Product Rows */}
        {[
          { item: 'milk' as const, name: copy.scene1.products[0], gtin: '200040500101', price: '1,29 €', sup: '0,25 €', prog: row1, y: 136 },
          { item: 'bread' as const, name: copy.scene1.products[1], gtin: '200040500208', price: '2,49 €', sup: '0,40 €', prog: row2, y: 180 },
          { item: 'cheese' as const, name: copy.scene1.products[2], gtin: '200040500315', price: '3,99 €', sup: '0,60 €', prog: row3, y: 224 },
        ].map((p) => (
          <g key={p.item} transform={`translate(26, ${p.y + (1 - p.prog) * 10})`} opacity={p.prog}>
            <rect x="0" y="0" width="500" height="36" rx="9" fill="#faf8f5" stroke="#ece6de" strokeWidth="1" />
            <ProductPack kind={p.item} x={24} y={18} scale={0.92} />
            <text x="48" y="16.5" fontSize="12" fontWeight="700" fill="#0f172a">
              {p.name}
            </text>
            <text x="48" y="29" fontSize="8.8" fontWeight="600" fill="#94a3b8" fontFamily="ui-monospace, Menlo, monospace">
              GTIN {p.gtin}
            </text>
            <rect x="272" y="8" width="66" height="20" rx="6" fill="#fff1e5" />
            <text x="305" y="21.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="#c2410c">
              {p.price}
            </text>
            <rect x="382" y="8" width="84" height="20" rx="6" fill="#ecfdf5" />
            <text x="424" y="21.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="#15803d">
              −{p.sup}
            </text>
          </g>
        ))}

        {/* Action Bar */}
        <g transform={`translate(26, 276) scale(${clicked ? 0.985 + clickPop * 0.015 : 1})`}>
          <rect x="0" y="0" width="268" height="36" rx="18" fill={clicked ? '#15803d' : 'url(#brandGrad)'} />
          {clicked && <IconCheck x={32} y={18} color="#ffffff" scale={0.95} />}
          <text x={clicked ? 142 : 134} y="22.5" textAnchor="middle" fontSize="12.5" fontWeight="800" fill="#ffffff">
            {clicked ? copy.scene1.sentCta : copy.scene1.createCta}
          </text>
        </g>

        {clicked && (
          <g transform="translate(308, 278)" opacity={clickPop}>
            <rect x="0" y="0" width="218" height="32" rx="16" fill="#ecfdf5" stroke="#86efac" strokeWidth="1.2" />
            <circle cx="18" cy="16" r="4" fill="#16a34a" />
            <text x="116" y="20" textAnchor="middle" fontSize="11" fontWeight="800" fill="#166534">
              {copy.scene1.invitedCount}
            </text>
          </g>
        )}
      </g>

      {/* Clean Precision Cursor */}
      <g transform={`translate(${cursorX}, ${cursorY})`}>
        {clicked && <circle cx="0" cy="0" r={8 + clickPop * 18} fill="none" stroke="#ff6a00" strokeWidth="2.2" opacity={1 - clickPop} />}
        <path d="M 0 0 L 0 18 L 4.8 13.8 L 8.4 21 L 11 19.6 L 7.4 12.6 L 13.8 12.6 Z" fill="#0f172a" stroke="#ffffff" strokeWidth="1.5" strokeLinejoin="round" />
      </g>
    </g>
  );
}

/* ==================== ACT 2: REALTIME INVITE BROADCAST ==================== */

function SceneInvite({ u, t, copy }: { u: number; t: number; copy: ReturnType<typeof useT>['landing']['story'] }) {
  const stores = [
    { name: copy.scene2.stores[0], device: 'ios' as const, y: 60, delay: 0.1 },
    { name: copy.scene2.stores[1], device: 'web' as const, y: 146, delay: 0.22 },
    { name: copy.scene2.stores[2], device: 'ios' as const, y: 232, delay: 0.34 },
    { name: copy.scene2.stores[3], device: 'web' as const, y: 318, delay: 0.46 },
  ];

  const deliveredCount = stores.filter((s) => u >= s.delay + 0.26).length;

  return (
    <g>
      <circle cx="430" cy="195" r="210" fill="url(#warmOrb)" />

      {/* Left: Supplier Campaign Origin Node */}
      <g transform="translate(36, 82)" filter="url(#cardShadow)">
        <rect x="0" y="0" width="212" height="226" rx="18" fill="#ffffff" stroke="#dbeafe" strokeWidth="1.6" />
        <rect x="16" y="16" width="180" height="26" rx="8" fill="#eff6ff" />
        <text x="106" y="33" textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#1d4ed8">
          {copy.scene2.fromSupplier}
        </text>
        <EditorialPerson x={106} y={156} topColor="#1d4ed8" skin="#f3c6a5" hair="#3b2417" hairStyle="parted" pose="celebrate" t={t * 0.45} scale={0.82} />
        <line x1="18" y1="176" x2="194" y2="176" stroke="#f1f5f9" strokeWidth="1.2" />
        <text x="106" y="196" textAnchor="middle" fontSize="11" fontWeight="800" fill="#0f172a">
          {copy.scene1.campaignName}
        </text>
        <text x="106" y="212" textAnchor="middle" fontSize="9.8" fontWeight="600" fill="#64748b">
          3 SKUs · {copy.scene1.period}
        </text>
      </g>

      {/* Network Conduit Lines */}
      <path d="M 248 195 L 366 195" stroke="#ff6a00" strokeWidth="2.5" strokeDasharray="6 6" opacity="0.45" />
      {stores.map((s) => {
        const active = u >= s.delay;
        return (
          <path
            key={s.name}
            d={`M 476 195 C 534 195, 550 ${s.y}, 596 ${s.y}`}
            fill="none"
            stroke={active ? '#ff6a00' : '#d6cfc7'}
            strokeWidth={active ? 2.5 : 1.8}
            strokeDasharray="5 6"
            opacity={active ? 0.65 : 0.45}
          />
        );
      })}

      {/* Animated Request Packet: Supplier -> Yhteispeli Hub */}
      {(() => {
        const p = easeOutCubic(clamp01(u / 0.22));
        const px = 252 + p * 114;
        return (
          <g transform={`translate(${px}, 195)`} opacity={u < 0.28 ? 1 : 0.25}>
            <circle cx="0" cy="0" r="11" fill="#ff6a00" opacity="0.18" />
            <circle cx="0" cy="0" r="5.5" fill="#ff6a00" stroke="#ffffff" strokeWidth="1.8" />
          </g>
        );
      })()}

      {/* Center: Yhteispeli Orchestration Hub */}
      <g transform="translate(420, 195)" filter="url(#cardShadow)">
        <circle cx="0" cy="0" r={64 + Math.sin(t * 4) * 3} fill="#ff6a00" opacity="0.08" />
        <circle cx="0" cy="0" r="54" fill="#ffffff" stroke="#ff6a00" strokeWidth="2.5" />
        <BrandMark x={-10} y={-24} scale={1} />
        <text x="0" y="10" textAnchor="middle" fontSize="12.5" fontWeight="900" fill="#0f172a">
          Yhteispeli
        </text>
        <text x="0" y="25" textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#ff6a00">
          {deliveredCount > 0 ? `${deliveredCount * 125} / 500` : copy.scene2.hubBadge}
        </text>
      </g>

      {/* Streaming Glowing Data Packets & Store Destination Cards */}
      {stores.map((s) => {
        const flight = easeInOutCubic(clamp01((u - s.delay) / 0.28));
        const arrived = u >= s.delay + 0.26;
        const arrivePop = arrived ? easeOutCubic(clamp01((u - (s.delay + 0.26)) / 0.14)) : 0;

        const inv = 1 - flight;
        const fx = inv * inv * inv * 476 + 3 * inv * inv * flight * 534 + 3 * inv * flight * flight * 550 + flight * flight * flight * 596;
        const fy = inv * inv * inv * 195 + 3 * inv * inv * flight * 195 + 3 * inv * flight * flight * s.y + flight * flight * flight * s.y;

        return (
          <g key={s.name}>
            {/* Glowing comet pulse in flight */}
            {u > s.delay && !arrived && (
              <g transform={`translate(${fx}, ${fy})`}>
                <circle cx="0" cy="0" r="12" fill="#ff6a00" opacity="0.22" />
                <circle cx="0" cy="0" r="5.5" fill="#ff6a00" stroke="#ffffff" strokeWidth="2" />
              </g>
            )}

            {/* Sleek Store Owner Destination Card */}
            <g transform={`translate(596, ${s.y - 31})`} filter="url(#cardShadow)">
              <rect
                x="0"
                y="0"
                width="368"
                height="62"
                rx="14"
                fill="#ffffff"
                stroke={arrived ? '#ff6a00' : '#e5dfd7'}
                strokeWidth={arrived ? 1.8 : 1.2}
              />
              {/* Store Icon Container */}
              <rect x="12" y="11" width="40" height="40" rx="10" fill={arrived ? '#fff1e5' : '#f8f5f0'} />
              <IconStore x={32} y={31} color={arrived ? '#ff6a00' : '#94a3b8'} scale={1.15} />

              {/* Store Title & Clean Vector Device Channel */}
              <text x="62" y="27" fontSize="12.5" fontWeight="800" fill="#0f172a">
                {s.name}
              </text>
              {s.device === 'ios' ? (
                <IconPhone x={68} y={44} color="#475569" scale={0.72} />
              ) : (
                <IconLaptop x={69} y={44} color="#2563eb" scale={0.72} />
              )}
              <text x="80" y="47.5" fontSize="10" fontWeight="600" fill="#64748b">
                {s.device === 'ios' ? copy.scene2.viaIos : copy.scene2.viaWeb}
              </text>

              {/* Arrived Notification Chip */}
              {arrived && (
                <g transform={`translate(304, 31) scale(${0.88 + arrivePop * 0.12})`} opacity={arrivePop}>
                  <rect x="-52" y="-14" width="104" height="28" rx="14" fill="url(#brandGrad)" />
                  <IconBell x={-35} y={0} color="#ffffff" scale={0.82} />
                  <text x="8" y="3.8" textAnchor="middle" fontSize="10.2" fontWeight="800" fill="#ffffff">
                    {copy.scene2.invitePing}
                  </text>
                </g>
              )}
              {arrived && arrivePop < 0.94 && (
                <circle cx="304" cy="31" r={16 + arrivePop * 20} fill="none" stroke="#ff6a00" strokeWidth="1.8" opacity={1 - arrivePop} />
              )}
            </g>
          </g>
        );
      })}
    </g>
  );
}

/* ==================== ACT 3: STORE REPLIES ON iOS & DESKTOP WEB ==================== */

function SceneReply({ u, t, copy }: { u: number; t: number; copy: ReturnType<typeof useT>['landing']['story'] }) {
  const qty1 = Math.round(12 + easeOutCubic(clamp01((u - 0.08) / 0.44)) * 36); // 12 -> 48
  const qty2 = Math.round(8 + easeOutCubic(clamp01((u - 0.18) / 0.44)) * 24); // 8 -> 32
  const webPacks = Math.min(8, Math.floor(easeOutCubic(clamp01((u - 0.1) / 0.5)) * 9));
  const iosDone = u > 0.62;
  const webDone = u > 0.72;
  const repliesTotal = Math.round(142 + easeOutCubic(u) * 344); // 142 -> 486
  const pct = Math.round((repliesTotal / 500) * 100);

  return (
    <g>
      <circle cx="255" cy="210" r="210" fill="url(#warmOrb)" />
      <circle cx="745" cy="210" r="210" fill="url(#blueOrb)" />

      {/* Top Live Telemetry Bar */}
      <g transform="translate(500, 26)" filter="url(#cardShadow)">
        <rect x="-216" y="-15" width="432" height="30" rx="15" fill="#0f172a" />
        <circle cx="-196" cy="0" r="4" fill="#22c55e" />
        <text x="-52" y="4" textAnchor="middle" fontSize="11" fontWeight="800" fill="#ffffff">
          {copy.scene3.liveCounter(repliesTotal)}
        </text>
        {/* Mini progress meter */}
        <rect x="86" y="-4" width="84" height="8" rx="4" fill="#334155" />
        <rect x="86" y="-4" width={84 * (pct / 100)} height="8" rx="4" fill="#22c55e" />
        <text x="192" y="4" textAnchor="middle" fontSize="10.5" fontWeight="800" fill="#86efac">
          {pct}%
        </text>
      </g>

      {/* ==================== LEFT PANEL: iOS MOBILE APP (STORE FLOOR) ==================== */}
      <g transform="translate(24, 54)" filter="url(#cardShadow)">
        <rect x="0" y="0" width="464" height="314" rx="18" fill="#ffffff" stroke="#e5dfd7" strokeWidth="1.4" />

        {/* Clean Vector Channel Header */}
        <rect x="16" y="14" width="146" height="26" rx="13" fill="#0f172a" />
        <IconPhone x={33} y={27} color="#ffffff" scale={0.78} />
        <text x="95" y="31" textAnchor="middle" fontSize="10.8" fontWeight="800" fill="#ffffff">
          {copy.scene3.iosTitle}
        </text>
        <text x="174" y="31" fontSize="11" fontWeight="600" fill="#64748b">
          {copy.scene3.iosSub}
        </text>

        {/* Minimalist Store Floor Context Card */}
        <g transform="translate(18, 56)">
          <rect x="0" y="0" width="206" height="240" rx="14" fill="#faf7f2" stroke="#efe8de" strokeWidth="1.2" />
          {/* Architectural shelf elevation */}
          <rect x="14" y="16" width="114" height="156" rx="8" fill="#ffffff" stroke="#e5ddd3" strokeWidth="1.2" />
          <line x1="22" y1="62" x2="120" y2="62" stroke="#d6cfc7" strokeWidth="2.5" />
          <line x1="22" y1="108" x2="120" y2="108" stroke="#d6cfc7" strokeWidth="2.5" />
          <line x1="22" y1="154" x2="120" y2="154" stroke="#d6cfc7" strokeWidth="2.5" />
          <ProductPack kind="milk" x={40} y={48} scale={0.82} />
          <ProductPack kind="milk" x={66} y={48} scale={0.82} />
          <ProductPack kind="bread" x={98} y={50} scale={0.8} />
          <ProductPack kind="apple" x={42} y={96} scale={0.82} />
          <ProductPack kind="cheese" x={76} y={96} scale={0.82} />

          {/* Store Owner standing beside aisle */}
          <EditorialPerson
            x={152}
            y={202}
            topColor="#ede7dd"
            accent="#ff6a00"
            pantsColor="#1e293b"
            skin="#ecc09e"
            hair="#3b2417"
            hairStyle="bun"
            pose={iosDone ? 'celebrate' : 'stand'}
            t={t}
            scale={0.96}
          />
          <rect x="16" y="212" width="174" height="18" rx="9" fill="#ffffff" stroke="#e5ddd3" strokeWidth="1" />
          <text x="103" y="224" textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#64748b">
            {copy.scene3.floorBadge}
          </text>
        </g>

        {/* Sleek Titanium-Frame iPhone SwiftUI App Mockup */}
        <g transform="translate(240, 50)" filter="url(#deviceShadow)">
          <rect x="0" y="0" width="206" height="248" rx="28" fill="#0f172a" stroke="#475569" strokeWidth="2" />
          <rect x="7" y="7" width="192" height="234" rx="22" fill="#fcfaf7" />
          {/* Dynamic Island */}
          <rect x="77" y="13" width="52" height="9" rx="4.5" fill="#0f172a" />

          {/* iOS Navigation Header */}
          <BrandMark x={18} y={32} scale={0.68} />
          <text x="36" y="42" fontSize="11" fontWeight="900" fill="#0f172a">
            Yhteispeli
          </text>
          <rect x="136" y="31" width="50" height="15" rx="7.5" fill="#fff1e5" />
          <text x="161" y="41.5" textAnchor="middle" fontSize="8.2" fontWeight="800" fill="#ea580c">
            SwiftUI
          </text>

          {/* Product 1 Stepper Card */}
          <rect x="16" y="54" width="174" height="44" rx="10" fill="#ffffff" stroke="#ece6de" strokeWidth="1.1" />
          <ProductPack kind="milk" x={32} y={76} scale={0.82} />
          <text x="48" y="72" fontSize="10.2" fontWeight="800" fill="#0f172a">
            {copy.scene3.shortItems[0]}
          </text>
          <text x="48" y="87" fontSize="9.5" fontWeight="700" fill="#ea580c">
            {qty1} {copy.scene3.pcs}
          </text>
          <rect x="142" y="66" width="38" height="20" rx="10" fill="#fff1e5" />
          <text x="161" y="79.5" textAnchor="middle" fontSize="10.8" fontWeight="800" fill="#c2410c">
            − +
          </text>

          {/* Product 2 Stepper Card */}
          <rect x="16" y="104" width="174" height="44" rx="10" fill="#ffffff" stroke="#ece6de" strokeWidth="1.1" />
          <ProductPack kind="bread" x={32} y={126} scale={0.78} />
          <text x="48" y="122" fontSize="10.2" fontWeight="800" fill="#0f172a">
            {copy.scene3.shortItems[1]}
          </text>
          <text x="48" y="137" fontSize="9.5" fontWeight="700" fill="#ea580c">
            {qty2} {copy.scene3.pcs}
          </text>
          <rect x="142" y="116" width="38" height="20" rx="10" fill="#fff1e5" />
          <text x="161" y="129.5" textAnchor="middle" fontSize="10.8" fontWeight="800" fill="#c2410c">
            − +
          </text>

          {/* Segmented Display Type Selector */}
          <rect x="16" y="156" width="174" height="26" rx="8" fill="#f1ece4" />
          <rect x="74" y="159" width="58" height="20" rx="6" fill="#ffffff" stroke="#ff6a00" strokeWidth="1.2" />
          <text x="45" y="172.5" textAnchor="middle" fontSize="8.2" fontWeight="700" fill="#78716c">
            {copy.scene3.segShelf}
          </text>
          <text x="103" y="172.5" textAnchor="middle" fontSize="8.5" fontWeight="800" fill="#c2410c">
            {copy.scene3.segEndCap}
          </text>
          <text x="161" y="172.5" textAnchor="middle" fontSize="8.2" fontWeight="700" fill="#78716c">
            {copy.scene3.segFloor}
          </text>

          {/* Submit CTA */}
          <rect x="16" y="192" width="174" height="32" rx="16" fill={iosDone ? '#15803d' : 'url(#brandGrad)'} />
          {iosDone && <IconCheck x={62} y={208} color="#ffffff" scale={0.85} />}
          <text x={iosDone ? 110 : 103} y="212" textAnchor="middle" fontSize="11.2" fontWeight="800" fill="#ffffff">
            {iosDone ? copy.scene3.replied : copy.scene3.replyCta}
          </text>
        </g>
      </g>

      {/* ==================== RIGHT PANEL: DESKTOP WEB UI (BACK OFFICE) ==================== */}
      <g transform="translate(512, 54)" filter="url(#cardShadow)">
        <rect x="0" y="0" width="464" height="314" rx="18" fill="#ffffff" stroke="#e5dfd7" strokeWidth="1.4" />

        {/* Clean Vector Channel Header */}
        <rect x="16" y="14" width="150" height="26" rx="13" fill="#1d4ed8" />
        <IconLaptop x={34} y={27} color="#ffffff" scale={0.78} />
        <text x="98" y="31" textAnchor="middle" fontSize="10.8" fontWeight="800" fill="#ffffff">
          {copy.scene3.webTitle}
        </text>
        <text x="178" y="31" fontSize="11" fontWeight="600" fill="#64748b">
          {copy.scene3.webSub}
        </text>

        {/* Minimalist Back-Office Store Owner Context */}
        <g transform="translate(18, 56)">
          <rect x="0" y="0" width="144" height="240" rx="14" fill="#f8fafc" stroke="#e2e8f0" strokeWidth="1.2" />
          {/* Subtle office desk & window detail behind owner */}
          <rect x="20" y="20" width="104" height="58" rx="8" fill="#eef6ff" stroke="#dbeafe" strokeWidth="1" />
          <line x1="72" y1="20" x2="72" y2="78" stroke="#dbeafe" strokeWidth="1.2" />
          <EditorialPerson
            x={72}
            y={196}
            topColor="#e2e8f0"
            accent="#ff6a00"
            pantsColor="#1e293b"
            skin="#f5cba7"
            hair="#6b4226"
            hairStyle="short"
            glasses
            pose={webDone ? 'celebrate' : 'stand'}
            t={t + 0.3}
            scale={0.96}
          />
          <rect x="14" y="212" width="116" height="18" rx="9" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1" />
          <text x="72" y="224" textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#64748b">
            {copy.scene3.officeBadge}
          </text>
        </g>

        {/* Crisp Desktop Browser Window with Live Display Preview */}
        <g transform="translate(176, 56)" filter="url(#deviceShadow)">
          <rect x="0" y="0" width="270" height="206" rx="12" fill="#ffffff" stroke="#d6cfc7" strokeWidth="1.5" />
          <path d="M 0 12 Q 0 0 12 0 L 258 0 Q 270 0 270 12 L 270 26 L 0 26 Z" fill="#f5f1eb" />
          <line x1="0" y1="26" x2="270" y2="26" stroke="#e7e1d8" strokeWidth="1" />
          <circle cx="14" cy="13" r="3.6" fill="#f87171" />
          <circle cx="25" cy="13" r="3.6" fill="#fbbf24" />
          <circle cx="36" cy="13" r="3.6" fill="#34d399" />
          <text x="150" y="16.5" textAnchor="middle" fontSize="9" fontWeight="600" fill="#78716c">
            app.yhteispeli.fi/store
          </text>

          {/* Quantity Inputs Column */}
          <text x="14" y="46" fontSize="8.8" fontWeight="800" fill="#64748b" letterSpacing="0.06em">
            {copy.scene3.webQtyLabel}
          </text>
          {[
            { kind: 'milk' as const, qty: '72', y: 54 },
            { kind: 'bread' as const, qty: '40', y: 86 },
            { kind: 'cheese' as const, qty: '28', y: 118 },
          ].map((r) => (
            <g key={r.kind} transform={`translate(14, ${r.y})`}>
              <rect x="0" y="0" width="106" height="26" rx="7" fill="#faf8f5" stroke="#e5dfd7" strokeWidth="1" />
              <ProductPack kind={r.kind} x={16} y={13} scale={0.68} />
              <text x="34" y="16.5" fontSize="10.2" fontWeight="800" fill="#0f172a">
                {r.qty} {copy.scene3.pcs}
              </text>
            </g>
          ))}

          {/* Live Front-Facing Display Shelf Preview */}
          <rect x="132" y="38" width="124" height="108" rx="10" fill="#faf5ee" stroke="#e8dfd3" strokeWidth="1.2" />
          <rect x="140" y="45" width="108" height="15" rx="4" fill="url(#brandGrad)" />
          <text x="194" y="55.5" textAnchor="middle" fontSize="7.8" fontWeight="900" fill="#ffffff" letterSpacing="0.06em">
            {copy.scene3.previewTag}
          </text>
          <line x1="142" y1="98" x2="246" y2="98" stroke="#c9bfb4" strokeWidth="2.5" />
          <line x1="142" y1="134" x2="246" y2="134" stroke="#c9bfb4" strokeWidth="2.5" />
          {Array.from({ length: webPacks }, (_, idx) => {
            const row = idx < 4 ? 0 : 1;
            const col = idx % 4;
            const kinds: ('milk' | 'bread' | 'cheese')[] = ['milk', 'milk', 'bread', 'cheese'];
            return <ProductPack key={idx} kind={kinds[col]!} x={156 + col * 25} y={row === 0 ? 84 : 120} scale={0.78} />;
          })}

          {/* Save Button */}
          <rect x="14" y="160" width="242" height="32" rx="16" fill={webDone ? '#15803d' : 'url(#brandGrad)'} />
          {webDone && <IconCheck x={74} y={176} color="#ffffff" scale={0.85} />}
          <text x={webDone ? 142 : 135} y="180" textAnchor="middle" fontSize="11.2" fontWeight="800" fill="#ffffff">
            {webDone ? copy.scene3.saved : copy.scene3.saveCta}
          </text>

          {/* Subtle Monitor Stand */}
          <rect x="118" y="206" width="34" height="20" fill="#cbd5e1" />
          <rect x="92" y="224" width="86" height="6" rx="3" fill="#94a3b8" />
        </g>
      </g>
    </g>
  );
}

/* ==================== ACT 4: CAMPAIGN LAUNCH — LONG QUEUE OF SHOPPERS ==================== */

function SceneQueue({ u, t, copy }: { u: number; t: number; copy: ReturnType<typeof useT>['landing']['story'] }) {
  const beltShift = (u * 28) % 28;
  const scanPulse = Math.sin(t * 8) > 0.35;

  const shoppers = [
    { x: 52, top: '#334155', hair: '#1c1917', skin: '#f3c6a5', style: 'short' as const, cart: true, item: 'milk' as const },
    { x: 118, top: '#be185d', hair: '#4a2e1f', skin: '#e8b38d', style: 'bob' as const, cart: false, item: 'bread' as const },
    { x: 184, top: '#0f766e', hair: '#292524', skin: '#f3c19f', style: 'parted' as const, cart: true, item: 'apple' as const },
    { x: 254, top: '#b45309', hair: '#6b4226', skin: '#f8d2b8', style: 'short' as const, glasses: true, cart: false, item: 'cheese' as const },
    { x: 320, top: '#4f46e5', hair: '#1c1917', skin: '#d99e77', style: 'bun' as const, cart: true, item: 'milk' as const },
    { x: 390, top: '#dc2626', hair: '#7c2d12', skin: '#f5cba7', style: 'bob' as const, cart: false, item: 'bread' as const },
    { x: 456, top: '#1d4ed8', hair: '#3b2417', skin: '#eec09d', style: 'parted' as const, cart: true, item: 'apple' as const },
    { x: 526, top: '#475569', hair: '#1c1917', skin: '#f6c8a8', style: 'short' as const, glasses: true, cart: false, item: 'milk' as const },
    { x: 594, top: '#ea580c', hair: '#4a2e1f', skin: '#f3c19f', style: 'bun' as const, cart: true, item: 'cheese' as const },
  ];

  return (
    <g>
      {/* Clean Modern Nordic Retail Interior */}
      <rect x="0" y="0" width="1000" height="292" fill="#fcfaf7" />
      {/* Subtle vertical Nordic wood slat accent band behind display */}
      <g opacity="0.24">
        {Array.from({ length: 18 }, (_, i) => (
          <rect key={i} x={648 + i * 18} y="0" width="7" height="292" fill="#d6b999" />
        ))}
      </g>
      {/* Polished retail floor */}
      <rect x="0" y="292" width="1000" height="98" fill="#f1e9df" />
      <line x1="0" y1="292" x2="1000" y2="292" stroke="#dfd4c5" strokeWidth="1.8" />

      {/* Minimalist pendant lights */}
      {[120, 320, 520, 730, 900].map((lx) => (
        <g key={lx} transform={`translate(${lx}, 0)`}>
          <line x1="0" y1="0" x2="0" y2="22" stroke="#cbd5e1" strokeWidth="1.5" />
          <path d="M -22 28 Q 0 18 22 28 Z" fill="#1e293b" />
          <ellipse cx="0" cy="29" rx="16" ry="3" fill="#fef08a" opacity="0.85" />
        </g>
      ))}

      {/* Clean Editorial Store Banner + Live Footfall KPI */}
      <g transform="translate(360, 52)" filter="url(#cardShadow)">
        <rect x="-220" y="-19" width="440" height="38" rx="19" fill="url(#brandGrad)" />
        <text x="0" y="5" textAnchor="middle" fontSize="13.5" fontWeight="900" fill="#ffffff" letterSpacing="0.06em">
          {copy.scene4.banner}
        </text>
      </g>
      <g transform="translate(790, 52)" filter="url(#cardShadow)">
        <rect x="-112" y="-19" width="224" height="38" rx="19" fill="#ffffff" stroke="#e5dfd7" strokeWidth="1.4" />
        <circle cx="-92" cy="0" r="4" fill="#16a34a" />
        <text x="6" y="4.5" textAnchor="middle" fontSize="11" fontWeight="800" fill="#0f172a">
          {copy.scene4.kpi}
        </text>
      </g>

      {/* Soft depth aisle silhouettes */}
      {[42, 224, 406].map((ax) => (
        <g key={ax} transform={`translate(${ax}, 116)`} opacity="0.28">
          <rect x="0" y="0" width="144" height="176" rx="8" fill="#e8dfd3" />
          <line x1="10" y1="46" x2="134" y2="46" stroke="#c9bba8" strokeWidth="2.5" />
          <line x1="10" y1="92" x2="134" y2="92" stroke="#c9bba8" strokeWidth="2.5" />
          <line x1="10" y1="138" x2="134" y2="138" stroke="#c9bba8" strokeWidth="2.5" />
        </g>
      ))}

      {/* Illuminated Promo End-Cap Display */}
      <g transform="translate(668, 108)" filter="url(#cardShadow)">
        <rect x="0" y="0" width="128" height="184" rx="12" fill="#ffffff" stroke="#ff6a00" strokeWidth="2.2" />
        <path d="M 0 12 Q 0 0 12 0 L 116 0 Q 128 0 128 12 L 128 34 L 0 34 Z" fill="url(#brandGrad)" />
        <text x="64" y="22" textAnchor="middle" fontSize="12.5" fontWeight="900" fill="#ffffff" letterSpacing="0.06em">
          PROMO −30%
        </text>
        <line x1="10" y1="78" x2="118" y2="78" stroke="#cbd5e1" strokeWidth="2.8" />
        <line x1="10" y1="124" x2="118" y2="124" stroke="#cbd5e1" strokeWidth="2.8" />
        <line x1="10" y1="170" x2="118" y2="170" stroke="#cbd5e1" strokeWidth="2.8" />
        <ProductPack kind="milk" x={28} y={62} scale={0.92} />
        <ProductPack kind="milk" x={52} y={62} scale={0.92} />
        <ProductPack kind="milk" x={76} y={62} scale={0.92} />
        <ProductPack kind="milk" x={100} y={62} scale={0.92} />
        <ProductPack kind="bread" x={32} y={108} scale={0.92} />
        <ProductPack kind="bread" x={64} y={108} scale={0.92} />
        <ProductPack kind="bread" x={96} y={108} scale={0.92} />
        <ProductPack kind="apple" x={28} y={154} scale={0.92} />
        <ProductPack kind="cheese" x={62} y={154} scale={0.92} />
        <ProductPack kind="cheese" x={96} y={154} scale={0.92} />
      </g>

      {/* Modern Checkout Lane + Cashier */}
      <g transform="translate(826, 198)" filter="url(#cardShadow)">
        <EditorialPerson x={84} y={94} topColor="#ede7dd" accent="#ff6a00" skin="#f3c6a5" hair="#3b2417" hairStyle="parted" scale={0.96} />
        <rect x="0" y="34" width="144" height="60" rx="10" fill="#0f172a" />
        <rect x="8" y="39" width="84" height="9" rx="3" fill="#334155" />
        {/* POS terminal */}
        <rect x="94" y="6" width="36" height="26" rx="4" fill="#1e293b" stroke="#475569" strokeWidth="1" />
        <rect x="98" y="10" width="28" height="18" rx="2" fill="#10b981" opacity="0.9" />
        <rect x="109" y="32" width="6" height="6" fill="#64748b" />
        {/* Moving items on conveyor belt */}
        <ProductPack kind="milk" x={22 + (beltShift % 20)} y={30} scale={0.78} />
        <ProductPack kind="bread" x={50 + (beltShift % 20)} y={32} scale={0.76} />
        {/* Clean vector scan pulse floating clearly above cashier */}
        {scanPulse && (
          <g transform="translate(114, -14)">
            <rect x="-24" y="-11" width="48" height="20" rx="10" fill="#15803d" />
            <IconCheck x={-10} y={-1} color="#ffffff" scale={0.72} />
            <text x="8" y="2.5" textAnchor="middle" fontSize="9.5" fontWeight="900" fill="#ffffff">
              +€
            </text>
          </g>
        )}
      </g>

      {/* Long Queue of 9 Editorial Shoppers Advancing Toward Display & Checkout */}
      {shoppers.map((sh, i) => {
        const sx = sh.x + Math.sin(t * 2.2 + i * 0.55) * 3.5;
        return (
          <g key={i}>
            <EditorialPerson
              x={sx}
              y={316}
              topColor={sh.top}
              skin={sh.skin}
              hair={sh.hair}
              hairStyle={sh.style}
              glasses={sh.glasses}
              pose={sh.cart ? 'pushCart' : 'walk'}
              t={t + i * 0.45}
              scale={0.92}
            />
            {sh.cart ? (
              <g transform={`translate(${sx + 27}, 288)`}>
                <path d="M -13 -19 L 13 -19 L 9.5 0 L -9.5 0 Z" fill="none" stroke="#64748b" strokeWidth="2" strokeLinejoin="round" />
                <line x1="-11" y1="-9.5" x2="11" y2="-9.5" stroke="#94a3b8" strokeWidth="1.2" />
                <line x1="-13" y1="-19" x2="-19" y2="-25" stroke="#ff6a00" strokeWidth="2.4" strokeLinecap="round" />
                <circle cx="-6.5" cy="5.5" r="2.8" fill="#1e293b" />
                <circle cx="6.5" cy="5.5" r="2.8" fill="#1e293b" />
                <ProductPack kind={sh.item} x={-1} y={-22} scale={0.72} />
              </g>
            ) : (
              <g transform={`translate(${sx + 18}, 286)`}>
                <path d="M -9 -8 L 9 -8 L 7.5 6 L -7.5 6 Z" fill="#ea580c" stroke="#9a3412" strokeWidth="1.1" strokeLinejoin="round" />
                <ProductPack kind={sh.item} x={0} y={-10} scale={0.66} />
              </g>
            )}
          </g>
        );
      })}

      {/* Refined Editorial Floating Callout Chips (No Emojis) */}
      <g transform={`translate(188, ${166 + Math.sin(t * 3.4) * 3.5})`} filter="url(#cardShadow)">
        <rect x="-72" y="-14" width="144" height="26" rx="13" fill="#ffffff" stroke="#fdba74" strokeWidth="1.4" />
        <circle cx="-55" cy="-1" r="4" fill="#ff6a00" />
        <text x="8" y="3" textAnchor="middle" fontSize="10.2" fontWeight="800" fill="#c2410c">
          {copy.scene4.bubble1}
        </text>
      </g>
      <g transform={`translate(458, ${160 + Math.cos(t * 3.6) * 3.5})`} filter="url(#cardShadow)">
        <rect x="-68" y="-14" width="136" height="26" rx="13" fill="#ffffff" stroke="#86efac" strokeWidth="1.4" />
        <IconCheck x={-48} y={-1} color="#15803d" scale={0.76} />
        <text x="9" y="3" textAnchor="middle" fontSize="10.2" fontWeight="800" fill="#166534">
          {copy.scene4.bubble2}
        </text>
      </g>

      {/* Bottom Queue Summary Pill */}
      <g transform="translate(500, 358)">
        <rect x="-272" y="-16" width="544" height="32" rx="16" fill="#0f172a" />
        <text x="0" y="4.5" textAnchor="middle" fontSize="12" fontWeight="800" fill="#ffffff">
          {copy.scene4.queueCaption}
        </text>
      </g>
    </g>
  );
}

/* ==================== ACT 5: EXECUTIVE IMPACT — EVERYBODY WINS! ==================== */

function SceneHappy({ u, t, copy }: { u: number; t: number; copy: ReturnType<typeof useT>['landing']['story'] }) {
  const pop = easeOutCubic(clamp01(u / 0.22));
  const chartDraw = easeOutCubic(clamp01((u - 0.1) / 0.45));
  const gaugeDraw = easeOutCubic(clamp01((u - 0.14) / 0.45));
  const starsLit = Math.min(5, Math.floor(easeOutCubic(clamp01((u - 0.12) / 0.4)) * 5.6));

  // Subtle refined geometric celebratory sparks
  const sparks = Array.from({ length: 18 }, (_, i) => ({
    x: 48 + ((i * 117) % 904),
    y: ((t * (26 + (i % 3) * 10) + i * 43) % 340) + 14,
    color: ['#ff6a00', '#2563eb', '#16a34a', '#f59e0b'][i % 4]!,
    r: 2.6 + (i % 2) * 1.2,
  }));

  const gaugeCirc = 2 * Math.PI * 20;

  return (
    <g>
      <circle cx="180" cy="180" r="200" fill="url(#blueOrb)" />
      <circle cx="500" cy="180" r="220" fill="url(#warmOrb)" />
      <circle cx="820" cy="180" r="200" fill="url(#greenOrb)" />

      {/* Subtle Floating Celebration Particles */}
      {sparks.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.r} fill={s.color} opacity="0.32" />
      ))}

      {/* 3 Executive Outcome Cards */}
      <g transform={`translate(0, ${(1 - pop) * 14})`} opacity={pop}>
        {/* 1. Suppliers Outcome Card */}
        <g transform="translate(36, 30)" filter="url(#cardShadow)">
          <rect x="0" y="0" width="292" height="290" rx="20" fill="#ffffff" stroke="#dbeafe" strokeWidth="1.6" />
          <rect x="18" y="18" width="106" height="24" rx="12" fill="#eff6ff" />
          <text x="71" y="33.5" textAnchor="middle" fontSize="10.8" fontWeight="800" fill="#1d4ed8">
            {copy.scene5.supplierTitle}
          </text>

          {/* Animated Smooth Area + Line Chart */}
          <g transform="translate(136, 16)">
            <rect x="0" y="0" width="138" height="74" rx="12" fill="#f8fafc" stroke="#e2e8f0" strokeWidth="1" />
            <path
              d="M 14 54 L 40 44 L 68 46 L 96 26 L 122 14 L 122 60 L 14 60 Z"
              fill="url(#areaGreen)"
              opacity={chartDraw}
            />
            <path
              d="M 14 54 L 40 44 L 68 46 L 96 26 L 122 14"
              fill="none"
              stroke="#16a34a"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="160"
              strokeDashoffset={160 * (1 - chartDraw)}
            />
            <circle cx="122" cy="14" r="4" fill="#16a34a" opacity={chartDraw} />
            <text x="69" y="68" textAnchor="middle" fontSize="10.5" fontWeight="900" fill="#15803d">
              {copy.scene5.supplierStat}
            </text>
          </g>

          <EditorialPerson x={98} y={232} topColor="#1d4ed8" skin="#f3c6a5" hair="#3b2417" hairStyle="parted" pose="celebrate" t={t} scale={1.06} />
          <EditorialPerson x={196} y={232} topColor="#d97706" skin="#f8d2b8" hair="#7c2d12" hairStyle="bob" pose="celebrate" t={t + 0.45} scale={1.02} />

          <line x1="22" y1="248" x2="270" y2="248" stroke="#f1f5f9" strokeWidth="1.2" />
          <text x="146" y="272" textAnchor="middle" fontSize="11.8" fontWeight="800" fill="#0f172a">
            {copy.scene5.supplierNote}
          </text>
        </g>

        {/* 2. Store Owners Outcome Card */}
        <g transform="translate(354, 30)" filter="url(#cardShadow)">
          <rect x="0" y="0" width="292" height="290" rx="20" fill="#ffffff" stroke="#fed7aa" strokeWidth="1.6" />
          <rect x="16" y="18" width="104" height="24" rx="12" fill="#fff1e5" />
          <text x="68" y="33.5" textAnchor="middle" fontSize="10.8" fontWeight="800" fill="#c2410c">
            {copy.scene5.storeTitle}
          </text>

          {/* Animated Sell-Through Ring Gauge */}
          <g transform="translate(128, 16)">
            <rect x="0" y="0" width="148" height="74" rx="12" fill="#fffaf5" stroke="#fde2c4" strokeWidth="1" />
            <g transform="translate(32, 37)">
              <circle cx="0" cy="0" r="20" fill="none" stroke="#fed7aa" strokeWidth="5" />
              <circle
                cx="0"
                cy="0"
                r="20"
                fill="none"
                stroke="#ff6a00"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray={gaugeCirc}
                strokeDashoffset={gaugeCirc * (1 - gaugeDraw)}
                transform="rotate(-90)"
              />
              {/* A tick, not a percentage: the story shows how it works, it does not claim results. */}
              <g opacity={gaugeDraw}>
                <IconCheck x={0} y={0} color="#c2410c" scale={1.3} />
              </g>
            </g>
            <text x="102" y="33" textAnchor="middle" fontSize="11.5" fontWeight="900" fill="#c2410c">
              {copy.scene5.storeStat}
            </text>
            <text x="102" y="49" textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#9a3412">
              {copy.scene5.sellThrough}
            </text>
          </g>

          <EditorialPerson x={98} y={232} topColor="#ede7dd" accent="#ff6a00" skin="#eec09d" hair="#3b2417" hairStyle="bun" pose="celebrate" t={t + 0.2} scale={1.06} />
          <EditorialPerson x={196} y={232} topColor="#e2e8f0" accent="#ff6a00" skin="#f5cba7" hair="#6b4226" hairStyle="short" glasses pose="celebrate" t={t + 0.65} scale={1.04} />

          <line x1="22" y1="248" x2="270" y2="248" stroke="#f1f5f9" strokeWidth="1.2" />
          <text x="146" y="272" textAnchor="middle" fontSize="11.8" fontWeight="800" fill="#0f172a">
            {copy.scene5.storeNote}
          </text>
        </g>

        {/* 3. Shoppers Outcome Card */}
        <g transform="translate(672, 30)" filter="url(#cardShadow)">
          <rect x="0" y="0" width="292" height="290" rx="20" fill="#ffffff" stroke="#bbf7d0" strokeWidth="1.6" />
          <rect x="18" y="18" width="106" height="24" rx="12" fill="#ecfdf5" />
          <text x="71" y="33.5" textAnchor="middle" fontSize="10.8" fontWeight="800" fill="#15803d">
            {copy.scene5.customerTitle}
          </text>

          {/* Animated 5 Vector Gold Stars */}
          <g transform="translate(136, 16)">
            <rect x="0" y="0" width="138" height="74" rx="12" fill="#fefce8" stroke="#fef08a" strokeWidth="1" />
            {[0, 1, 2, 3, 4].map((idx) => (
              <IconStar key={idx} x={25 + idx * 22} y={28} filled={idx < starsLit} scale={1.05} />
            ))}
            <text x="69" y="58" textAnchor="middle" fontSize="10.8" fontWeight="900" fill="#854d0e">
              {copy.scene5.customerStat}
            </text>
          </g>

          <EditorialPerson x={92} y={232} topColor="#be185d" skin="#f3c6a5" hair="#1c1917" hairStyle="bob" pose="celebrate" t={t + 0.35} scale={1.04} />
          <EditorialPerson x={198} y={232} topColor="#0f766e" skin="#d99e77" hair="#292524" hairStyle="parted" pose="celebrate" t={t + 0.8} scale={1.02} />

          {/* Structured Kraft Grocery Bag with Campaign Products */}
          <g transform="translate(145, 212)">
            <path d="M -7 -12 Q -7 -20 0 -20 Q 7 -20 7 -12" fill="none" stroke="#92400e" strokeWidth="1.8" />
            <rect x="-16" y="-12" width="32" height="30" rx="4" fill="#d97706" stroke="#92400e" strokeWidth="1.3" />
            <ProductPack kind="milk" x={-6} y={-14} scale={0.72} />
            <ProductPack kind="bread" x={7} y={-13} scale={0.72} />
          </g>

          <line x1="22" y1="248" x2="270" y2="248" stroke="#f1f5f9" strokeWidth="1.2" />
          <text x="146" y="272" textAnchor="middle" fontSize="11.8" fontWeight="800" fill="#0f172a">
            {copy.scene5.customerNote}
          </text>
        </g>
      </g>

      {/* Bottom Executive Summary Ribbon */}
      <g transform="translate(500, 354)" filter="url(#cardShadow)">
        <rect x="-274" y="-18" width="548" height="36" rx="18" fill="#0f172a" />
        <IconCheck x={-250} y={0} color="#22c55e" scale={1.05} />
        <text x="8" y="4.5" textAnchor="middle" fontSize="13" fontWeight="800" fill="#ffffff" letterSpacing="0.01em">
          {copy.scene5.caption}
        </text>
      </g>
    </g>
  );
}

/** On phones the whole 1,000-wide scene would leave its text about 4 px tall, so the scene is drawn about twice as
 * big and a camera pans across it, left to right, timed to where each scene's action is. */
const PHONE_VIEW_W = 560;
const PHONE_PANS: { from: number; to: number; x0: number; x1: number }[] = [
  { from: 0.14, to: 0.5, x0: 20, x1: 402 }, // supplier card, then full campaign composer cleanly framed
  { from: 0.15, to: 0.55, x0: 20, x1: 422 }, // supplier & hub, then all 4 store invite cards
  { from: 0.55, to: 0.76, x0: 14, x1: 428 }, // iOS mobile reply, then desktop web reply
  { from: 0.2, to: 0.72, x0: 16, x1: 424 }, // long shopper queue, then promo end-cap & checkout
  { from: 0.15, to: 0.85, x0: 20, x1: 424 }, // suppliers, store owners, shoppers
];
/** Where a scene looks settled: its parts have come in and it has not started to fade. */
const SETTLED = Math.round(SCENE_MS * 0.78);

export function StoryRecapAnimation({ embedded = false }: { embedded?: boolean }) {
  const copy = useT().landing.story;
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState<1 | 1.5>(1);
  const [elapsedMs, setElapsedMs] = useState(1400);
  // It redraws the whole scene every frame, so it runs only while it is on screen.
  const [onScreen, setOnScreen] = useState(true);
  const [phone, setPhone] = useState(false);
  const lastRef = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const s = params.get('story');
    const idx = Number(s);
    if (s !== null && Number.isInteger(idx) && idx >= 0 && idx < SCENE_COUNT) {
      setElapsedMs(idx * SCENE_MS + SETTLED);
      if (params.get('pause') === '1') setPaused(true);
    } else if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Starts still, on the last scene. Play still plays: the visitor asked for the motion.
      setPaused(true);
      setElapsedMs(4 * SCENE_MS + 3500);
    }
  }, []);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    // The last entry is the current state when a quick scroll queues more than one.
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? true));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 680px)');
    const update = () => setPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const running = !paused && onScreen;
  useEffect(() => {
    if (!running) {
      lastRef.current = null;
      return;
    }
    let raf = 0;
    const tick = (now: number) => {
      if (lastRef.current !== null) {
        const dt = Math.min(80, now - lastRef.current) * speed;
        setElapsedMs((prev) => prev + dt);
      }
      lastRef.current = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, speed]);

  const cycleMs = ((elapsedMs % TOTAL_MS) + TOTAL_MS) % TOTAL_MS;
  const sceneIdx = Math.floor(cycleMs / SCENE_MS);
  const u = (cycleMs - sceneIdx * SCENE_MS) / SCENE_MS;
  const timeSec = elapsedMs / 1000;
  const progressPct = (cycleMs / TOTAL_MS) * 100;

  // Smooth fade-in/fade-out envelope per act
  const sceneAlpha = u < 0.06 ? u / 0.06 : u > 0.95 ? (1 - u) / 0.05 : 1;

  // Playing, a jump starts the scene from the top; paused, it shows the scene settled, not half drawn.
  const jumpToScene = (idx: number) => {
    setElapsedMs(idx * SCENE_MS + (paused ? SETTLED : 420));
  };

  const pan = PHONE_PANS[sceneIdx]!;
  const viewX = pan.x0 + (pan.x1 - pan.x0) * easeInOutCubic((u - pan.from) / (pan.to - pan.from));
  const viewBox = phone ? `${viewX.toFixed(1)} 0 ${PHONE_VIEW_W} 390` : '0 0 1000 390';

  const card = (
    <div ref={cardRef} className="story-card" id="how-it-works" role="region" aria-label={copy.ariaLabel}>
      <div className="story-bar">
        <div className="story-bar-top">
          <div className="story-head">
            <span className="story-step-num">{sceneIdx + 1}/5</span>
            <strong>{copy.chapters[sceneIdx]}</strong>
          </div>
          <div className="story-controls">
            <button type="button" className="secondary small-button" onClick={() => setSpeed((s) => (s === 1 ? 1.5 : 1))}>
              {speed}×
            </button>
            <button type="button" className="secondary small-button" onClick={() => setPaused((p) => !p)}>
              {paused ? `▶ ${copy.play}` : `❚❚ ${copy.pause}`}
            </button>
          </div>
        </div>
        <span className="muted story-narration">{copy.narrations[sceneIdx]}</span>
      </div>

      <div className="story-progress" aria-hidden>
        <span style={{ width: `${progressPct}%` }} />
      </div>

      <div className="story-stage">
        <svg viewBox={viewBox} role="img" aria-label={`${copy.chapters[sceneIdx]}: ${copy.narrations[sceneIdx]}`}>
          <defs>
            <pattern id="stageDotGrid" width="22" height="22" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.1" fill="#d8cfc3" opacity="0.48" />
            </pattern>
            <linearGradient id="brandGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#c44f00" />
              <stop offset="100%" stopColor="#a83a00" />
            </linearGradient>
            <linearGradient id="areaGreen" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22c55e" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#22c55e" stopOpacity="0" />
            </linearGradient>
            <radialGradient id="warmOrb" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#ff6a00" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#ff6a00" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="blueOrb" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#2563eb" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="greenOrb" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#16a34a" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#16a34a" stopOpacity="0" />
            </radialGradient>
            <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="125%">
              <feDropShadow dx="0" dy="6" stdDeviation="8" floodColor="#0f172a" floodOpacity="0.06" />
            </filter>
            <filter id="deviceShadow" x="-12%" y="-10%" width="124%" height="126%">
              <feDropShadow dx="0" dy="10" stdDeviation="12" floodColor="#0f172a" floodOpacity="0.11" />
            </filter>
          </defs>

          {/* Clean architectural Nordic canvas */}
          <rect width="1000" height="390" fill="#fbf9f5" />
          <rect width="1000" height="390" fill="url(#stageDotGrid)" />

          <g opacity={sceneAlpha}>
            {sceneIdx === 0 && <SceneCreate u={u} copy={copy} />}
            {sceneIdx === 1 && <SceneInvite u={u} t={timeSec} copy={copy} />}
            {sceneIdx === 2 && <SceneReply u={u} t={timeSec} copy={copy} />}
            {sceneIdx === 3 && <SceneQueue u={u} t={timeSec} copy={copy} />}
            {sceneIdx === 4 && <SceneHappy u={u} t={timeSec} copy={copy} />}
          </g>
        </svg>
      </div>

      <ol className="story-chapters" aria-label={copy.chaptersLabel}>
        {copy.chapters.map((label, idx) => {
          const active = idx === sceneIdx;
          const done = idx < sceneIdx;
          return (
            <li key={label}>
              <button
                type="button"
                className={`story-chapter${active ? ' active' : ''}${done ? ' done' : ''}`}
                onClick={() => jumpToScene(idx)}
                aria-current={active ? 'step' : undefined}
              >
                <span className="story-chapter-idx">{idx + 1}</span>
                <span>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );

  if (embedded) return card;

  return (
    <section className="wrap story-section" aria-label={copy.ariaLabel}>
      <div className="section-title">
        <h2>{copy.title}</h2>
        <span className="muted">{copy.subtitle}</span>
      </div>
      {card}
    </section>
  );
}
