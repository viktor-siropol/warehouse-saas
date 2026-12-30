# Contact data access policy

This policy defines the intended behavior. Each endpoint must be wired and tested before it is considered protected.

| Class | Examples | Read rule |
| --- | --- | --- |
| Operational | Tenant-scoped record ID, code, active flag | Return only as required by the workflow. |
| Potentially identifying | Customer or supplier display name, order references | Use only where needed. Keep out of diagnostic logs. |
| Restricted contact | Contact name, email, phone, postal and shipping addresses | Apply the resource permission below, including nested records. |
| Credentials | Passwords, hashes, bearer tokens, API key material, signing secrets | Omit from business responses and logs. Existing issuance routes may disclose the newly issued credential once. |

Use the authenticated user and the server-loaded membership for the requested organization. Query by organization first. Reject a missing membership, mismatched user, foreign record or unknown role. Never merge a raw row back into a projected response.

Owners, admins and managers have customers:contact:read and suppliers:contact:read. Workers see a fixed mask, except for the final two digits of phone numbers with at least seven digits. Missing values stay null. Masked strings must never be written back as contact data. Contact read permissions do not authorize writes, exports or access via integration keys.

For diagnostics use request IDs, operation names, status codes and timings. Exclude raw request bodies, authorization headers, cookies, query values, personal details and exception payloads. Treat exports, audits, notifications and nested order projections as separate review surfaces.
