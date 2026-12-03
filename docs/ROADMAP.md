# Product and engineering roadmap

## Product direction

Start with the day-to-day personal laundry workflow that works for a hostel resident or anyone in a shared home. Then solve the larger shared-room problem: prevent wasted trips, clarify which machines are free, and give residents a fair way to coordinate access.

The detailed next-generation workflow is tracked in [PRODUCT_PLAN.md](PRODUCT_PLAN.md). It deliberately builds a reliable manual handoff and return session before adding computer-vision suggestions.

## Current MERN milestone

- Personal accounts, secure server-side sessions, CSRF protection.
- Clothing inventory, search, custom categories, and private photos.
- Configurable weekday schedule.
- Laundry status and per-item event history.
- Persisted return sessions with per-cycle received/expected progress.
- Optional Google OpenID Connect sign-in, gated on server credentials, with password login kept available.
- Transactional status changes and a responsive React experience.
- Learning documentation mapped to the source code.

## Milestone 1: interview-quality engineering baseline

- Expand automated coverage with session lifecycle edge cases; CI checks upload validation and concurrent laundry state transitions against a replica set.
- Add lint/format tooling and CI for install, tests, and production build.
- Rehearse import from old text-file data on a copied sample; the versioned database migration runner and baseline index migration are now implemented.
- Configure provider-managed database and object-storage backups and complete a staging restore rehearsal using [the backup runbook](BACKUP_RESTORE.md).
- Add a seed/demo-data command that only runs in development.
- Add polished screenshots and a short architecture walkthrough recording; a free-tier live demo is now available with fictional data only.

## Milestone 2: make one-hostel shared laundry useful

- Add hostel/workspace membership and roles.
- Model laundry rooms and machines with operational statuses (available, in use, out of service).
- Add reservation/queue rules with server-side fairness limits and conflict-safe updates.
- Add issue reports for broken machines and lost laundry.
- Add occupancy timers and clear notifications, with user-controlled notification preferences.

## Milestone 3: deploy for real users

- Configure SMTP for email verification and password recovery; account export/deletion are implemented, with privacy/retention terms still to be written.
- Configure private object storage in production and rehearse upload, read, archive, account deletion, and backup/restore behavior.
- Add staff accounts and admin tools for hostel laundry operations.
- Use managed MongoDB with backups, TLS, least-privilege credentials, monitoring, structured logs, and an incident response contact.
- Run security review and recovery drills before a wider launch.

## Portfolio release bar

- Clean clone-to-run setup and a reproducible npm lockfile.
- CI is green for lint, tests, and a production build.
- Demo data and screenshots make the workflow easy to understand without sharing real resident data.
- README describes actual shipped features and known gaps honestly.
- Interview guide follows at least one feature from React state to database write and back.
