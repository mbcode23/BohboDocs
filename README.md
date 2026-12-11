# Bohbo Docs

Bohbo Docs is an online office suite. You can write documents, build spreadsheets and make presentations in the browser, and share them with other people. It opens and saves Word (.docx), Excel (.xlsx) and PowerPoint (.pptx) files, as well as OpenDocument, CSV and text files.

It has two parts:

- **The editors** (`engine/`) are [Collabora Online](https://www.collaboraonline.com/), an open-source office suite built on LibreOffice. Here it is built from its source code with the Bohbo Docs name, logo and colors.
- **The Bohbo Docs app** (`app/`) handles accounts, the file list, new files, uploads, downloads and sharing. It opens files in the editors through the standard WOPI protocol.

## Run it on your server

You need:

- A Linux server with at least 4 GB of memory and 2 CPUs, for example a DigitalOcean or Hetzner VPS running Ubuntu 24.04.
- A web address for it, such as `docs.bohbo.com`. In your domain's DNS settings, add an **A record** that points that name to your server's IP address.

### 1. Get the ready-made images

Every push to this repository makes GitHub build the two images and publish them under **Packages** on your GitHub profile. The editor image takes the longest; follow its progress on the **Actions** tab.

When the build is done, open each package (`bohbo-docs-engine` and `bohbo-docs-app`), choose **Package settings** and set the visibility to **Public**. Your server can then download them without signing in. Neither image contains passwords or files.

### 2. Install Docker on the server

Connect to the server (`ssh root@YOUR-SERVER-IP`) and run:

```bash
curl -fsSL https://get.docker.com | sh
```

### 3. Download Bohbo Docs and fill in the settings

```bash
git clone https://github.com/mbcode23/BohboDocs.git
cd BohboDocs
cp .env.example .env
nano .env
```

Fill in `DOMAIN`, `ACME_EMAIL`, `APP_SECRET` and `POSTGRES_PASSWORD`. For each secret, run `openssl rand -hex 32` and paste what it prints. Save with Ctrl+O, Enter, then Ctrl+X.

If the repository is private, `git clone` asks you to sign in to GitHub. Use your GitHub user name and a [personal access token](https://github.com/settings/tokens) as the password.

### 4. Start it

```bash
docker compose up -d
```

Open `https://docs.bohbo.com` (your address). Create the first account, then click **Document**, **Spreadsheet** or **Presentation**. The first time the editor opens it can take about a minute to start.

To stop new people from creating accounts, set `ALLOW_SIGNUP=false` in `.env` and run `docker compose up -d` again.

### Update to the newest version

```bash
cd BohboDocs
git pull
docker compose pull
docker compose up -d
```

### Back up

All documents are kept in the Docker volume `bohbo-docs_files`, and accounts and sharing are kept in the volume `bohbo-docs_db`. Back up both, for example with your VPS provider's snapshot feature.

## Change the logo and colors

Put your logo in the repository, then run:

```bash
scripts/set-logo.sh path/to/bohbo-logo.svg
```

An SVG works best, and a PNG also works. This updates the logo in both the app and the editors. To change colors, edit `--brand` at the top of `app/public/style.css` and the colors at the top of `engine/branding/branding.css`. Then commit and push. GitHub rebuilds the images, and on the server you run the update commands above.

## Build the images yourself (optional)

If you'd rather not use GitHub to build:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Building the editor takes one to several hours and needs about 30 GB of free disk space.

## How it fits together

```
browser ──HTTPS──> Caddy ─┬─ /browser, /hosting, /cool ──> editors (Collabora Online, port 9980)
                          └─ everything else ────────────> Bohbo Docs app (port 3000) ──> PostgreSQL
editors ──WOPI (inside Docker)──> app: /wopi/files/<id>  (open and save files)
```

- Caddy gets a free HTTPS certificate from Let's Encrypt automatically.
- The app gives each person who opens a file a signed access token tied to that file. Every time the editor opens or saves, the app checks again that the person still has access, so removing a share takes effect immediately.
- If someone else saved a newer version since your editor opened it, the app refuses to overwrite that version. The editor then asks you what to do.
- The editor only accepts files from the Bohbo Docs app (`storage.wopi.alias_groups` in `docker-compose.yml`).

## Develop the app

```bash
cd app
npm install
TEST_DATABASE_URL=postgres://USER:PASS@localhost:5432/bohbo_test npm test
```

The tests run the real app against PostgreSQL and stand in for the editor engine. Warning: the tests delete the tables in the database they're given.

## Plans

- A desktop app. Collabora builds desktop versions from the same code, so a Bohbo-branded desktop app can follow once the web version is running.
- Email invitations for people without an account, folders, and password reset.

## Licenses

The Bohbo Docs app is Bohbo LLC's own code. The editor engine is Collabora Online and LibreOffice, used under the [Mozilla Public License 2.0](https://mozilla.org/MPL/2.0/). See [NOTICE.md](NOTICE.md).
