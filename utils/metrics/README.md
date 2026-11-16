# Prometheus metrics

The metrics of the peppol package. They're registered in Core's registry and
served by Core's `/metrics` endpoint: see `packages/core/lib/metrics/README.md`
for the endpoint, its configuration and deployment.

- `send-document.ts` — the metrics for the send document endpoint.

## Wiring

The endpoint only needs two calls (see `api/send-document.ts`):

- `trackSendDocument` — mounted with `server.use()` ahead of both send routes, so it runs first. The MCP server's `send_document` runs it first too (`mcp/sending.ts`), so its sends count as requests like the API's.
- `recordSendDocumentDelivery({ ... })` — just before the success response.

## Exposed metrics


| Metric                                  | Type      | Labels                                  |
| --------------------------------------- | --------- | --------------------------------------- |
| `peppol_send_document_requests_total`   | counter   | `network`, `outcome`, `status`          |
| `peppol_send_document_duration_seconds` | histogram | `network`, `outcome`                    |
| `peppol_send_document_in_flight`        | gauge     | —                                       |
| `peppol_send_document_deliveries_total` | counter   | `network`, `channel`, `document_type`   |


`outcome` is one of `success`, `replayed` (a retry under an `Idempotency-Key`
answered with the first send's response, whatever its status),
`idempotency_refused` (a request its `Idempotency-Key` refused before it ran: an
invalid key, a key used for another request, or a repeat while the first is
running or without a response to repeat), `unauthorized`, `rejected` (4xx),
`delivery_failed` (422) and `error` (5xx).

`network` separates real customer traffic from the rest, mirroring the branch in
the endpoint itself:

| Value        | Team state                            | What happens                                    |
| ------------ | ------------------------------------- | ----------------------------------------------- |
| `production` | not playground, test network off      | Real AS4 onto the production Peppol network.    |
| `test`       | test network on (playground or not)   | Real AS4 onto the Peppol test network.          |
| `playground` | playground, test network off          | Simulated, never leaves our own system.         |
| `unknown`    | —                                     | Request failed auth, so no team was resolved.   |

`in_flight` is deliberately unlabelled: it is incremented before the auth
middleware has resolved the team, so it could not be decremented under the same
label.

## Queries

Each app server keeps its own in-process counters, so aggregate across
instances in Grafana, e.g.:

Always filter on `network="production"` for alerting, otherwise playground and
test traffic will mask (or fake) real problems:

```promql
sum(rate(peppol_send_document_requests_total{network="production",outcome="error"}[5m]))
histogram_quantile(0.95, sum by (le) (rate(peppol_send_document_duration_seconds_bucket{network="production"}[5m])))
sum by (channel) (rate(peppol_send_document_deliveries_total{network="production"}[5m]))
```

Drop the filter, or group `by (network)`, when you want to see all traffic:

```promql
sum by (network) (rate(peppol_send_document_requests_total[5m]))
```
