# Film collection

A physical Blu-ray collection for the web. The page starts with collection counts and search, followed by the cabinet, without a brand header or promotional copy. Browse coloured disc spines, select a title to reveal its cover, and explore the collection or wishlist. Shelf bays hold approximately eleven standard 14 mm cases, and regroup to fit phones, tablets and desktops. Scanned spines determine their own widths from the image proportions; scans are displayed without stretching or cropping. On phones, each physical shelf stays together in a compact row that scrolls sideways when needed. The collection includes 156 owned titles across 108 physical cases and 31 wishlist entries. Title logos are cached locally from Apple TV; the remaining spines use readable typography.

## Preview

No build or JavaScript packages are required. From the repository folder:

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Open http://127.0.0.1:8765. Use a local server rather than opening `index.html` directly, because the collection is loaded with `fetch`.

## Browsing

- Select a spine to show its cover, release year, runtime, UK certificate, formats and available collection metadata.
- Search by title, year, genre, franchise, box set, edition or format. Results show the physical shelf and case number, including titles inside collection cases. Search dims non-matches without rearranging the shelves; “Show on shelf” scrolls to the real case.
- Collection/wishlist navigation and optional format, genre and sort controls sit below the cabinet. Sort by physical shelf order, title, release year, recent additions or runtime.
- On a keyboard, Tab to a spine and press Enter. Arrow keys move between spines; left/right in the cover panel move between the filtered films. Escape closes the panel and returns focus to the selected spine.
- Mobile keeps each physical shelf in one row, with at least 28-pixel-wide spine buttons and sideways scrolling on narrow screens. No hover interaction is required.

## Edit the collection

Edit `collection.json`. Keep every film ID unique. New titles appear automatically; no code change is needed.

```json
{
  "id": "interstellar-2014",
  "title": "Interstellar",
  "type": "Film",
  "year": 2014,
  "runtime": 169,
  "ukRating": "12",
  "genres": ["Sci-Fi", "Adventure"],
  "formats": ["4K UHD"],
  "status": "owned",
  "shelfOrder": 155,
  "poster": "assets/covers/interstellar-2014.webp",
  "logo": "",
  "spineColor": "#303b3a",
  "overview": "",
  "edition": "",
  "boxSet": ""
}
```

Use `owned` or `wishlist` for status, and `Blu-ray` or `4K UHD` for formats. `shelfOrder` controls physical order; `addedAt` is an optional ISO date for recent additions (without one, the highest shelf order comes first). The optional `logo` is a transparent horizontal title image; the title remains visible if the logo is absent or fails. `spineColor` is a hex colour, usually derived from the cover. Optional fields include `atmos`, `imdbRating`, `franchise`, and `artworkSource`.

