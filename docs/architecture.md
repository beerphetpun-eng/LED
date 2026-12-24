# Architecture

The local application separates domain rules, application workflow, infrastructure adapters, and HTTP presentation. React uses only the HTTP API.

```mermaid
flowchart LR
  UI[React explorer and sync settings] --> HTTP[Catalog HTTP]
  HTTP --> Sync[Sync application service]
  HTTP --> Repo[PostgreSQL repository]
  Sync --> Domain[Identity, retention and filter rules]
  Sync --> Ports[Source / Geocoder / Files / Repository ports]
  Ports --> Adapters[LED, LandsMaps, filesystem, PostgreSQL]
```

`createSyncService` receives repository, source, geocoder, files, geography and an injectable clock. It owns the single-job lock, scheduled runs, scope queue, background source verification, cancellation, progress, source errors and retention. Restarted work is marked interrupted; a new run safely upserts records again.

The LED adapter owns form preparation, pagination, red-row exclusion and detail extraction. The sync form has only geographical values; display filters never reach the adapter. A stable identity uses source sale lot, asset sequence, case and province. It deliberately distinguishes a new sale lot from a repeated fetch of the same listing.

For a broken property photo, the evidence adapter retries the exact observed same-origin PPKPicture resource once with the current browser session, without changing its path or following recovery redirects. Valid image bytes can be supplied back to that same image request, followed by the normal browser decode/settle checks. HTML error responses, missing files and denied requests remain failures with persisted response diagnostics; definite failures need not idle until the full image timeout. The application preserves unrelated warnings and user notes and clears image errors only after successful evidence recovery. Source-absent and red rows are retained without inventing pictures or changing the user's auction status.

PostgreSQL stores source JSON separately from user JSON. Upsert never writes user JSON on conflict. A per-run ledger records first/last seen and increments once per sync run, despite multiple progress callbacks. Superseded and expired evidence enters a durable file-GC queue in the same transaction as the data change. Only unreferenced allowlisted files within the evidence directory can be removed; failed deletions remain queued.

Retention uses the Bangkok calendar date and one calendar month after the latest valid auction date. Unknown/invalid schedules are retained. Manual protection always overrides expiry. Other exceptions come from saved settings.

LandsMaps returns coordinates and two evidence views after a bounded tile-loading wait. Facebook provides date-matched full originals from public posts, with separately cached case recognition and highlighted evidence. It never changes user auction status. Those adapters surface loading failures separately from genuine missing results.

`createFacebookWorkflow` owns the independent daily Facebook schedule, durable job state, separate photo and mapping actions, per-date targeting and single-flight receipts. The domain builds every date from the full current catalog, including hidden properties, and calculates authoritative photo completeness separately from property match coverage. Restarted or failed work retains a retry state. Transactional pruning removes only known-unused caption dates and queues originals after checking every retained source/shared-library reference; physical deletion rechecks references and preserves failed files for retry. An orphan-file failure is visible and does not prevent mapping.

The row-context adapter reads sequence and plaintiff independently of the expected property values and requires agreement across image profiles. Only a one-digit serial discrepancy with identical prefix (including E), year, sequence and normalized plaintiff can qualify, without a competing current case. Current catalog candidates are rechecked on reads, original image hashes bind the evidence, raw OCR/case numbers stay unchanged, and the displayed match retains the printed case and corroborating proof. Exact case matching remains primary.

The user JSON includes an independent hidden flag. Display queries exclude it by default and include it only with `showHidden=true`; source sync, expiry rules and shared Facebook date references use the full catalog. Autosaved preference patches do not touch the separately saved comment.

The LandsMaps adapter inspects the response to its normal browser form submission because the source renders a misleading not-found dialog for an HTTP 200 quota error. A domain `SourceRateLimitError` pauses the application queue for 302 minutes. `geoRetryAt` survives restart and is independent of the weekly LED schedule. Only exact geographic/deed matches reuse previously verified parcel evidence; no direct authenticated API calls or quota bypass is used.

HTTP writes require an application header and a recognized local origin or the exact HTTPS origin of the accepted remote request. The HTTP host adapter optionally accepts newly generated single-label Quick Tunnel hosts only on actual loopback connections carrying Cloudflare proxy headers. Host admission sets a request-specific origin, so a new tunnel can read data and use all write routes without changing a stored hostname; cross-site writes remain rejected. Configured authentication applies to both fixed and dynamic hosts. The composition root listens only on loopback and starts the scheduler. Credentials, retrieved records, evidence and build output stay out of Git. Reference geography is public, versioned data; a local cache can replace it without making the UI dependent on a live source form.

Unit tests cover boundaries and application ports. Database smoke verification checks actual upsert and annotation preservation. Live adapter smoke tests are explicit and excluded from CI.

`domain/facebook-stages` models announcement and result sets independently for each auction date. Both historical sets remain eligible, with caption-date and publication validation; future results are not due. The library reports verified album coverage and property mapping per set, while detail reads reuse the existing case index to expose only matching pictures in each set. Optional kind-scoped HTTP actions use the same workflow lock and same-origin guards. Discovery remembers visits per date/kind and prioritizes the least recently checked sets, then nearby auction dates, so a bounded pass does not repeatedly starve another set. The one-time policy backfill retains saved albums, source retry delays and mapping history. React's tag collapse stores presentation state independently of selected tag filters.

## Facebook case audit and verified evidence

The read-only case review use case classifies every catalog property against caption-date-eligible shared albums. It distinguishes future announcements, missing posts, incomplete albums, pending/unreadable OCR and literal case matches. New album collection automatically starts bounded OCR indexing; failed files retain a restart-safe retry cooldown.

The domain owns literal identifier normalization, contextual consensus, case review classification and verified-cell replacement. Infrastructure fits table cell borders and performs separate Thai/English/digit OCR. Versioned raw indexes remain independent of visual review records. The verified-reading adapter checks the current original SHA256 before applying a reviewed literal cell, replacing only that cell and keeping E significant. The composition root injects the same verifier into property reads and the full-catalog audit; source differences are displayed as findings, never guessed matches. Review records contain provenance and original-relative boxes and stay in private database state, outside Git.
