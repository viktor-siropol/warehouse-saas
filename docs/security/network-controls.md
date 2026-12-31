# Network controls

The API uses API Gateway HTTP API. The default stage has a target of 20 requests per second and a burst of 40. Check the stage and access logs after each release. The authentication limiter runs per process. Neither limiter guarantees a global ceiling across all clients and Lambda instances.

A regional WAF association is unavailable for this HTTP API. No Web ACL or Shield Advanced subscription is provisioned here. Before adding an edge distribution, design origin access controls so clients cannot bypass the edge via the default API endpoint. Review cost, client IP handling, and rollback before changing DNS. Investigate sustained increases in 429, 5xx, latency and Lambda throttles using aggregate metrics and request IDs. Never copy session data into tickets.

## Delivery

Outbound requests require an explicitly configured host and validated public IPv4 answers. The transport pins the selected IP and verifies the TLS server name. It does not follow redirects. An isolated Lambda has no route to a public webhook recipient. Keep public delivery disabled until an approved egress path exists. Do not broaden the shared Lambda group for this purpose.

## Diagnostics

The optional warehouseRejectedFlowLogs CDK context flag adds VPC REJECT records in CloudWatch Logs with seven-day retention. The default is off. These records include network identifiers and addresses. Limit access to authorized operators. Do not share raw records. Use aggregate counts by interface, direction, time window and port to correlate failures with security groups and network ACLs. Check delivery status, allow for publication delay and investigate skipped records before drawing conclusions. A rejected flow alone does not identify a specific rule. Review charges before enabling. The log group may be retained when the stack resource is removed.

## Web policy

The Web policy restricts framing, forms, base URIs and embedded objects. It does not implement script nonces. Test authentication, redirects and forms before tightening script or connection sources. Check the deployed login response after release.
