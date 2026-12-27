# Hosting

The app is hosted on Vercel. A merge to `main` publishes it to one fixed address. Pushed feature branches publish nothing. None of the checks below has been done yet.

## Set up (once, after this change is merged to main):

1. Sign in at vercel.com with GitHub, on the free Hobby plan.
2. Choose Add New, then Project, and import `jgbattung/ledger`. Choose the project name carefully: it normally sets the address. Leave the build settings as detected, add no environment variables, and leave Web Analytics and Speed Insights off. Deploy.
3. In the project's domain settings, copy the production address (`https://NAME.vercel.app`), not the longer address of a single deployment. Settle it now: workouts are stored per address, so changing it after installing means exporting a backup and restoring it at the new address.
4. Send Claude the address so it is recorded in `.gsd/project-context.md`.

## Check it

Run these in Windows PowerShell. Put your own address in the first line.

```powershell
$site = "https://NAME.vercel.app"
curl.exe -I "$site/"
curl.exe -I "$site/levels"
curl.exe -I "$site/exercises/db/ab-roller"
curl.exe -I "$site/sw.js"
curl.exe -I "$site/rest-notification-sw.js"
curl.exe -I "$site/manifest.webmanifest"
curl.exe -I "$site/exercises/Ab_Roller/0.jpg"
curl.exe -I "$site/assets/missing.js"
curl.exe -I "$site/exercises/none/0.jpg"
```

| Path | Status | Content type | Cache-control |
|---|---|---|---|
| `/` | 200 | `text/html` | `max-age=0`, `must-revalidate` |
| `/levels` | 200 | `text/html` | `max-age=0`, `must-revalidate` |
| `/exercises/db/ab-roller` | 200 | `text/html` | not checked |
| `/sw.js` | 200 | a JavaScript type, not `text/html` | `max-age=0`, `must-revalidate` |
| `/rest-notification-sw.js` | 200 | a JavaScript type, not `text/html` | `max-age=0`, `must-revalidate` |
| `/manifest.webmanifest` | 200 | `application/manifest+json`, not `text/html` | `max-age=0`, `must-revalidate` |
| `/exercises/Ab_Roller/0.jpg` | 200 | `image/jpeg` | not checked |
| `/assets/missing.js` | 404, and the body is not the app | not checked | not checked |
| `/exercises/none/0.jpg` | 404, and the body is not the app | not checked | not checked |

A 401 or a redirect to a Vercel login means Deployment Protection covers the production address: turn it off for production. Any other mismatch: send Claude the output before installing.

## Check publishing

Push any feature branch after the import and confirm that Deployments shows nothing new for it. After the next merge to `main`, confirm a new Production deployment appears at the same address.

## Install on the phone

1. If an earlier local copy of the app holds workouts to keep, export a backup from it first.
2. On Wi-Fi, open the address in Chrome on the S23 Ultra and install the app.
3. Open it and keep it open while about 99 MB downloads.
4. Turn on airplane mode, close and reopen the app, and log a set. If it does not open or photos are missing, reconnect and give the download longer.
5. Restore the backup if there is one.

## If the first deployment fails

Send Claude the error. The photos total about 99 MB, close to a 100 MB limit Vercel documents for command-line uploads.
