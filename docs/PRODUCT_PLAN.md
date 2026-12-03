# Washday product plan

This plan turns Washday from a manual clothing tracker into a guided laundry handoff and return system for hostel residents and shared homes. The order matters: the reliable workflow comes first, then computer vision assists it.

## Product promise

Residents should be able to photograph a pile of clothes, confirm the pieces Washday recognizes from their closet, hand over a sealed laundry bag, and later scan returned pieces one by one. Washday should show what has been received, what is still expected, and what needs attention.

AI suggestions are never accepted silently. Every uncertain match has a confirmation step and every workflow has a manual fallback. A photo is evidence for a suggestion, not proof that an item is present.

## Feasibility decisions

| Request | Decision | First safe implementation |
| --- | --- | --- |
| Photograph 10 or more clothes before sending | Implementable | Upload one image or a small set of images; detect candidate garments; match against the resident's active closet; confirm the selection before creating a laundry cycle. |
| Identify pieces from the closet | Implementable with confidence limits | Use the resident's private closet photos and metadata as the candidate set. Return `matched`, `uncertain`, and `not_found` results with confidence and a reason. |
| Analyze clothes while they are removed from the return bag | Implementable as guided live scanning | Capture one item per camera step, classify it against the expected in-laundry set, and update progress immediately. Keep manual selection and QR fallback. Continuous video recognition is a later experiment. |
| Know that nothing is missing | Partly implementable | Show `returned`, `still expected`, and `needs review`. The system can prove that every expected item was scanned; it cannot prove an unseen item is physically absent. |
| Reminder at 5:30 PM on assigned laundry day | Implementable | Store timezone and reminder preferences, enqueue an idempotent reminder for the user's local 17:30, and send through a transactional email provider. |
| Gmail login | Implementable | Add Google Identity Services/OIDC for sign-in with `openid`, `email`, and `profile`. Do not request Gmail mailbox access for login. |
| Send reminders through the user's Gmail account | Possible but not the default | Requires Gmail OAuth consent and the `gmail.send` scope. Use a transactional sender for the product by default; request Gmail send access only as an explicit opt-in. |
| Trademarked, non-vibe-coded UI | Implementable | Establish a small Washday design system, then redesign the handoff and return flows around one strong action per screen. Generate visual directions before coding the final UI. |

## Delivery checklist

### Phase 0 — product and design foundation

- [x] Write the resident journey: prepare bag → hand over → receive → resolve exceptions.
- [x] Define the state machine: `available`, `selected`, `in_laundry`, `returned`, `missing`, `needs_review`.
- [x] Choose the warm editorial direction: off-white surfaces, ink/indigo structure, and orange handoff accents. The current CSS tokens are the first implementation of this direction.
- [ ] Design mobile-first screens for Handoff, Live Return Scan, Missing Items, and Reminder Settings.
- [ ] Add accessibility rules: keyboard operation, visible focus, reduced motion, camera permission explanation, and non-camera fallback.

### Phase 1 — make the manual workflow excellent

- [x] Replace the current checkbox-heavy laundry page with a two-step Handoff flow.
- [x] Add a review step showing selected pieces and a clear confirmation action before creating a cycle.
- [x] Add a ReturnSession document with expected event IDs, counts, and started/finished times. Free-form operator notes remain for a later staff workflow.
- [x] Add an explicit `needs_review` outcome instead of forcing a false returned/missing decision.
- [x] Add tests for partial return, duplicate return attempts, and session completion. Network retry behavior for camera scans remains for the scanning phase.

### Phase 2 — bulk photo intake

- [x] Add a private upload endpoint for a handoff photo set with size, type, and quota limits (1–5 files, 5 MB each, five requests per account per day).
- [x] Send images to an image-capable classifier through a server-side Gemini adapter; never expose provider keys in React.
- [x] Match detections only against the signed-in resident's active closet.
- [x] Return structured candidates: item ID, visual label, uncalibrated confidence band, normalized bounding box, and review reason.
- [x] Build a confirmation UI where the resident accepts, rejects, or selects another closet item; confirmation is still explicit.
- [x] Store selected IDs, photo hashes, provider/model metadata and suggestions for auditability; raw intake photos are not retained by Washday.
- [ ] Add a provider-free fake adapter for tests and local learning.
- [ ] Pilot detection accuracy on a labeled set before treating suggestions as reliable.

