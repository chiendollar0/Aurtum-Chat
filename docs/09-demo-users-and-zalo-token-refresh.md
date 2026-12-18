# Demo users and Zalo token refresh

## Provision three demo users

Run this once from a trusted local machine after applying `schema.sql` on a new project, or migrations `002_multi_user_rls.sql` and `003_security_hardening.sql` on an existing project. The script creates:

| Email | Role |
|---|---|
| `admin@pyincc.com` | admin |
| `agent1@pyincc.com` | agent |
| `agent2@pyincc.com` | agent |

It does not contain default passwords. Supply three different passwords (at least 16 characters) without putting them in shell history:

```bash
read -rsp 'Admin password: ' DEMO_ADMIN_PASSWORD; printf '\n'
read -rsp 'Agent 1 password: ' DEMO_AGENT1_PASSWORD; printf '\n'
read -rsp 'Agent 2 password: ' DEMO_AGENT2_PASSWORD; printf '\n'
export DEMO_ADMIN_PASSWORD DEMO_AGENT1_PASSWORD DEMO_AGENT2_PASSWORD

export SUPABASE_URL='https://<PROJECT_REF>.supabase.co'
read -rsp 'Supabase service-role key: ' SUPABASE_SERVICE_ROLE_KEY; printf '\n'
export SUPABASE_SERVICE_ROLE_KEY
node scripts/create-demo-users.mjs

unset SUPABASE_SERVICE_ROLE_KEY DEMO_ADMIN_PASSWORD DEMO_AGENT1_PASSWORD DEMO_AGENT2_PASSWORD
```

The script confirms each Auth user and profile role, does not print passwords, and exits nonzero for failed accounts. If an email is already registered, resolve it in Supabase Auth rather than rerunning with a different password; the script never silently resets existing credentials. Rotate the demo passwords or remove the accounts after testing.

## Store and rotate Zalo OA tokens

For fresh projects, `schema.sql` creates `public.zalo_tokens`. On existing projects, apply `004_zalo_token_storage.sql` after `003_security_hardening.sql`. RLS is enabled, API access is revoked from `anon` and `authenticated`, and only `service_role` can access the table. Do not put tokens in `app_settings` or expose them to the client.

Seed the current access/refresh token pair once in Supabase SQL Editor:

```sql
insert into public.zalo_tokens (id, access_token, refresh_token)
values (1, '<ACCESS_TOKEN>', '<REFRESH_TOKEN>')
on conflict (id) do update
set access_token = excluded.access_token,
    refresh_token = excluded.refresh_token,
    updated_at = now();
```

Set the server-side secrets and deploy the functions as described in [Zalo setup](./03-zalo-setup.md). `refresh-zalo-token` requires the long random `REFRESH_TRIGGER_SECRET` header even though it is deployed with `--no-verify-jwt`; an unset secret disables the endpoint. The token response is persisted atomically as one row. The Zalo access token is read from this service-role-only table by both messaging functions; the old `ZALO_OA_ACCESS_TOKEN` secret is retained only as a migration fallback.

Add these GitHub Actions Secrets:

| Secret | Value |
|---|---|
| `SUPABASE_URL` | `https://<PROJECT_REF>.supabase.co` |
| `REFRESH_TRIGGER_SECRET` | The same long random value configured in Supabase |

The workflow runs every 12 hours and can also be started manually from **Actions → Refresh Zalo OA Token → Run workflow**. It serializes scheduled/manual invocations and no longer needs `GH_PAT`, `SUPABASE_ACCESS_TOKEN`, or a refresh-token GitHub secret.

Verify the response is `{"ok":true,...}` and check `updated_at` without displaying token contents:

```sql
select id, updated_at
from public.zalo_tokens
where id = 1;
```
