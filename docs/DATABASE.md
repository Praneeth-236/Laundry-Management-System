# Database and data model

Washday uses MongoDB through Mongoose. A document is a JSON-like record stored in a collection. Mongoose schemas define the fields the application expects; MongoDB indexes enforce important uniqueness and lookup rules.

## Relationship view

```mermaid
erDiagram
    USER ||--o{ CLOTHING_ITEM : owns
    USER ||--o{ LAUNDRY_EVENT : records
    USER ||--o{ LAUNDRY_SESSION : starts
    USER ||--o{ REMINDER_OUTBOX : receives
    USER ||--o{ HANDOFF_REVIEW : reviews
    CLOTHING_ITEM ||--o{ LAUNDRY_EVENT : appears_in
    LAUNDRY_SESSION ||--o{ LAUNDRY_EVENT : groups
    HANDOFF_REVIEW o|--o| LAUNDRY_SESSION : assists
    USER {
        ObjectId _id
        string username
        string usernameNormalized
        string passwordHash
        string[] laundryDays
        string timezone
        boolean laundryRemindersEnabled
        string[] categories
    }
    CLOTHING_ITEM {
        ObjectId _id
        ObjectId owner
        string name
        string category
        string status
        string photoKey
        date lostAt
        date lastWashedAt
        date archivedAt
    }
    LAUNDRY_EVENT {
        ObjectId _id
        ObjectId owner
        ObjectId item
        ObjectId session
        date sentAt
        date returnedAt
        string status
    }
    LAUNDRY_SESSION {
        ObjectId _id
        ObjectId owner
        ObjectId[] events
        number expectedItemCount
        string status
        date startedAt
        date finishedAt
    }
    REMINDER_OUTBOX {
        ObjectId _id
        ObjectId owner
        string localDate
        string reminderType
        date dueAt
        string status
        number attempts
        date sentAt
    }
    HANDOFF_REVIEW {
        ObjectId owner
        string provider
        string model
        string[] photoHashes
        date consentedAt
        string status
        ObjectId[] selectedItemIds
        date expiresAt
    }
```

The actual schemas are in `server/src/models/`. The event collection is separate because a clothing item can have many laundry cycles over time. A reference from an event to an item avoids copying names into every history event; the history view populates the current item name and category.

## User document

`User` holds account identity, the bcrypt password hash, selected laundry weekdays, a saved IANA timezone, an opt-in reminder flag, and custom categories. `usernameNormalized` is lowercased for case-insensitive login. `passwordHash` is marked `select: false`, so normal user queries do not return it accidentally. Sign-in explicitly requests it.

The `usernameNormalized` unique index ensures two concurrent account-creation requests cannot claim the same username. Application checks provide a friendly error; the database index is the final authority.

## Reminder outbox document

`ReminderOutbox` stores an opted-in user's local laundry date, reminder type, due time, delivery state, retry count, and temporary claim lease. A unique `(owner, localDate, reminderType)` index prevents duplicate enqueue when several app instances evaluate the same 5:30 PM slot. An atomic `findOneAndUpdate` claim assigns one worker at a time. Old rows expire after 90 days. SMTP and MongoDB do not share a transaction, so delivery is at-least-once: a crash after SMTP accepts the message but before MongoDB records success can cause one retry.

## Photo handoff review document

`HandoffReview` records a consented AI-assisted intake draft: provider/model, hashes of the new photos, structured garment suggestions, candidate closet item IDs, confirmation state and expiration. New handoff photos are processed in memory and discarded; photo hashes are audit identifiers, not reversible copies. Drafts are owner-scoped, expire after 30 minutes, and once confirmed their metadata is retained for 90 days. The confirming `/laundry` request checks the active draft and creates the laundry session, events, clothing state updates, and draft confirmation in one transaction. No raw model output is trusted; it is parsed against a strict schema and IDs are mapped only to that resident's active closet.

## Clothing item document

`ClothingItem` has an `owner` ObjectId and a small state machine:

```text
available -> in_laundry -> available
available -> missing -> available
in_laundry -> missing
```