**Privacy and limits:** the Gemini API key is optional and stays server-side. Free-tier Gemini API content may be used to improve Google products, so use synthetic photos for free-tier development. Configure paid API access and review current provider terms before sending real residents' photos. Closet reference photos and garment metadata are also sent to the provider. The app stores only uploaded-photo hashes and suggestions, with review drafts expiring after 30 minutes unless confirmed (90 days).

### Phase 3 — guided return scanning

- [ ] Add camera permission and capture UI using one item per step.
- [ ] Limit the candidate set to the current return session's expected items.
- [ ] Show progress such as `6 of 10 returned`, confidence, and the remaining expected pieces.
- [ ] Require confirmation below the confidence threshold.
- [ ] Make scan actions idempotent so retries cannot return an item twice.
- [ ] Add a manual picker and a printed/QR fallback for poor lighting or similar garments.
- [ ] Finish the session only when every expected item is returned or explicitly marked missing/needs review.

### Phase 4 — identity and reminders

- [x] Add Google OAuth callback, state/nonce validation, verified email mapping, and account-linking rules.
- [x] Keep password login and recovery available as an alternative; Google-only accounts can add a password after recent sign-in.
- [x] Add an IANA timezone and opt-in reminder setting to profile; send at `17:30` local time.
- [x] Add a durable MongoDB outbox with a unique key `(user, local_date, reminder_type)`, an atomic worker lease, and bounded retries.
- [x] Send through SMTP and record delivery status without logging message contents; users can pause reminders in Profile.
- [x] Test local weekdays, different UTC offsets, DST transitions, cancellation, and email content. Delivery is at-least-once if SMTP accepts a message immediately before a process crash.

### Phase 5 — production release

- [ ] Configure private object storage for handoff and closet photos.
- [ ] Configure model-provider limits, spend alerts, redaction/retention, and failure fallback.
- [ ] Configure SMTP, Google OAuth credentials, HTTPS redirect URIs, and secret rotation.
- [ ] Run backup/restore and account deletion drills including stored images and AI metadata.
- [ ] Add monitoring for scan latency, classifier failures, reminder delivery, and unresolved return sessions.
- [ ] Pilot with fictional data, then a small consenting hostel group before wider launch.

## Data model additions

```text
LaundrySession (implemented)
  owner, events[], expectedItemCount, source, handoffReview, status, startedAt, finishedAt

HandoffReview (implemented)
  owner, provider, model, photoHashes[], consentedAt, suggestions[], status, selectedItemIds[]
  laundrySession, expiresAt, confirmedAt
  suggestions[{ description, category, box2d, candidateItemIds[], confidenceBand, reviewReason }]

ReturnSession
  owner, handoffId, expectedItemIds[], returnedItemIds[], status
  scans[{ itemId, imageKey, confidence, method, scannedAt }]
  startedAt, finishedAt, notes

ReminderOutbox (implemented)
  owner, localDate, reminderType, dueAt, status, attempts, nextAttemptAt, leaseUntil, sentAt
  unique(owner, localDate, reminderType); expire after 90 days
```

`ReturnSession` is the planned computer-vision scanning model. The current `LaundrySession` groups manual item events and derives progress from those events; it does not store camera scans.

## What we should build first

1. Phase 1 manual Handoff and Return session, because it creates the correct data model and user experience without model uncertainty.
2. Phase 4 Google sign-in and 17:30 reminders, because they remove repeated manual work and are independent of computer vision.
3. Phase 2 bulk photo suggestions with a fake adapter and review UI.
4. Phase 3 guided return scanning, followed by a measured pilot and accuracy evaluation.

This ordering keeps the product useful even when camera permissions, lighting, provider quotas, or model confidence are imperfect.
