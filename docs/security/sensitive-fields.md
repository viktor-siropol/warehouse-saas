# Contact storage adapter

Supply an authenticated request context, a server-selected model and a tenant-scoped
record identity. Enforce business write permissions before calling seal.
Normalize the input and pass only the changed contact fields. Save the returned
patch in one transaction. A null clears a field. Omitted properties stay unchanged.
A full reader must pass open the same trusted identity. Workers get a fixed mask
without a key request and no shipping snapshot. Even phone suffixes are hidden.
Re-encrypt a shipping snapshot under the order identity. Never copy ciphertext.

This adapter is staged. It is not enabled for production reads or writes.
Review column capacity, equality filters, uniqueness, search, projections, exports,
jobs, migration and restore before activating it. Existing plaintext needs an
explicit migration path. Never silently treat failed decryption as legacy data.
The string format is whenc:1: followed by the canonical JSON from the adapter.
API key hashes and webhook secret references are outside the field allowlist.

The optional local PostgreSQL probe uses a temporary table and rolls back.
Run it only with the verified local Docker context and the test container.
