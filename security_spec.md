# PakWay Firestore Security Specification

## 1. Data Invariants
1. **Default Deny**: All unmatched paths in Firestore are strictly denied (`allow read, write: if false`).
2. **Valid Document IDs**: Every document ID path variable (`articleId`, `settingId`, `userId`, `docId`, `orderId`, `adminId`) must satisfy `isValidId(id)` (`1..128` chars matching `^[a-zA-Z0-9_\-]+$`).
3. **PII Isolation**: User email, phone number, street address, and postal code live strictly under `/users/{userId}/private/info` and are readable/writable only by `isOwner(userId)` or `isAdmin()`.
4. **No Self-Assigned Admin Privileges**: Users creating `/users/{userId}` can only choose `role` in `['buyer', 'rider']` and cannot write to `/admins/{adminId}`.
5. **Order Ownership & Immutable Provenance**: An order in `/orders/{orderId}` can only be created with `buyerUid == request.auth.uid`, `status == 'Pending Admin Review'`, `marketplaceOpen == false`, and `serverCreatedAt == request.time`. `buyerUid` and `serverCreatedAt` are immutable on updates.
6. **Terminal State Lock**: Once an order reaches `'Delivered'` or `'Rejected by Admin'`, non-admin clients cannot mutate the order.
7. **Admin-Only Catalog & Fees**: Only verified admins (`isAdmin()`) may create, update, or delete `/articles/{articleId}` or write `/settings/riderFeeConfig`.
8. **Secure List Queries**: `allow list` on `/orders` enforces `isAdminEmail() || resource.data.buyerUid == request.auth.uid || resource.data.assignedRiderUid == request.auth.uid || resource.data.marketplaceOpen == true` without `get()`/`exists()` calls.

## 2. The "Dirty Dozen" Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Unauthenticated Order Creation**: Anonymous client attempts `create` on `/orders/PW-1001`.
2. **Identity Spoofing on Order Create**: Signed-in user `uidA` tries creating `/orders/PW-1002` with `buyerUid: "uidB"`.
3. **State Shortcutting on Order Create**: Buyer creates `/orders/PW-1003` skipping admin approval with `status: "Payment Verified - Proceed with Purchase & Dispatch"`, `marketplaceOpen: true`.
4. **Shadow Field Injection on Order Create**: Buyer sends all valid order fields plus `isAdminOverride: true` (blocked by `hasOnly`).
5. **Privilege Escalation on User Profile**: User tries writing `/users/{uid}` with `role: "admin"` or writing `/admins/{uid}`.
6. **Cross-User PII Read**: Signed-in `uidA` tries `get` on `/users/uidB/private/info`.
7. **Unverified Email Admin Spoof**: User token has admin email string with `email_verified: false`.
8. **Rider Hijack on Assigned Order**: Unassigned rider `uidC` tries updating an order already locked to `assignedRiderUid: "uidB"`.
9. **Locked Product Price Tampering**: Rider attempts to modify `riderQuotedProductPriceUSD` after `riderQuotedProductPriceUSD` is already set.
10. **Non-Admin Article Injection**: Regular buyer tries `create` or `delete` on `/articles/art-101`.
11. **Oversized ID / Resource Poisoning**: Client attempts `setDoc` on `/orders/` with a 500-char ID or 10KB `title` string.
12. **Blanket Collection Scrape**: Non-admin user attempts `getDocs(collection(db, 'orders'))` without a `where` constraint matching `buyerUid`, `assignedRiderUid`, or `marketplaceOpen == true`.
