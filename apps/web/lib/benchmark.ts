'use client';

import { useEffect, useState } from 'react';

// The shape bench/deadline-rush.ts writes to docs/benchmark.json.
export interface Summary {
  requests: number;
  perSecond: number;
  p50: number;
  p95: number;
  p99: number;
  statuses: Record<string, number>;
}
export interface Benchmark {
  ranAt: string;
  setup: { stores: number; inFlight: number; api: string; postgres: string; machine: string };
  deadlineRush: { writes: Summary; reads: Summary; lostUpdates: number };
  confirmDuringReplies: { replies: Summary; confirms: Summary; tornTotals: number };
  twoWritersOneReply: { saves: Summary; pairs: number; oneWinnerOneConflict: number; lostUpdates: number };
  totals: { requests: number; serverErrors: number; busy503: number; lostUpdates: number; tornTotals: number };
}

export function useBenchmark(): Benchmark | null {
  const [bench, setBench] = useState<Benchmark | null>(null);
  useEffect(() => {
    fetch('/docs/benchmark.json')
      .then((r) => (r.ok ? r.json() : null))
      .then(setBench, () => setBench(null));
  }, []);
  return bench;
}

