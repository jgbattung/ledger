# Cloud backup setup

Cloud backup uses two Supabase projects, `ledger-test` and `ledger-prod`. Only one account, yours, can use each. The app shows the cloud controls in test builds only, and nothing is uploaded yet. Nothing below has been done yet.

Run the commands in Windows PowerShell, from the project folder. Use only the publishable key, which starts with `sb_publishable_`. Never put a secret key (`sb_secret_`) or the `service_role` key in a file, a variable or a chat. There is one exception: to reset a [lost password](#lost-password) you type a temporary secret key at a hidden prompt, and delete the key afterwards. It still never goes in a file, an environment variable or a chat. Set no variables in Vercel until LG-080.

## Set up (once for `ledger-test`, then once for `ledger-prod`)

1. Sign in at supabase.com and create the project on the Free plan. Keep the database password and the owner's password in a password manager, not on the phone. The Free plan allows two active projects.
2. Create the private storage and its rules. `PROJECT_REF` is the `NAME` part of the project's address, `https://NAME.supabase.co`. Read the dry run before running the last command, and never add `--include-seed`.

   ```powershell
   npm run supabase -- login
   npm run supabase -- db push --remote=PROJECT_REF --dry-run
   npm run supabase -- db push --remote=PROJECT_REF
   ```

3. In the Authentication settings, turn off **Allow new users to sign up** and **Allow anonymous sign-ins**, and save. Reload the page and confirm both are still off. Do this before running any check.
4. Under Authentication, Users, choose Add user, then Create new user. Enter your email and a password, and leave **Auto Confirm User** on. Copy the user's ID.
5. In the SQL editor, make that user the owner. Replace `USER_ID` with the ID. Until this runs, nobody has access.

   ```sql
   insert into private.backup_owner (user_id) values ('USER_ID');
   ```

6. On `ledger-test` only, create a second user the same way, with another email and password. The check uses it to prove that another account is refused, and will not run without it. Do not make it the owner.

## Check access

The check reads the project's signup settings first and stops if signup is open. It then adds and removes one small synthetic copy. It also tests access to synced records but stores none, because nothing can remove one from the account. It signs out only its own sessions, so a signed-in phone stays signed in. On `production` it never attempts a signup.

The project URL and publishable key are in the project's Connect dialog. The publishable key is also under Settings, API Keys.

Enter the values for this PowerShell window only. Run each password line on its own: pasted together with other lines, the prompt takes the next line as the password.

For `ledger-test`:

```powershell
$env:CLOUD_TARGET = 'test'
$env:CLOUD_URL = 'https://PROJECT_REF.supabase.co'
$env:CLOUD_PUBLISHABLE_KEY = 'PUBLISHABLE_KEY'
$env:CLOUD_OWNER_ID = 'USER_ID'
$env:CLOUD_OWNER_EMAIL = 'OWNER_EMAIL'
$env:CLOUD_OTHER_EMAIL = 'SECOND_EMAIL'
```

```powershell
$env:CLOUD_OWNER_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Owner password' -AsSecureString)).Password
```

```powershell
$env:CLOUD_OTHER_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Second account password' -AsSecureString)).Password
```

For `ledger-prod`, set `CLOUD_TARGET` to `production` with that project's values, and only the first of the two password lines. Leave out both `CLOUD_OTHER_` variables.

Then run the check, and clear the values whether it passed or failed:

```powershell
npm run cloud:check
```

```powershell
Remove-Item Env:CLOUD_*
```

## Try it in the app (`ledger-test` only)

1. Create `.env.cloud-test` in the project folder. Git ignores it.

   ```
   VITE_BACKUP_ENV=test
   VITE_SUPABASE_URL=https://PROJECT_REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=PUBLISHABLE_KEY
   VITE_BACKUP_OWNER_ID=USER_ID
   ```

2. Run `npm run dev:cloud` and open `http://localhost:5175`.
3. Under More, Data & export, sign in, reload the page and confirm you are still signed in, then sign out.

`npm run dev:cloud:local` is a separate version on port 5176, for the local stack (`npm run cloud:start`). It ignores `.env.cloud-test`. After pulling a new migration, an existing local stack needs `npm run supabase -- migration up`.

## Lost password

The app has no password reset. These steps change the password of the same user through the project's admin API, so the existing copies stay reachable. Never delete and recreate the user: the copies belong to the user's ID, and a new user cannot reach them. Never put a password in the SQL editor.

1. In the project's dashboard, under Settings, API Keys, create a new secret key only for this, for example named `password_reset`. Under Authentication, Users, copy the owner's user ID.
2. Replace `PROJECT_REF` and `USER_ID`, then paste the whole block into PowerShell. It asks for the secret key, then the new password. Both stay inside the block and are gone when it ends.

   ```powershell
   & {
     $ErrorActionPreference = 'Stop'
     $key = [Net.NetworkCredential]::new('', (Read-Host 'Secret key' -AsSecureString)).Password
     $password = [Net.NetworkCredential]::new('', (Read-Host 'New password' -AsSecureString)).Password
     $body = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json @{ password = $password }))
     Invoke-RestMethod -Method Put -Uri 'https://PROJECT_REF.supabase.co/auth/v1/admin/users/USER_ID' -UserAgent 'ledger-setup' -Headers @{ apikey = $key } -ContentType 'application/json' -Body $body | Out-Null
     'Password changed'
   }
   ```

3. Delete that secret key in the dashboard, whether the change worked or not. Then sign in with the new password and save it in the password manager.

Do not trim the block. Supabase refuses a secret key sent with a browser's user agent, and PowerShell's default looks like one, hence `-UserAgent`. The answer holds your email, hence `Out-Null`. Windows PowerShell 5.1 otherwise changes accented letters, hence the UTF-8 body. `Stop` keeps a failed change from printing "Password changed".

## Later

- **Paused project:** a Free project pauses after a week without use. The phone keeps working. Resume the project in the Supabase dashboard.