### Local artwork

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r scripts/requirements.txt
.venv/bin/python scripts/cover.py interstellar-2014 '/absolute/path/to/cover.jpg'
```

The cover helper also accepts direct HTTPS artwork URLs from Apple’s `mzstatic.com` CDN. It saves a WebP no larger than 720 × 1080 to `assets/covers/` and prints the JSON path.

### Apple TV logos and spine colours

```sh
.venv/bin/python scripts/enrich.py
.venv/bin/python scripts/enrich.py --logos
```

The first command derives spine colours from local covers without accessing the network. The second also searches Apple TV’s UK storefront for missing movie logos, requires an unambiguous normalised title and a release year within one year, and saves cropped transparent WebP files in `assets/logos/`. Review imported matches before publishing; the source Apple TV page is stored in `artworkSource`. TV series, unavailable logos and ambiguous results keep text spines. To import a specific logo manually, save an optimised transparent image in `assets/logos/` and set the film’s `logo` path. [Ben Dodson’s legacy artwork finder](https://bendodson.com/projects/apple-tv-movies-artwork-finder/pre-ios26/) can help locate transparent logos.

The importer uses an undocumented public Apple endpoint, so availability may change. It runs only when you explicitly invoke it; the website does not depend on this API. Use artwork you have permission to publish. Existing covers and IMDb scores are retained from the original collection.

## Performance and accessibility

The site uses plain HTML, CSS and JavaScript, system fonts and local WebP artwork. Spines use CSS and small logos; full-size covers are requested only when opened. Logos load lazily, and offscreen shelf rendering uses `content-visibility`. No framework, font service, analytics, artwork API calls or third-party runtime dependencies are loaded. The collection uses normal browser caching/revalidation.

The cover viewer is a native modal dialog with focus containment, Escape support and focus restoration. Spines have full accessible names. Filters expose their state, result counts are announced, keyboard focus is visible and reduced-motion preferences are respected. Shelf colours and case styling are interpretations of the collection artwork, rather than scans of the original packaging.

## Validate

```sh
node --check library.js
node --check shared.js
python3 scripts/validate.py
```

Browser checks should include desktop and narrow mobile layouts, opening/closing a cover, dialog navigation, combined search/filter results, wishlist, empty results and keyboard operation.

## Publish to GitHub Pages

The site remains compatible with the repository’s existing GitHub Pages setup, including `CNAME` for `bluray.coasterevo.com`. Review the changes, commit the source and artwork, and push to the configured Pages branch. No build step or hosting change is needed. Preview changes locally before publishing.

## Scan your own cover inserts

Double-click **Cover Studio.command** to open the local scanning workbench. It works with macOS Image Capture and your HP ENVY 5030, detects insert edges, straightens scans and splits the front, spine and back. Review the crop and folds, choose a film, then save optimised artwork directly to the collection. The shelf supports actual scanned spines and the proportions of your physical covers. Originals and collection backups stay local. See [Cover Studio instructions](scanner/README.md).

### Match your physical shelves

`shelf-layout.json` sets the standard capacity (currently eleven 14 mm cases) and two columns, read left to right then down. Its `breakAfter` list records film IDs that end a physical shelf: `media-036` makes Clueless the final title on shelf 1; `media-002` makes A Dog’s Purpose the final title on shelf 2; `media-066` makes The Fox and the Hound the final title on shelf 3. Add further end-of-shelf IDs as you map the collection. These explicit breaks apply in collection shelf order. Phones keep each physical shelf together in a single scrollable row.

### Multiple movies in one case

A physical multi-movie case is a record with `type: "Box Set"` and an ordered `filmIds` list referencing the existing movie records. It has its own ID, title, status, formats, shelf order and optional scan artwork. The movies retain their own covers, years, ratings, runtime and other metadata. They appear inside the case’s popup rather than as separate shelf spines. Search and genre filtering include the contained movies. The collection distinguishes title counts from physical case counts.

The Conjuring 7 Movie Collection contains, in order: The Nun; Annabelle: Creation; The Nun II; Annabelle; The Conjuring; Annabelle Comes Home; The Conjuring 2. It occupies one shelf position immediately after Clueless. The other Conjuring films stay as separate cases.

In Cover Studio, select **The Conjuring 7 Movie Collection** to scan its paper insert. If the tool was already open before the case was added, refresh it to load the updated title list. Saving to the case updates only its artwork, leaving all seven individual movie covers intact.

Run `node --test tests/shelf-model.test.mjs` to check box-set grouping, movie order, metadata preservation and search behaviour.

### SteelBooks: two scans

Choose **SteelBook · two scans** in Cover Studio. Scan the open case (or reuse an existing scan) for the front and back. Separately scan the complete outside spine with the case closed, then crop that image upright. Both scans are required before saving; the middle of the open-case image is discarded.

The shelf shows a SteelBook's closed-spine photo at full height with no added top strip, preserving its actual proportions without a simulated wide shell. `caseType: "steelbook"`, `spineSource: "closed-case"` and the exported `spineAspect` are saved automatically. Older open-case-derived SteelBook spine files are retained, but are not used on the shelf. They are replaced by the separate closed-spine image only when you save the new pair.

Both unmodified originals, the corrected crops and the collection backup stay local. The scanner refuses to save a SteelBook with one scan, the same scan twice or an uncropped second scan. Standard paper inserts still use the original one-scan workflow.

The shelves share one continuous black-wood cabinet frame: aligned columns, a full-height centre divider, shared horizontal boards and a complete outer border. Both columns share the same width, with spare space distributed evenly between cases and no gaps between rows. Phones use one connected column. Generated spine tops are blank: blue for standard Blu-rays, black for 4K cases, and absent on SteelBooks. Original scanned artwork is retained below that strip.

The cabinet uses a charcoal-black wood finish with subtle horizontal grain, based on the supplied shelf reference photo.

Fast & Furious 8 Movie Collection is also one physical case. Its eight movie IDs retain their existing release order, from The Fast and the Furious (2001) through Fast & Furious 8 (2017). Each movie keeps its own cover and metadata. Select the collection name in Cover Studio for the box’s own artwork.

Gavin & Stacey: The Complete Collection is one physical case containing Series 1, Series 2, the 2008 Christmas special, Series 3, the 2019 Christmas special and the finale, in that order. TV collections use “entries” in the popup rather than “movies”.

Halloween Trilogy groups Halloween (2018), Halloween Kills and Halloween Ends in release order; Halloween (1978) stays separate. Harry Potter 8 Film Collection groups all eight films in release order and retains the 4K UHD format and black case top. Both collections have their own scan targets.

Gremlins 2 Film Collection is one case containing Gremlins (1984) and Gremlins 2: The New Batch (1990), in that order. Both films keep their individual covers and metadata.

How to Train Your Dragon: Animated Trilogy groups the 2010, 2014 and 2019 animated films into one case in release order. The 2025 live-action film remains a separate 4K entry.

The live-action How to Train Your Dragon (2025) sits immediately before the animated trilogy in shelf order. Additional single-case collections are Saw 10 Film Collection (including Jigsaw and Spiral), Terrifier: The Bloody Duo (films 1–2 only), Star Wars Episodes I–VI (in the existing release order), and Transformers 4 Movie Collection. Terrifier 3 remains separate. Individual movie covers, metadata and original scan files are retained.
