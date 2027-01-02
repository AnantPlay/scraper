# AnantPlay scraper

Turns the FREE-MEDIA streaming lists (the video page and the non-English page) into [`sites.json`](sites.json), the **sites** source that [AnantPlay](https://github.com/AnantPlay/android) reads. A GitHub Action runs it every 12 hours and commits the file when it changed.

- Rows: `movies`, `tv`, `sports`, `anime`, `live`, `more`, decided from each site's section and tags. In each row the lists' picks come first, then the rest, then lists of more sites.
- Languages: the streaming sites of each language on the non-English page.
- When a run finds fewer than 50 sites (the lists changed their format), it fails and the last good `sites.json` stays.

```sh
node --test          # tests
node scrape.mjs      # writes sites.json
```

Node 20 or newer, no dependencies. The site lists belong to their maintainers; this repository only reshapes them.

`extra.json` adds hand-picked sites on top of the lists (`{"rows": {"anime": [site, ...]}}`): a site already in a row takes the extra's fields (`"pick": true` moves it to the top), a new one is added.

## Brands

`brands.mjs` builds [`collections.json`](collections.json): the brand lists AnantPlay shows, from [TMDB](https://www.themoviedb.org). `brands.json` holds them by list: a streaming service's brands (`dnp`: Disney+ > Disney, Pixar, Marvel, Star Wars, National Geographic), the film studios (`studios`: DreamWorks, Paramount, Universal...) the children's channels (`kids`), the studios of adult films (`mature`: the app shows them in its Studios row only with its Mature switch on) and lists that stand in for a genre the catalog lacks (`genres`: Erotic, by TMDB keywords; a chip on the Movies and TV tabs, also Mature only). Film series are brands too (`filmseries`, `kidseries` for children, and `matureseries` for adults: only the app's 18+ tab shows it): one is made of TMDB `collections`, single `movies` and `shows` by id, or `queries`, gets a wide picture, and has a `genre`, its section on the app's Film series page; the file's order is the app's Popular. `kidstab` is the Kids tab: family films rated G or PG and children's shows. Each brand names the TMDB companies or networks that make it up, and may have `groups`: its own queries narrowed by more TMDB parameters, a `match` on the title's name, a `kind` or `from` / `to` years (Marvel: MCU, The Infinity Saga, Avengers, X-Men...). The app shows a brand's page as rows: new, popular and top rated (from the release date, vote count and rating, kept per title), one row per group, animation and documentaries, then all movies and series. A GitHub Action runs it weekly with the `TMDB_KEY` repository secret; a brand that comes back with fewer than 10 titles fails the run and the old file stays.

```sh
TMDB_KEY=... node brands.mjs --check   # the names behind the ids in brands.json
TMDB_KEY=... node brands.mjs           # writes collections.json
```

## Languages

`languages.mjs` builds `languages/<Name>.json`, one file per language on AnantPlay's Movies and TV tabs (Hindi, Tamil, ...): TMDB's new titles (every release of the last year, newest first, whatever its votes) and popular ones (the 100 most voted for), movies and series. Nothing is hidden: the only titles left out are films under an hour and titles TMDB has no IMDb id for. The app shows them as the New and Popular rows above a language's full list (15 in a row, More opens all of it). `languages/All.json` holds Popular only (every language's 100 most voted, movies and series) for the tabs' All chip, whose New row is the catalog's own. A language that fails keeps its old file. A GitHub Action runs it daily (about 20 minutes) with the same `TMDB_KEY` secret.

```sh
TMDB_KEY=... node languages.mjs          # every language
TMDB_KEY=... node languages.mjs Hindi    # one
```

## Events

`events.mjs` builds [`events.json`](events.json), the **events** source: today's sports events, live and coming up, each with the sites showing it. The schedule comes from [Matchora's developer API](https://matchora.st/developers) (free, no key) and from CricHD's front page (each event's streams the app can play, linked straight to their players, not to the event page and its ads); a game both list becomes one event with both sites. Each event carries its `popularity` (channels carrying it plus people watching) and the `countries` it is on TV in, and the file lists the sports each country follows most (`favorites`): AnantPlay shows them on its Sports tab as Live now and Coming up, your country's sports and the biggest games first. A GitHub Action runs it every 30 minutes; when no schedule answers, the run fails and the old file stays.

```sh
node events.mjs      # writes events.json
```

## Working sites

`working.mjs` opens a film, an episode and an anime episode on every site that has a title link, in a real Chrome window, and looks for a video of ten minutes or more that has started loading. The result is [`working.json`](working.json): for each site, how many checks in a row found no video (0 = one played at the last check). AnantPlay lists sites that played first and sites that failed twice last. It only reads this file: nothing about what someone watches is sent anywhere. A site that asks for a human check, or that could not be reached, keeps its last result. A GitHub Action runs it once a day, through the app's own WARP helper (many sites turn a data center's address away); when fewer than ten checks play, the run fails and the old file stays.

```sh
node working.mjs                     # needs a Chrome started with --remote-debugging-port=9222
ONLY=site1,site2 node working.mjs    # only these sites
```

This product uses the TMDB API but is not endorsed or certified by TMDB.
