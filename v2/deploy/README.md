# Profit.Doctor on the Dell (retired), behind Cloudflare

> **Retired 2026-12-01.** profit.doctor now runs on Cloudflare (Worker + container, `../deploy/cloudflare/`) with the database on Neon.
> Deploy: `sh v2/deploy/ship.sh`. This runbook is kept for running the stack on a machine again.

## Label photos on Cloudflare

Set `AI_URL` to `https://profit.doctor/internal/ai/label` and set a dedicated
`AI_SECRET` on the Worker. The Worker passes both to the container. Set
`LABEL_MODEL` on the Worker to override the default Workers AI model.

Before first use of the default Llama 3.2 vision model, accept Meta's terms
once for the Cloudflare account by sending `{"prompt":"agree"}` to the model.
Follow [Cloudflare's license acceptance instructions](https://developers.cloudflare.com/workers-ai/guides/tutorials/llama-vision-tutorial/#1-agree-to-metas-license).

The Dell runs the app and its database. A **Cloudflare Tunnel** gives it an
HTTPS address with no router port-forwarding and no certificates to manage:

- **Now (since 2026-11-29):** **https://profit.doctor** (and www). Cloudflare zone
  `profit.doctor`, DNS CNAMEs to the Dell's named tunnel `ee7e30a4-…` (user unit
  `cloudflared.service`, `~/.cloudflared/config.yml` ingress → `http://127.0.0.1:4100`).
  Mail to any `@profit.doctor` address forwards via Cloudflare Email Routing (catch-all).
- **Fallback:** the compose quick tunnel still serves a temporary
  `https://….trycloudflare.com` link (`./url.sh` prints it).

HTTPS isn't optional: phones only open the camera on a secure site, so a plain
`http://192.168.x.x` on the shop Wi-Fi can't scan. **R2** keeps the nightly
backups off the machine.

Nothing listens on the LAN. The database has no published port. The app is on
`127.0.0.1:4100` (the Dell itself, for debugging) and the tunnel.

| File | |
|---|---|
| `start.sh` | start everything in the background and print the address (writes `.env` on the first run) |
| `url.sh` | print the address the app is on right now |
| `compose.yaml` | the stack: `db`, `app`, `cloudflared`, and an on-demand `backup` job |
| `.env.example` | every setting; `.env` is never committed |
| `reset.sh` | wipe the beta back to a fresh install (backs up first, keeps the link) |
| `update.sh` | back up, pull, rebuild |
| `autodeploy.sh` | run by a timer: `update.sh` whenever the branch has a new commit |
| `backup/` | the backup image: `pg_dump`, checked readable, copied to R2 |
| `restore.sh` | replace the live database from a backup, then prove the books |
| `drill.sh` | restore a backup into a scratch copy and prove it, leaving live data alone |
| `systemd/` | the nightly backup timer and the auto-deploy timer |

## 1. The machine

Ubuntu 24.04 LTS. **For a demo, only Docker (the last item) is needed.** The
rest keeps the app up unattended through power cuts and updates, which matters
once the business depends on it.

- **BIOS:** set *AC Recovery* (Power Management) to **Power On**, so the Dell
  comes back after a power cut.
- **Never sleep:**
  ```bash
  sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
  ```
  On a laptop, also ignore the lid:
  ```bash
  sudo mkdir -p /etc/systemd/logind.conf.d
  printf '[Login]\nHandleLidSwitch=ignore\n' | sudo tee /etc/systemd/logind.conf.d/profitindex.conf
  ```
  It applies on the next reboot. With the sleep targets masked, the Dell can't
  suspend in the meantime anyway.
- **Security updates install themselves:**
  ```bash
  sudo apt install -y unattended-upgrades && sudo dpkg-reconfigure -plow unattended-upgrades
  ```
