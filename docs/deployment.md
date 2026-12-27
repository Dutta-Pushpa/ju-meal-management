# Deployment and CI/CD

A push to `main` puts the site online on an Azure VM. Nothing else deploys.

> **সংক্ষিপ্ত:** `main` ব্রাঞ্চে পুশ করলে পরীক্ষা, ইমেজ তৈরি এবং ডিপ্লয় স্বয়ংক্রিয়ভাবে হয়।

## Pipelines

| Workflow                                  | Trigger                             | Purpose                              |
| ----------------------------------------- | ----------------------------------- | ------------------------------------ |
| [ci.yml](../.github/workflows/ci.yml)     | Push to `development`, pull request | Checks and tests, never a deployment |
| [cd.yml](../.github/workflows/cd.yml)     | Push to `main`                      | The same checks, then deploys        |
| [load.yml](../.github/workflows/load.yml) | Nightly, or manual                  | JMeter load test                     |

CI runs formatting, lint, type-check, the server and client tests, the Postman
collections, and the job **Production images and rollback**: it builds the real
images, deploys them on the runner with the real script, and proves that a
broken release is rolled back.

## What happens on a push to main

1. All CI checks run. If one fails, nothing is deployed.
2. Two images are built from the [Dockerfile](../Dockerfile), tagged with the
   commit, and pushed to the GitHub Container Registry.
3. GitHub connects to the VM with SSH and runs
   [deploy.sh](../deploy/deploy.sh), which downloads the images, applies
   database migrations once, starts the new version and waits until it is healthy.
4. If it does not become healthy, the previous version is started again and the
   run is marked as failed.

| Container | Image   | Reachable from | Job                                                  |
| --------- | ------- | -------------- | ---------------------------------------------------- |
| `web`     | Caddy   | The internet   | Serves the React site, forwards `/api` and `/health` |
| `api`     | Node 22 | `web` only     | The API, connected to the managed Neon database      |

## Files on the VM

Everything is in `/opt/ju-meal`. `compose.yml` and `deploy.sh` are replaced by
each deployment. These two are made by hand and stay:

`app.env` holds the secrets (`chmod 600`):

```bash
NODE_ENV=production
DB_SSL=true
LOG_PRETTY=false
TRUST_PROXY=true
CORS_ORIGIN=http://20.255.50.193
DATABASE_URL=...          # pooled Neon address (host contains -pooler)
DATABASE_ADMIN_URL=...    # direct Neon address, used by migrations
JWT_SECRET=...            # openssl rand -hex 32
ADMIN_KEY=...             # needed to register as an administrator; openssl rand -hex 32
```

Write values without quotes. `.env` holds what is not secret:

```bash
IMAGE_PREFIX=ghcr.io/dutta-pushpa/ju-meal-management
SITE_ADDRESS=:80
```

## GitHub secrets

**Settings > Secrets and variables > Actions > New repository secret**

| Secret               | Value                                                   |
| -------------------- | ------------------------------------------------------- |
| `DEPLOY_HOST`        | Address of the VM                                       |
| `DEPLOY_USER`        | User on the VM                                          |
| `DEPLOY_SSH_KEY`     | Private half of an SSH key used only by GitHub          |
| `DEPLOY_KNOWN_HOSTS` | Output of `ssh-keyscan -t ed25519 <host>`, checked once |

The registry needs no secret. Never commit any of these values.

## Before the site is public

The demo passwords are in the public README. Change them, or deactivate those
accounts, in the database the site uses. `npm run db:seed` refuses to run with
`NODE_ENV=production`.

## Everyday commands on the VM

```bash
cd /opt/ju-meal
export TAG=$(cat .release)              # the release that is online
docker compose ps                       # state
docker compose logs --tail 100 api      # log of the API
SKIP_PULL=1 bash deploy.sh <old commit> # go back to an earlier release
```

A rollback changes the application, not the database, so a migration must also
work with the version before it. The VM keeps
the current release and the one before it. To return further, revert the commit on `main` instead.

## Adding HTTPS

Without HTTPS, passwords travel unencrypted. A certificate needs a name:

1. In Azure open the VM's public IP, **Configuration**, and set a DNS name
   label. Or point your own domain at the address.
2. Allow inbound TCP 443 in the VM's network settings. Keep 80 open.
3. On the VM set `SITE_ADDRESS` in `.env` to the name, without `http://`, and
   `CORS_ORIGIN` in `app.env` to `https://` and the name.
4. Run `SKIP_PULL=1 bash deploy.sh "$(cat .release)"`.

Caddy then gets and renews the certificate and redirects HTTP to HTTPS.
