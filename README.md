# GalaWatch

Planificateur de veille pour [MyHordes](https://myhordes.eu) — night-watch planner.

Choose who watches tonight, with which items, and see the town's watch defense, each watcher's
death / wound / terror chance and what tomorrow will look like (hangovers, lost items…).
French by default, English available.

## Use

- **Veille de ce soir**: drag citizens onto the watch, items from the bank onto watchers, statuses onto
  citizens. Every element can also be clicked, then a target clicked (touch screens, keyboard).
  *Remplir auto* picks the safest citizens and spreads the items to cover the maximum attack.
- **Plan de veille**: click or drag across days to plan future watches and see how fatigue grows.
  Under the grid: attack and town defense per day (game range suggested), zombies to stop, watch defense, what is left to cover, expected deaths, and the stock of single-use items and batteries/water day by day (worst case).
- **Plans**: several watch plans for the same town, to compare strategies (tabs at the top of the watch plan:
  copy, empty, rename, delete; each tab shows expected deaths, watches and uncovered nights). Each plan has its own
  watches, items, tonight's and planned statuses and planned buildings; the town, citizens, bank, stock and attacks
  are shared.
- **Scénarios**: each day's watch can have several versions (copy or empty), compared side by side; the active one feeds the watch plan.
- **Ville**: town type, how unknown attacks are counted (maximum, mean or median ± %) and the period the watch plan shows. Buildings (tonight and planned) are in the watch plan's *Constructions* row.
- **Partager** copies a link containing the whole town and all its plans.
- **Connexion MyHordes** (top right): goes to GalaWatch's page on MyHordes (app 45); its Ok button brings you back
  logged in. You can also open GalaWatch from MyHordes' external apps menu, or paste your external ID (*par ID externe*). Your town is read from the game once: name, day, town type, estimated attack, town defense (without the watch)
  and dump, watch buildings and their levels, living citizens (profession, outside town) and the intact watch items of
  the bank. Statuses, past watches and hero skills are not given by the MyHordes API: they stay typed by
  hand. Your towns and plans, the language and the folded blocks are then kept on your account, one saved town per
  MyHordes town plus a "free town". To refresh the game data, open GalaWatch from MyHordes again.
  Without logging in, everything stays in the browser (local storage) as before.

MyHordes' key (your external ID) is only used during the login request and is never stored: not on the server,
not in a cookie, not in the browser.

## Develop

With [mise](https://mise.jdx.dev) (it installs Node and the npm dependencies first):

```sh
mise run dev       # the site, http://localhost:5173
mise run dev:api   # the local API, http://localhost:8787 (see below)
mise run dev:all   # both together
```

Or with npm:

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # rules engine and API tests
npm run build      # static site in dist/
```

To try the MyHordes login locally, run the API next to Vite (it keeps everything in memory). Vite sends `/api` to it:

```sh
MYHORDES_APPKEY=<app key> npm run dev:api   # http://localhost:8787, PowerShell: $env:MYHORDES_APPKEY='…'; npm run dev:api
```

Then log in by pasting your external ID, or set the MyHordes app's dev URL to `http://localhost:5173/api/login`.

The API (`api/`, plain Node ESM, no build step) is a Lambda Function URL handler:

| Route | What |
|---|---|
| `POST /api/login` | form field `key`, posted by MyHordes: reads the player's town, keeps that snapshot, sets the session cookie |
| `GET /api/me` | player, settings, saved towns and the last MyHordes snapshot |
| `GET`/`PUT /api/towns/{mapId\|free}` | a town file, with a revision number (409 when it changed elsewhere) |
| `PUT /api/settings` | language, folded blocks |
| `POST /api/logout` | ends the session |

## Deploy

The site is hosted on AWS: a private S3 bucket in Paris (`eu-west-3`) behind CloudFront, at
https://gala.watch, and `/api/*` goes to a Lambda (Node, arm64) that stores towns in DynamoDB.
The infrastructure is in `infra/` (OpenTofu); the HTTPS certificate is in
`us-east-1` because CloudFront requires it there. A $1/month AWS budget emails an alert if costs ever appear.

The domain is registered at OVH but its DNS is on Route 53 (`infra/dns.tf`, about $0.50/month): the apex
`gala.watch` cannot be a CNAME, and a Route 53 alias record can point it at CloudFront. `www.gala.watch` and the
old `galawatch.chaton.ninja` are served too and redirect to `https://gala.watch` (variable `redirect_domain_names`).

Once, to create the infrastructure (needs OpenTofu and the AWS CLI):

```sh
aws login                                          # sign in to the AWS account
cd infra
cp terraform.tfvars.example terraform.tfvars       # fill in budget_email
tofu init
tofu apply '-target=aws_route53_zone.site'         # quoted for PowerShell; prints name_servers
# at OVH: gala.watch > DNS servers > Modify DNS servers, replace them with the 4 name_servers
# (turn DNSSEC off first if it is on); wait until `dig NS gala.watch +short` shows them, then:
tofu apply                                         # DNS records, certificate, bucket, CloudFront, budget
```

`tofu apply` waits until the certificate is issued. Names outside the Route 53 zone (here
`galawatch.chaton.ninja`) are listed in the `cert_validation_records` output: their validation CNAME, and a CNAME
to `distribution_domain_name`, are added by hand at their own DNS provider.

The API (Lambda + DynamoDB, `infra/api.tf`) reads the MyHordes app key from the SSM SecureString `MH_APP_KEY`
(Paris), created by hand (variable `appkey_parameter_arn` to use another one):

```sh
aws ssm put-parameter --region eu-west-3 --name MH_APP_KEY --type SecureString --value '<app key>'
```

On MyHordes, the app must not be link-only (so MyHordes posts the player's key), with URL
`https://gala.watch/api/login`.

Then, for every release:

```sh
npm run deploy     # build, upload dist/ to S3, refresh index.html in CloudFront
cd infra && tofu apply        # only when api/ or infra/ changed: the Lambda is redeployed when its code changes
```

Hashed files in `assets/` are cached for a year, game images for a day, and `index.html` is always revalidated.
The OpenTofu state is in the S3 bucket `galawatch-tfstate-619296196814` (Paris, versioned, created by hand), key
`galawatch/terraform.tfstate`, locked during an apply by a lock file next to it: it is how OpenTofu knows what it created.

## Game data

`src/data/game.json` and the images in `public/game/` are extracted from a MyHordes checkout:

```sh
npm run extract -- E:/code/myhordes   # or set MYHORDES_DIR
```

The script reads the fixtures (items, item properties, night-watch item actions, statuses,
professions, buildings), the translations and the fatigue tables, so a game update only needs a
re-run. The rules themselves are ported in `src/engine/rules.ts`, with a pointer to the PHP code each
part comes from.

`public/game/ui/bg_content_{left,tile,right}.jpg` are `bg_content.jpg` cut into its left rail (20 px),
plate (924 px) and right rail (6 px), so the texture can be tiled at its real size across a full-width
page. They were cut once with Pillow and are not regenerated by the script.
Likewise `bg_pipe.png` / `bg_pipe_end.png` are a straight piece of the pipe under the tabs and its end
cap, cut from `bg_content_header_fr.jpg` so the pipe can run to the right edge of a wide screen.
`bg_content_header_galawatch.png` is `bg_content_header_fr.jpg` with the sign repainted in Aseprite
("Prudence ! / La veille qui fait peur / GalaWatch !"); it is the French header and is not regenerated either.
`bg_content_header_galawatch_en.png` is the English one, from `bg_content_header_en.jpg`
("Beware ! / The watch that scares / GalaWatch !").

Two oddities of the game code are reproduced on purpose: fatigue falls back to 0 once the number of
past watches reaches the end of the table, and the "Pleasant aroma" status cancels wound and terror.

Images and rules belong to MyHordes. This is an unofficial fan site.
