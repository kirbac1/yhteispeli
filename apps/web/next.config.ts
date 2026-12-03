import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@yhteispeli/contracts'],
  // A self-contained server for the container image (apps/web/Dockerfile). Tracing from the
  // repo root takes in the workspace packages and lays the output out as
  // .next/standalone/apps/web/server.js.
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
};

export default config;
