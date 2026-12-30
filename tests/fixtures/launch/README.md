# Release recovery

Each vN directory freezes synthetic histories from a released build. Preserve every earlier directory. For a new release capture the native schema and rows before export and both actual downloaded backups. Check the expected values, native version and backup metadata independently. Run the launch cases against the production build before merging.

## If startup or an upgrade fails

1. Close all other Ledger windows and installed tabs to release blocked connections. Reconnect on the installed origin using the same browser profile. Keep its site data.
2. For an aborted migration, reopen the previous compatible release. Verify the old workout, settings and photos. For a committed newer version, deploy a compatible build on the installed origin and roll forward. An older bundle cannot read that database safely.
3. Before a future migration retain the previous production build and an independent downloaded export. Rehearse file recovery in a clean profile. Keep the installed database intact through recovery.

## Installed update rehearsal

Run the production build first. From the checkout under test run `npm run test:e2e` for the whole gate or `npm run test:e2e -- workout.upgrade` for the two-build case alone. The default previous revision is `origin/main`. To select an available local commit in PowerShell:

```powershell
$env:LEDGER_BASE_SHA = git rev-parse HEAD^
npm run test:e2e -- workout.upgrade
```

Use a clean checkout or stage the complete candidate first. The harness builds the selected commit and the Git index in separate temporary directories with each lockfile. It records the candidate tree ID alongside HEAD for staged changes. An HTML marker identifies the precached release, including when only tests changed. The browser runs on a disposable loopback port with synthetic profiles. The Playwright upgrade attachment records the builds and the last verified recovery step.

CI selects the pull request base or the pre-push main SHA and uses the checked-out tree as the candidate. A missing base or an identical build fails the check. On failure inspect the Playwright report and test results attached to the CI run.
