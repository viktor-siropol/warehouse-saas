# Performance and resilience

## Local benchmark

The 2026-12-31 run at e88edbf used the NestJS API on loopback and a disposable PostgreSQL container. Two synthetic owners had 64 warehouses each. The fixture added 4,000 audit rows. Each endpoint received four warm-up reads, then 100 measured reads per concurrency level. Each worker waited for the response body before issuing the next request. No measured request failed. The percentile estimator uses nearest rank.

| Route | Concurrent clients | p50 ms | p95 ms | p99 ms | Requests/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ready | 1 | 1.2 | 1.5 | 1.7 | 835.7 |
| Ready | 3 | 2.1 | 2.5 | 8.5 | 1345.1 |
| Ready | 6 | 5.3 | 8.6 | 17.1 | 1062.4 |
| Warehouses | 1 | 3.8 | 5.2 | 6.0 | 258.0 |
| Warehouses | 3 | 5.0 | 7.6 | 9.4 | 555.6 |
| Warehouses | 6 | 8.2 | 11.8 | 13.9 | 689.0 |
| Dashboard | 1 | 4.2 | 6.1 | 6.6 | 221.9 |
| Dashboard | 3 | 7.8 | 12.2 | 26.8 | 367.3 |
| Dashboard | 6 | 15.0 | 21.5 | 22.2 | 377.5 |

All nine groups met the local p95 targets of 100 ms for readiness and 250 ms for the business views. Dashboard throughput increased only 2.8% from three to six clients while p95 rose from 12.2 to 21.5 ms. Repeat with representative data volumes, longer steady-state runs and multiple trials before sizing capacity. A hundred observations per group provide limited tail precision. The results exclude the public network, Lambda cold starts, Vercel and production traffic.

## Query and connection review

The audit lookup used AuditLog_organizationId_createdAt_idx at 0.012 ms. The warehouse example sorted a sequential scan at 0.102 ms across a small fixture. Keep existing indexes until representative plans show a repeatable bottleneck. Compare buffers, row estimates and execution time before adding write overhead.

Client sessions sampled every 50 ms rose from one to ten and remained at ten immediately after load. The local maximum was 100. Sampling can miss peaks. Measure idle decay and sustained demand before changing pool settings. For production, budget each database-using function separately. Multiply its possible concurrent environments by its per-environment pool cap, include workers and maintenance clients, and preserve administrative headroom. Verify actual database limits and concurrent workload before increasing concurrency. Do not extrapolate database limits from the local instance.

## Operational checks

Use a rolling 30-day window for the proposed availability objective of 99.9% of gateway requests without a 5xx response. Compute one minus total 5xx divided by total requests over aligned intervals. Treat absent traffic or incomplete telemetry as unknown. Report 4xx and throttles separately. For a proposed latency objective, track gateway p95 below 500 ms in at least 99% of eligible five-minute windows with at least 100 requests. Report the number of eligible windows. These are review targets pending production validation.

During an incident, inspect gateway traffic, 5xx, latency, Lambda errors, throttles and concurrency alongside RDS connections, CPU and freeable memory. Verify actual alarm dimensions, thresholds, missing-data behavior, enabled actions and notification delivery. Confirm the affected release and correlate request identifiers without logging tokens, payloads or customer records. If database saturation is likely, reduce nonessential concurrency and investigate slow or blocked queries before changing limits. Do not retry non-idempotent operations blindly.

The local drill observed a PostgreSQL lock timeout while liveness remained available. A blocked warehouse read completed after rollback. A separate statement timed out, the connection was reusable, and readiness and dashboard reads passed. These checks cover transient database contention. Region failure, sustained overload and complete database loss require separate exercises.