`archivedAt` is a soft-delete timestamp. Archiving hides the item from the active closet while retaining its laundry events. An item in laundry cannot be archived, which prevents the return flow from losing its item record.

The compound owner/name/category index uses a case-insensitive collation. A user can have similarly named clothes in different categories, while a duplicate name in the same category is rejected.

## Laundry event document

An event belongs to one owner and one item. Its state changes from `pending` to `returned` or `missing`. `sentAt` and `returnedAt` provide an audit trail that does not depend on the current item status.

New events also reference a `LaundrySession`. Older event documents may not have that reference; they remain in history and are not retroactively grouped into a session.

The partial unique index on `item` applies only while `status` is `pending`. Completed history rows may repeat an item; only one active laundry event is allowed for it. This protects the invariant even if two web requests race.

## Laundry session document

One session groups the item events created by a single handoff. `expectedItemCount` records how many pieces were handed in, `events` stores event IDs for that cycle, and `startedAt` / `finishedAt` delimit the return process. The API derives returned, missing, and unresolved counts from event statuses instead of maintaining a second counter that could drift.

`pending` and `needs_review` events remain unresolved. Returning an item or marking it missing resolves that event. When the last unresolved event is resolved, the controller marks the session `completed` in the same transaction as the item and event update. Repeat returns are rejected because the event is no longer in a resolvable state.

## Why updates use transactions

Sending a group writes the session, its item events, and each item's status. Returning a piece changes the item, event, and (when it is the final unresolved piece) its session status. Without a transaction, a process crash between writes could leave progress disagreeing with the closet or history.

`server/src/utils/transactions.js` wraps both writes in a MongoDB transaction. The same session object is passed to every Mongoose query in the transaction. If a validation, unique-index, or state check fails, MongoDB aborts all writes. A replica set is needed even for a one-node local database; the setup is in `docker-compose.yml` and `scripts/init-mongo-replica.js`.

## Session documents

`connect-mongo` writes login sessions to the `sessions` collection. The browser only receives a signed session identifier in an HTTP-only cookie. Session data itself is not stored in browser local storage.

## Query and index choices

- `User.usernameNormalized`: unique account lookup.
- `ClothingItem(owner, archivedAt, category, name)`: owner-scoped active inventory listing.
- `ClothingItem(owner, name, category)` with case-insensitive collation: duplicate prevention.
- `LaundryEvent(item)` partial unique for pending events: one active cycle per item.
- `LaundryEvent(owner, sentAt desc)`: owner history in newest-first order.
- `LaundrySession(owner, startedAt desc)`: recent return sessions for the signed-in resident.
- `User(laundryRemindersEnabled, emailVerifiedAt)`: locate verified residents who opted into reminder delivery.
- `ReminderOutbox(owner, localDate, reminderType)`: unique idempotency key; outbox delivery indexes support claims and TTL cleanup.
- `HandoffReview(expiresAt)`: TTL cleanup for abandoned photo reviews; `HandoffReview(owner, createdAt desc)` supports account export and audit history.

MongoDB aggregation groups clothing counts for the dashboard. Laundry history uses `populate` to read item name/category for display.

## Schema changes and remaining data operations

Mongoose continues to create required indexes at application startup so a missing index cannot silently weaken a running instance. The versioned migration runner records applied steps in `schema_migrations` and is intended for data/schema changes that need operator-controlled ordering. Its initial `001_baseline-indexes` migration records the existing index setup; it does not import the legacy text files or replace the startup index safety check.

Run one `npm run db:migrate` process at a time, after creating the database and before deploying a release with database changes. The runner applies pending migrations in ascending ID order and records each successful migration. Each migration must be safe to retry if a process stops after changing data but before the history record is written. Keep old migration files in source control so a database's history remains explainable. In `NODE_ENV=production`, add `-- --confirm-production` to the command only after taking a provider backup and confirming the target URI; the app configuration must also pass the `DEPLOYMENT_MODE=production` checks when that mode is selected.

Before collecting real user data, rehearse import from a copied sample of the old text-file data and complete the [backup/restore runbook](BACKUP_RESTORE.md). For a multi-instance deployment, move image files from local disk to private object storage and keep database backups outside the application container.
