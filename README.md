# Dental Tracker v3.9 · Midnight

[Open Dental Tracker](https://nicobeep.github.io/dental-tracker/)

**Upgrading on GitHub Pages** — Open the [previous tracker](https://nicobeep.github.io/dental-tracker/legacy/) in your original browser profile and export each account. Protect these plaintext backups. In the new tracker, create a separate account for each backup and use Restore with the backup password blank. Verify your records before using the new account. Local and hosted versions have separate browser storage.

For an existing v3 account, make an encrypted backup first. Stop the old launcher, extract this version into a fresh folder and start it in the same browser profile at http://127.0.0.1:8473/. Choose Unlock. Verify your records before retiring the old copy.
## Start and migrate

1. In v2, export a JSON backup for each account. Protect those files as plaintext. Keep v2 and the original backups until you verify the migration.
2. Extract this ZIP into a separate folder. With Python 3 installed, run `python3 start.py` on macOS or Linux, or `py start.py` on Windows. Keep the terminal open. The launcher serves the tracker on this computer at http://127.0.0.1:8473/ and opens the browser. Use a current Chrome or Edge browser and a regular profile. If the port is occupied, resolve the conflict before starting.
3. Enter a username using letters, numbers, periods, underscores or hyphens. Choose a unique passphrase of at least 12 characters and click **Create account**. Use **Unlock** on subsequent visits. There is no password reset.
4. Choose **Restore**, select the v2 JSON and leave the backup password blank. Check the patient count before confirming. Restore replaces all data for the current account. Import one v2 account per new account. Verify IDs, treatments, notes and recalls against v2. Undated legacy treatments show “Date unavailable.” The original v2 data stays in its existing storage.
5. Choose **Backup** and set an independent password. Store the encrypted file and password separately. Test recovery in a separate account. Repeat regularly and before every restore. Use **Lock** before leaving and Ctrl+C to stop the launcher.

## Daily use
- Double-click a treatment, visit or recall to edit it. On touchscreens, tap once. With a keyboard, focus the row and press Enter.

- Today lists appointments, high priority work and recalls through the next 14 days. Recalls marked Scheduled or Completed leave the open queue. Calendar bookings and recall status are independent. Update both when scheduling a recall.
- Calendar uses one shared schedule and local wall time. Select a day and book a visit. Cancelled visits remain in patient history. Edit or cancel existing entries from the timeline.
- Press / to search and Alt+N to add a patient. The four main pages stay in the sidebar or along the bottom on phones. Use the menu button for backup, restore, theme and lock on phones. Select a patient ID to view their profile. Use the arrow above the ID to go back to your previous list. Choose Notes to jump to the notes editor. Theme switches between light and dark.
- Open a patient to record alerts, add treatments, schedule follow-ups or manage recalls. Alerts are manual notes. No automated clinical checking is performed.
- Patient notes save an encrypted draft as you type. Wait for confirmation. Save notes commits it for the summary. Other forms require Save and are lost when locked.
- Undo reverses the last saved change, including restore, until another edit, draft or lock. Archived records remain in the recycle bin and backups. Restore them there. There is no permanent purge function.
- Print summary includes alerts and saved notes. Treatment plan lists unfinished treatments. Select Save as PDF in your browser. Protect printed and downloaded reports.

## Storage and limits

One local browser profile, one tab per account. No sync or server backup. Keep the same address and profile. Clearing browser data, private browsing, storage eviction or losing your password can cause loss. A different device requires an encrypted backup. V3 stores patient records in IndexedDB using AES-GCM and a PBKDF2-SHA256 key with 600,000 iterations. Usernames and record counts are visible locally. Data is decrypted in memory while unlocked. Automatic lock follows 10 minutes of inactivity. Keep the computer and browser profile secured.

This is a personal tracker. It has no multi-user audit trail or verified regulatory compliance. Use synthetic or de-identified records until your practice has reviewed security, privacy, retention and recovery requirements. The optional legacy SQLite converter produces plaintext JSON.

## Verification

Run `node test.cjs` for the model checks. For browser checks run `python3 browser_test.py` with the launcher running, Python Playwright and Chromium at /usr/bin/chromium. The script uses an isolated synthetic profile. Its performance comparison times 20 edits across 5,000 synthetic patients, comparing v2-style full cloning and localStorage writes with encrypted per-patient writes. It excludes startup and rendering. Results vary by device.