- **Docker Engine and the compose plugin.** If `docker compose version` already
  works (Ubuntu's own `docker.io` and `docker-compose-v2` packages work fine),
  keep it: this step is only for a machine without Docker. From Docker's own
  apt repository:
  ```bash
  sudo apt-get update && sudo apt-get install -y ca-certificates curl git
  sudo install -m 0755 -d /etc/apt/keyrings
  sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  sudo chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo usermod -aG docker "$USER"    # then log out and back in
  ```

## 2. Start it

```bash
sudo git clone -b profitindex https://github.com/alexthebinary/stockroom.git /opt/stockroom
sudo chown -R "$USER" /opt/stockroom
cd /opt/stockroom/v2/deploy
./start.sh
```

The first build takes a few minutes. Then it prints the address:

```
The app is at:   https://some-random-words.trycloudflare.com
```

Everything runs in the background and restarts on its own, so you can close
the terminal. `./url.sh` prints the address again at any time.

- **Clone location:** it matters only for the backup timer (`systemd/`).
- **Private repository:** clone with a GitHub token or a read-only deploy key.
- **After merge:** once v2 is merged, clone `main` instead of the branch.
- **Packing-slip reader:** to turn it on, put `ANTHROPIC_API_KEY=…` in `.env`
  and run `./start.sh` again.
- **Help chat** calls the clarify Worker (Workers AI) when `CLARIFY_URL` and
  `CLARIFY_SECRET` are set. The Dell's local model was retired on 2026-11-09,
  so `LOCAL_LLM_URL` is left empty. `llm-relay` in `compose.yaml` is unused;
  removing it is optional.

**About the temporary link:**

- **It changes whenever the tunnel restarts:** a reboot of the Dell, a crash,
  or an update that brings a new tunnel version. Run `./url.sh` and send the
  new link around. `./reset.sh` and ordinary updates keep it.
- **Testers shouldn't *Add to Home Screen* yet.** An installed app is tied to
  its address, so it would break when the link changes. A browser tab is fine.
- **It's Cloudflare's free test service:** no uptime promise, and about 200
  requests at once. That's plenty for a handful of testers.
- **Your domain brings the bot filtering and rate limit** in section 4. The
  temporary link doesn't have them.

## 3. Sharing the beta

1. **Set it up once yourself.** Open the link and go through the setup wizard
   (company, a few team names such as *Demo Clerk* and *Demo Accounting*, then
   **Add minimal sample data**). The wizard runs only once, so testers land on
   *Who's working?* instead. There they tap a name or add themselves.
2. **Send testers the link.** They scan a barcode with their phone:
   *Receive a delivery*, then point the camera at it. Whoever plays
   accounting opens the draft bill, adds freight, and *holds to post*.
3. **Wipe it between rounds of testing:** `./reset.sh` (it backs up first,
   and the link stays the same), then do step 1 again.

The link isn't listed by search engines (the app sends `noindex`), but anyone
who has it can use the beta, and change its data. That's fine for test data.
Before real stock and real bills go in, run `./reset.sh`, move to your own
domain, and consider the 5-minute email login under *Plainly stated*.

## 4. Your own domain (when ready)

All in the Cloudflare dashboard, on the account that has your domain.

**The tunnel.** Zero Trust → Networks → Tunnels → *Create a tunnel* →
*Cloudflared* → name it `profitindex` → choose *Docker* and copy the token
(the long string after `--token`). Then add a public hostname (newer
dashboards call it a *published application route*):

| Subdomain | Domain | Service |
|---|---|---|
| `beta` | your domain | `HTTP` · `app:4100` |

`app:4100` is the app's name on the compose network, which cloudflared shares.
The subdomain is yours to choose.

**Switch over.** Paste the token into `.env` as `TUNNEL_TOKEN=…`, then:

```bash
docker compose up -d      # only the tunnel restarts; the data stays
./url.sh                  # confirms it is on your own domain
```

Send testers the new link. It's permanent, so *Add to Home Screen* is fine
from now on. To go back to a temporary link, empty `TUNNEL_TOKEN` and run
`docker compose up -d` again.

**Abuse filtering** (free):

- Security → Bots → **Bot Fight Mode** on. If a phone ever sees "blocked"
  errors, turn this off first.
- Security → WAF → **Rate limiting rules** → create:
  - *If* `(http.request.method ne "GET" and starts_with(http.request.uri.path, "/api/"))`
  - *with the same* IP
  - *more than* **150 requests per 10 seconds** → **Block** for 10 seconds.

  A whole shop on one Wi-Fi shares an IP, so the limit is generous. A phone
  that was offline sends its queued scans in a burst, and retries if it is
  held back.

## 5. Backups

They work as soon as the app does: dumps are kept on the Dell. Copying them
off the machine needs a free Cloudflare R2 bucket, and that doesn't need your
domain.

**The bucket.** R2 → *Create bucket* `profitindex-backups`. Then:

- In the bucket's settings, add an *object lifecycle rule*: delete objects
  after **90 days**.
- R2 → *Manage API tokens* → *Create API token*: **Object Read & Write**,
  limited to that one bucket. Put the Access Key ID, the Secret Access Key, and
  your Account ID (shown on the R2 overview) in `.env` as the `R2_*` values.

**The nightly timer:**

```bash
sudo cp systemd/profitindex-backup.service systemd/profitindex-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now profitindex-backup.timer
sudo systemctl start profitindex-backup          # one now, to see it work
journalctl -u profitindex-backup -n 20           # "dumped …" then "copied to r2:…"
```

Check that the file appears in the R2 bucket. Every night at 02:30 a dump is
written to `deploy/backups/` (the newest 14 are kept), checked readable, and
copied to R2 (kept 90 days). If the Dell was off at 02:30, it runs once the
Dell is back.

Set `HEALTHCHECK_URL` (a free healthchecks.io check, say) and you'll get an
email the first night a backup doesn't arrive.

**Restore drill.** Do this once now, then every few months:

```bash
./drill.sh       # restores the newest dump into a scratch database and proves the books
```

It never touches the live database and ends with `drill passed`.

**A real restore** (dead disk, bad day):

```bash
./restore.sh backups/profitindex-20261008-0230.dump    # a dump on the Dell
./restore.sh profitindex-20261008-0230.dump            # or one fetched from R2
```

It asks you to type `RESTORE`. Then it stops the app, replaces the database,
starts the app, and prints the books check. On a new machine, do sections 1
and 2 first (with the same `.env`), then restore from R2.

## Cloudflare email sending

Enable Email Sending for `profit.doctor` in Cloudflare and complete sender domain verification. The Worker sends from `mail@profit.doctor` through its `EMAIL` binding. [Cloudflare setup instructions](https://developers.cloudflare.com/email-service/get-started/send-emails/)

From `v2/deploy/cloudflare`, set `MAIL_SECRET` to a random shared secret with
`npx wrangler secret put MAIL_SECRET` and set `MAIL_URL` to
`https://profit.doctor/internal/mail` with `npx wrangler secret put MAIL_URL`.
The Worker passes both settings to the app container.

Send a test with `POST /api/mail/test`, a JSON body `{"to":"your-address@example.com"}`,
and the `x-auto-token` header set to the configured `AUTO_TOKEN`. A successful
response includes a `messageId`. Local installs can leave `MAIL_URL` unset.

## Backups (Neon)

The live database is Neon (Postgres 18). From the repository root:

```bash
sh v2/deploy/backup/neon-backup.sh
```

That builds the `profitdoctor-backup` image and writes a custom-format dump to
`~/.local/share/profitdoctor/backups/profitdoctor-YYYYMMDD-HHMM.dump`, plus a
`.counts` sidecar. The sidecar is the row counts of `Company`, `Account`,
`Item`, `JournalEntry`, and `Feedback`, taken in the same snapshot as the
dump. The newest 14 dumps are kept (`KEEP_LOCAL`). The connection string is
the first line of `~/.config/neon/profitdoctor-direct.url` and is passed into
the container as `PGDATABASE`.

R2 is optional. When `~/.config/profitdoctor/r2.env` exists, the wrapper reads
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`, and `R2_BUCKET`
(the same names as `.env.example`) and hands them to rclone. With no access
key the dump stays on this machine and the job warns. A failed run posts a
message titled `Backup FAILED` to the ntfy URL in
`~/.config/ntfy/profitdoctor.url`.

Prove a dump without writing to Neon:

```bash
sh v2/deploy/backup/drill.sh ~/.local/share/profitdoctor/backups/profitdoctor-YYYYMMDD-HHMM.dump
```

The drill restores the dump into a throwaway Postgres 18 container, prints the
five counts, and exits 0 when they match the sidecar.

A user timer runs the backup at 03:30 local and catches up if the machine was
off (`Persistent=true`). Enabling it is a separate step:

```bash
mkdir -p ~/.config/systemd/user
cp v2/deploy/systemd/profitdoctor-backup.service v2/deploy/systemd/profitdoctor-backup.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now profitdoctor-backup.timer
```

`ExecStart` in the service file is the path of this checkout. Change it if the
repository lives somewhere else.

## 6. Updates

```bash
cd /opt/stockroom/v2/deploy && ./update.sh
```

It backs up first, then pulls, rebuilds, restarts, and prints the address.
Database migrations apply when the app starts. Phones pick up the new version
the next time they open the app.

## 7. Deploy (started on push, no timer)

`profitindex-autodeploy.service` deploys the branch's newest commit: back up,
pull, rebuild, wait for health, notify on failure. Since 2026-11-29 nothing
polls: you start it right after pushing. From the working copy:

```bash
sh v2/deploy/ship.sh     # run related tests, push profitindex, start the deploy, wait until live
sh v2/deploy/ship.sh --skip-check  # skip the local test step
```

Run `npm ci` in `v2/` to install the test tools. A failed related check stops
the ship before the push. The script reports check, push, deploy, and total time.

Install the unit once (no timer):

```bash
cd /opt/stockroom/v2/deploy
sed "s/^User=.*/User=$USER/" systemd/profitindex-autodeploy.service | sudo tee /etc/systemd/system/profitindex-autodeploy.service >/dev/null
sudo systemctl daemon-reload
```

- **Deploy by hand:** `sudo systemctl start profitindex-autodeploy.service` (does nothing when the live commit is already the branch head).
- **Watch it:** `journalctl -u profitindex-autodeploy -f`
- **Roll back:** `git checkout <commit> && ./start.sh` in `/opt/stockroom/v2/deploy`.
- A failed build leaves the running version up; fix and ship again.
- The old 5-minute poller (`systemd/profitindex-autodeploy.timer`) is disabled; `sudo systemctl enable --now profitindex-autodeploy.timer` turns polling back on.
- **Notes fixed by a commit:** write `feedback #12` in the commit message and
  that note is marked done once the commit is live; the tester who sent it sees
  an "Updated: your note is fixed" banner next time they open the app.
- **Pushes to your phone:** install the ntfy app, subscribe to a topic name
  nobody would guess, and set `NOTIFY_URL=https://ntfy.sh/<that topic>` in
  `.env`. You get new feedback as it arrives, and each deploy or failed deploy.

## Feedback watcher

The watcher listens to ntfy for new notes and confirmed specs. It checks immediately
and every two minutes for 30 minutes after the latest event. The six-hour timer
catches missed events. Both triggers use the same lock. Each run processes up to
three eligible items, including answered team questions.

Install the user units from the Cloudflare deployment checkout. Set
`~/.config/profitdoctor/auto-token` and `~/.config/ntfy/profitdoctor.url` to match
the Worker settings. Deploys use `~/.config/cloudflare/claude.token` and
`~/.config/cloudflare/account.id`. Schema changes are tested on a disposable
PostgreSQL 18 copy taken with the direct URL in
`~/.config/neon/profitdoctor-direct.url`.

```bash
cd ~/Desktop/Projects/web/ProfitDoctor
mkdir -p ~/.config/systemd/user
cp v2/deploy/systemd/profitdoctor-{autoapply.service,autoapply.timer,feedback-watch.service} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now profitdoctor-feedback-watch.service profitdoctor-autoapply.timer
journalctl --user -fu profitdoctor-feedback-watch.service -u profitdoctor-autoapply.service
```

Adjust the checkout and Node paths in the units if needed. On first start, the
watcher or CLI moves an existing `~/.local/state/profitindex-autoapply/` directory
to `~/.local/state/profitdoctor-autoapply/` if the new directory is absent.

To pause future runs, create `~/.local/state/profitdoctor-autoapply/HALT`.
Four consecutive failed runs send a warning. Six failures create HALT and
disable the timer. If a rollback also fails, the job creates HALT. Check the
journal and `~/Documents/obsidian-vault/vault/logs/profitdoctor-autoapply/`
before resuming.

Rollback redeploys the previous application tree and keeps additive schema
changes in place. The migration gate checks that the previous app can serve
against the upgraded schema.

```bash
rm ~/.local/state/profitdoctor-autoapply/HALT
systemctl --user enable --now profitdoctor-autoapply.timer
```

Run `node v2/deploy/autoapply/autoapply.mjs --dry-run` to check eligibility and
test candidates without updating feedback, posting notifications, pushing, or
deploying. The dry run keeps candidate worktrees for inspection. Run
`node v2/deploy/autoapply/watch.mjs --once-test` and publish a message titled
`New test` to its configured topic to check the stream without starting the job.

## Plainly stated

- **The app is open to anyone on the internet.** That's the operator's decision
  (2026-10-08). There is no sign-in, so anyone who finds the address can read
  and change the books. What stands in front of it:
  - on your own domain, Cloudflare's bot filtering and the rate limit above;
  - strict security headers;
  - a database that isn't on the network;
  - backups off the machine.

  **To add an email login (needs your own domain), in about 5 minutes, with
  no code change:** Zero Trust → Access → Applications → *Add an application*
  → *Self-hosted* → `beta.<your-domain>`. Add a policy that allows your team's
  email addresses, and set the session to 30 days. Each person then gets a
  one-time code by email, about once a month. The app already loads its install
  manifest with credentials, so *Add to Home Screen* keeps working behind it.
- **If the shop's internet is down,** phones can't reach the Dell, even on the
  shop Wi-Fi, because the way in is through Cloudflare. Scans in a delivery
  that's already started stay queued on the phone and send themselves when
  it's back.
- **If the Dell is off,** nobody can use the app until it is back. The BIOS and
  sleep settings above are what keep it on.
