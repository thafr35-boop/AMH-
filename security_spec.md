# AMH للمحاسبة — Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Strict Multi-Tenant Ownership**: Every accounting, inventory, IMEI, repair, installment, voucher, and party document belongs strictly to `ownerId == request.auth.uid`. Cross-tenant read, list, update, or delete is unconditionally forbidden (except verified platform admin `Thafr35@gmail.com`).
2. **Email Verification Gate**: All authenticated writes require `request.auth.token.email_verified == true`.
3. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` can never be altered after document creation. `createdAt` on create and `updatedAt` on create/update must equal `request.time`.
4. **Strict Key & Size Enforcement**: Every entity uses an `isValid[Entity](data)` blueprint checking `hasAll`, `hasOnly`, exact primitive types, enum allowlists, bounded string `.size()`, and bounded array `.size()` (items <= 150, partsUsed <= 20, schedule <= 48, lines <= 20, technicians <= 20).
5. **Path ID Hardening**: All single-document operations (`get`, `create`, `update`, `delete`) validate `isValidId(docId)` matching `^[a-zA-Z0-9_\-]+$` with `size() <= 128`.
6. **Terminal State Locking**: Once an `invoice` is `cancelled`, a `voucher` is `reversed`, an `installment` is `completed`, or a `repair` is `delivered`, non-admin updates are locked.
7. **PII Isolation**: Customer phone numbers and addresses in `parties`, `repairs`, and `installments` are readable strictly by `resource.data.ownerId == request.auth.uid` (or verified admin).

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Cross-Tenant Identity Spoofing**: Authenticated user A attempts to create an `accounts` doc with `ownerId: "user-B"`.
2. **Shadow Field Injection**: User A creates a `products` doc including undeclared ghost field `isAdminApproved: true`.
3. **Unverified Email Write**: User with `email_verified: false` attempts to create a `vouchers` doc.
4. **Spoofed Admin Email**: Attacker with `email: "Thafr35@gmail.com"` and `email_verified: false` attempts to read another user's `parties` PII.
5. **ID Poisoning Attack**: User A attempts to create `/repairs/<200-char-junk-id-with-spaces>` violating `isValidId()`.
6. **Client Timestamp Forgery**: User A creates an `invoices` doc with a backdated client timestamp instead of `serverTimestamp()` (`request.time`).
7. **Immutable Field Tampering**: User A updates an existing `parties` doc attempting to change `ownerId` or `createdAt`.
8. **Terminal State Bypass**: User A attempts to modify a `delivered` `repairs` doc or a `cancelled` `invoices` doc.
9. **Value Poisoning on Update**: User A updates `products.stockQty` with a string `"9999"` instead of a number.
10. **Array Bomb / Denial of Wallet**: User A creates an `invoices` doc with 160 items (exceeding max 150) or a 10KB `description` string.
11. **Blanket List Query Scraping**: User A runs an unscoped `list` query on `/parties` attempting to read User B's customers.
12. **Settings Cross-User Overwrite**: User A attempts to read or write `/settings/user-B`.
