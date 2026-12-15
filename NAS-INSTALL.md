# HomeStay on fnOS

## Install an update

1. Finish saving any open forms and close HomeStay tabs. Push the reviewed code to `main`.
2. In fnOS **Docker → Containers**, start **homestay-source-pull** once. A stopped helper after a successful run is normal. Check its log for **HomeStay healthy** or **Already current**.
3. Open `/health` at the usual HomeStay address. Confirm `status` is `ok` and `release` matches the commit on `main`. Reload HomeStay and sign in after a change.

Pushing alone leaves the live version unchanged. The helper uses a fresh shallow checkout, stages only the runtime files, then switches the request marker atomically. It cannot access the books or the Docker socket. The running launcher checks the requested files and database before stopping the old server. It checks the new server's release and restores the working version on startup failure. An unchanged release skips the restart. A timeout means the helper could not confirm activation. Check the app logs and `/health`.

## Storage and permissions

Keep these folders on the NAS, outside Git. Restrict file access to the household administrator and the app account.

- `data/` holds `homestay.sqlite3`, `access.json` and up to 30 pre-save SQLite snapshots under `backups/`. Keep separate protected backups on the NAS.
- `releases/` holds the pinned launcher, `requested` commit and code directories. The app reads this folder. Only the source helper needs write access. Keep at least the active and previous releases.
- `update-state/` is private to the app. `active` is the latest confirmed release, `previous` its predecessor, `failed` the last failed attempt. The helper checks the running version through `/health` and needs no access to this folder.
- The helper's named `deploy-key` volume contains the private SSH key and verified `known_hosts`. Mount it read-only. Grant read-only repository access. Never copy the key into the app or repo.
- Keep local Compose values, profiles, exports, invoices and reports out of Git. Use a trusted home network. Plain HTTP traffic is unencrypted. Do not forward the port to the internet.

## First installation

For a new NAS, create a writable `data/` and an `app/` folder beside `docker-compose.yml`. Copy the runtime files into `app/`, preserving the inner `app/` and `vendor/` folders plus `server.py`, `nas_auth.py`, `booking_report.py`, `invoice_report.py` and `THIRD-PARTY.md`. Set `HOMESTAY_ORIGIN` to the exact home URL including port, without a trailing slash. Use the NAS account's user and group IDs. Set the household profile before entering records. For scanned invoices build `homestay-settlement-ocr:local` from `docker/invoices` and use that image.

Start the basic project. Open `/login`, copy the temporary key from `data/setup-key.txt` and create a unique 12–128 character household password. Until setup finishes the key changes on restart. The Mac and Windows launchers use an independent loopback-only database for testing.

## Enable manual updates on an existing installation

1. Preserve the original Compose configurations and old app. Confirm the household login is set up and the OCR image exists. Create `update-state/` beside `data/` with the app user's ownership. The helper needs a writable `releases/` directory.
2. Set up `docker/update/pull.yml` in the existing source project. Keep its project name and key volume. Set `HOMESTAY_PATH` to the absolute NAS folder, `HOMESTAY_REPOSITORY` to the SSH repository URL matching the verified host and port, and `HOMESTAY_ORIGIN` to the app's exact home URL. Recreate the helper once, preserving the volume. On first run expect **First release ready for HomeStay startup**.
3. Stop just HomeStay. Make a dated NAS copy of the stopped `data/` and Compose file. Leave the old application directory intact.
4. Use `docker/update/live.yml` in the existing app project beside `data/`. Retain the same user, image, port and origin. Fill in `HOMESTAY_PROFILE` using the exact household labels already recorded in the books. Recreate the app and check `/health` and the login page. A wrong data mount or incompatible records must be corrected before activating.
5. From then on use **Install an update** above. The launcher and Compose templates are pinned. Review and install changes to them separately. A change to system dependencies may require a new image.

Supply Compose variables from a private NAS environment file or replace the placeholders in the NAS editor. `HOMESTAY_PROFILE` is one JSON string, for example `'{"parties":["Partner A","Partner B"]}'`. The first and second labels correspond to the 70% and 30% shares. Optional defaults are four `units`, four legacy Booking.com `aliases`, six Airbnb `listings` (units 2, 3, 4, 1, then two unassigned) and `stock` rows in the starter inventory order. Each stock row holds new, in use, other receipts and an optional note. Existing saved mappings and inventory take priority. Never rename the parties in an existing ledger without a migration.

## Recovery

- If a deployment fails, compare `/health` with `update-state/active`. Fix the release and run the helper again. To request a known working version manually, stop the app, place the full compatible commit ID from `previous` in `releases/requested` and start the app. The matching directory must exist.
- For a forgotten password, stop HomeStay and rename `data/access.json` to `data/access.reset.json` after making a secure copy. Start the app and set a new password with `data/setup-key.txt`. Once signed in, move the old reset file to protected storage outside `data/`. Leave the database alone.
- To recover a snapshot, stop HomeStay, preserve the entire current data folder, test the snapshot separately and replace only `homestay.sqlite3` with the chosen snapshot. Preserve account files and permissions. Restoring older data loses later edits.
- This release reads earlier books and supports month-end checks in format 7. Older code may reject newer books. Keep a compatible app and matching data together. Rollback of code never automatically restores or replaces data.

Booking.com reservation reports supply stay details. Import the payout CSV with `Net` to record income. Review changed amounts and outstanding reservations before accepting them.
