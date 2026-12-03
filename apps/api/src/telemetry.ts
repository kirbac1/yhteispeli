// OpenTelemetry tracing for the API and worker.
// Exports to Azure Application Insights when APPLICATIONINSIGHTS_CONNECTION_STRING is set,
// or OTLP when OTEL_EXPORTER_OTLP_ENDPOINT is set. In local dev/tests without either, tracing
// stays a no-op so startup stays instant and logs stay quiet.
import { context, propagation, SpanStatusCode, trace, type Attributes, type Span } from '@opentelemetry/api';
import { AzureMonitorTraceExporter } from '@azure/monitor-opentelemetry-exporter';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';

export interface TelemetryHandle {
  shutdown(): Promise<void>;
}

export function startTelemetry(defaultServiceName: string): TelemetryHandle {
  const appInsights = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING?.trim();
  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!appInsights && !otlpEndpoint) {
    return { shutdown: async () => {} };
  }

  const traceExporter = appInsights
    ? new AzureMonitorTraceExporter({ connectionString: appInsights })
    : new OTLPTraceExporter();

  const sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME?.trim() || defaultServiceName,
    }),
    traceExporter,
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) => req.url === '/health',
      }),
      new PgInstrumentation(),
    ],
  });

  sdk.start();
  return { shutdown: () => sdk.shutdown() };
}

const tracer = trace.getTracer('yhteispeli');

export function currentTraceparent(): string | null {
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent ?? null;
}

export function withExtractedTrace<T>(traceparent: string | null, fn: () => Promise<T>): Promise<T> {
  if (!traceparent) return fn();
  const parent = propagation.extract(context.active(), { traceparent });
  return context.with(parent, fn);
}

export function withSpan<T>(
  name: string,
  attributes: Attributes,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, { attributes }, async (span) => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.recordException(error as Error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).message });
      throw error;
    } finally {
      span.end();
    }
  });
}
