# LYL Map: how it is hosted and kept up to date

_Updated December 2026. This replaces the older Netlify guide, which is kept further down for reference only._

## Where everything lives

| What | Where |
|---|---|
| The public map | https://map.loveyourlongevity.com/map (GitHub Pages) |
| Code and saved data | This repository, branch `main` |
| The Kajabi page that shows the map | "FREE MAP LANDING PAGE", in a Custom Code block (an iframe) |
| The `map` address | Kajabi > Settings > Domain > DNS Settings: CNAME `map` to `speakerholistic.github.io` |

The map is plain files. There is no server, no database and no map key. The
street map is OpenStreetMap, drawn with Leaflet (served from `public/vendor/leaflet`).

## How the data stays current

The workflow **Monthly map data refresh** runs on the 9th of each month. It
downloads the official files, saves them under `apps/web/public/data`, commits
them, and then publishes the site.

| Layer | Source | Folder |
|---|---|---|
| Skilled Nursing | Centers for Medicare & Medicaid Services | `cms` |
| Care Homes (California) | California Department of Social Services | `carehomes` |
| Hospice | Centers for Medicare & Medicaid Services, California Department of Public Health | `hospice` |

Visitors never trigger a download from any of these sources. They only read the saved files.

### Care homes outside California

Each state licenses care homes on its own, so there is no single official file.
Until a state has its own current file, the map shows that state's homes from a
national list gathered from state licensing records in 2021
(https://github.com/antonstengel/assisted-living-data), saved under
`carehomes-2021`. Those homes are **location only**: no inspection results, not
part of the monthly refresh, and labelled that way on the map. Massachusetts is
not included because the list has no usable map points for it.

New York and Massachusetts already use their own current state lists
(`scripts/refresh-carehomes-states.mjs`, part of the monthly refresh). Those two
are still location only, because neither state publishes inspection results in
bulk, and the map says so.

To move a state to current official data: add a refresh script that writes
`carehomes/<STATE>.json` in the same shape as `CA.json`, add it to the monthly
workflow, and delete `carehomes-2021/<STATE>.json`. The map uses the official
file whenever one exists. `scripts/import-carehomes-2021.mjs` rebuilds the 2021
files from the original list.

## How publishing works

The workflow **Publish map to GitHub Pages** runs when `main` changes, after
each data refresh, or from its "Run workflow" button. It will not publish
unless all of these pass:

1. `scripts/check-data.mjs`: every layer's saved data is present and complete.
2. The site builds.
3. `scripts/smoke-test.mjs`: the finished site is opened in a real browser and
   every layer, pin profile, the search and the phone layout are checked.

If any step fails, the previous version of the site stays online. Open the
failed run under the **Actions** tab to see which check failed.

## Doing things by hand

- **Refresh the data now:** Actions > Monthly map data refresh > Run workflow.
- **Publish again without new data:** Actions > Publish map to GitHub Pages > Run workflow.
- **Go back to an earlier version:** revert the commit on `main`; the publish runs by itself.

## Netlify

The old Netlify project (`lylmap`) is no longer what visitors see. It can be
switched off once this setup has run cleanly for a while. Nothing on the public
site depends on it.

---

# Older guide (Netlify, no longer used)

## Prerequisites
- Netlify account (free tier works fine)
- This project pushed to a GitHub (or GitLab / Bitbucket) repository
- A Google Maps API key with **Maps JavaScript API** and **Places API** enabled

---

## Step 1 — Push to GitHub

Make sure your code is in a GitHub repo. If it isn't yet:

```bash
git init
git add .
git commit -m "Initial commit"
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
git push -u origin main
```

---

## Step 2 — Connect to Netlify

1. Go to [app.netlify.com](https://app.netlify.com) and log in
2. Click **"Add new site"** → **"Import an existing project"**
3. Choose **GitHub** and authorise Netlify
4. Select your repository

---

## Step 3 — Build Settings

The `netlify.toml` file at the repo root handles this automatically, but double-check:

| Setting | Value |
|---|---|
| Base directory | `apps/web` |
| Build command | `yarn build` |
| Publish directory | `.next` |
| Node version | `20` |

---

## Step 4 — Environment Variables

In Netlify dashboard → **Site configuration** → **Environment variables**, add:

### Required
```
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=your_google_maps_api_key
DATABASE_URL=your_neon_postgres_connection_string
```

### Auth (if you have sign-in enabled)
```
AUTH_SECRET=your_random_secret_string
BETTER_AUTH_SECRET=your_random_secret_string
BETTER_AUTH_URL=https://your-site.netlify.app
BETTER_AUTH_TRUSTED_ORIGINS=https://your-site.netlify.app
```

> **Tip:** Generate a secret with `openssl rand -hex 32` in your terminal.

---

## Step 5 — Deploy

1. Click **"Deploy site"**
2. Netlify installs `@netlify/plugin-nextjs` automatically from `netlify.toml`
3. Build takes ~2–3 minutes
4. Your site goes live at `https://[random-name].netlify.app`

---

## Step 6 — Custom Domain (Optional)

1. **Domain management** → **Add custom domain**
2. Enter your domain and follow the DNS instructions
3. Netlify provisions a free SSL certificate automatically

---

## Step 7 — Continuous Deployment

Every push to your `main` branch triggers an automatic rebuild. No action needed.

---

## Troubleshooting

### Map doesn't load / blank white area
- Confirm `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is set in Netlify env vars
- In Google Cloud Console, make sure **Maps JavaScript API** and **Places API** are both enabled
- Add your Netlify domain to the API key's **HTTP referrer restrictions**

### Autocomplete city search not working
- Confirm **Places API** is enabled (separate from Maps JavaScript API)
- Check the browser console for `REQUEST_DENIED` errors — usually means Places API isn't enabled or the key is restricted

### Build error: Module not found
- Likely a missing package — check the build log for the specific import
- Make sure Node version is set to `20` in environment variables

### Database / API routes return 500
- Verify `DATABASE_URL` is set correctly
- Neon DB connection strings look like: `postgresql://user:pass@host/dbname?sslmode=require`

---

## Embed in Kajabi / Other Sites

Once deployed you can embed the map as an iframe:

```html
<iframe
  src="https://your-site.netlify.app/map"
  width="100%"
  height="900px"
  frameborder="0"
  title="LYL Map"
  allow="geolocation"
></iframe>
```

---

## Support

- Netlify docs: https://docs.netlify.com
- Next.js on Netlify: https://docs.netlify.com/frameworks/next-js/overview/
- Google Maps API: https://developers.google.com/maps/documentation
