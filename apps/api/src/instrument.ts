// Must be imported first in entrypoints (server.ts, worker.ts) so OpenTelemetry patches
// http and pg before those modules are evaluated.
import { startTelemetry } from './telemetry';

export const telemetry = startTelemetry(process.env.OTEL_SERVICE_NAME?.trim() || 'yhteispeli-api');
