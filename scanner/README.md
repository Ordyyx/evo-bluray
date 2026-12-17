# Evo Cover Studio

A local tool for scanning your physical Blu-ray paper inserts, cropping and straightening them, and saving your edition’s actual cover and spine to Evo’s shelf. It works with scan image files, so the printer driver stays with macOS. No images are uploaded to a cloud service.

## Start

Double-click **Cover Studio.command** in the repository’s top-level folder. On first launch, it creates an isolated Python environment and installs Flask, OpenCV and Pillow from PyPI. Keep the Terminal window open while using the tool. Press Control-C there to stop it. Python 3.10 or newer and an internet connection are needed for the first setup; Python 3.12 was used for testing.

If macOS does not open the launcher, run these commands from the repository folder:

```sh
python3 -m venv scanner/.venv
scanner/.venv/bin/python -m pip install -r scanner/requirements.txt
scanner/.venv/bin/python scanner/app.py
```

Open http://127.0.0.1:8787. This app binds only to your Mac’s loopback address. Do not deploy the Python tool to GitHub Pages; only its finished WebP artwork belongs on the public collection.

## Scan with the HP ENVY 5030

1. Remove the entire paper insert from the case. Lay it flat on the glass, artwork facing down, with the long edge along the scanner’s long dimension. Leave space around the edges. A standard insert should fit the ENVY 5030’s 216 × 297 mm flatbed. Do not force unusual oversized packaging to fit.
2. Click **Open Image Capture**. Select your HP scanner in the macOS app and choose **Show Details**. If it does not appear, connect it using the existing HP/macOS driver; this tool does not install scanner drivers or change printer settings.
3. Choose colour, **300 dpi**, the entire flatbed/A4, and JPEG or TIFF. You can use 600 dpi for a larger archive; the tool accepts up to 80 MB and 50 million pixels. Avoid PDF, automatic document detection and multi-item splitting: the tool needs one image of the complete insert.
4. In **Scan To → Other…**, choose the scan folder shown in Cover Studio. Use **Copy** to copy its path; in the macOS folder chooser, Shift-Command-G lets you paste a folder path. **Open scan folder** also opens it in Finder. Alternatively, save anywhere and drag the image into Cover Studio.
5. Start the scan in Image Capture. After the file finishes writing, Cover Studio picks up a new scan. Files already present at launch are listed for manual selection. A current edit is never replaced by a new file. Scans received while editing remain available in the inbox list.

For pale artwork against a white scanner lid, place a plain dark sheet **behind the insert** to help edge detection. For dark artwork, a light background works well. Use a clean, flat insert; folds, reflections and tears can affect detection. Only the first page of a multi-page TIFF is imported.

## Check, split and save

- **Find the edges:** the tool proposes the outer paper corners. Drag any of the four handles to correct them. Arrow keys make fine changes; hold Shift for larger steps. If it cannot reliably find the insert, it asks you to set the corners manually. Rotate the scan if needed.
- **Crop & straighten:** applies a four-corner perspective correction at scan resolution. Image rotation is kept separate from the unmodified original file.
- **Split:** pick a starting case width (14, 11 or 17 mm), then align the two fold lines with the sliders. These presets are estimates, not exact measurements of every edition. Check the front/back selector and all three previews before saving. For inserts with unequal panel widths, adjust both sliders independently.
- **Save:** choose the matching film. The tool exports front cover (up to 1000 × 1200), back cover (1000 × 1200), spine (160 × 1100) and full insert (2200 × 1300) as WebP. Proportions are preserved in the exported files. Your shelf uses the real spine image and displays the physical cover at its original proportions.

Saving updates only that film’s artwork fields in `collection.json`, using a fresh `assets/scans/<revision>/` directory. Existing artwork files are retained. A second save creates another revision. Reload the collection preview at http://127.0.0.1:8765 to see it. If that preview is not running, start `python3 -m http.server 8765 --bind 127.0.0.1` in a separate Terminal from the repository folder.

## Originals, backups and undo

Original scan bytes are retained at `scanner/.local/jobs/<job>/original.jpg` (or the original image format). A full-resolution oriented source and corrected crop are kept alongside them, so you can rework the artwork later without scanning again. The tool never edits your source file in the inbox.

Before each save, the collection file is copied to `scanner/.local/backups/`. The success panel shows the exact backup path. To undo the most recent save before making other collection edits, stop the tool and replace `collection.json` with that backup. For older saves, the job’s `*-saved.json` records the film’s previous artwork references; restore just those fields to avoid reverting later edits to other films. Previous artwork assets remain available.

The inbox, jobs, originals, backups and Python environment are ignored by Git. They remain on disk until you remove them. For publishing, commit `collection.json` and the new `assets/scans/` files, along with the shelf’s scanned-artwork support. Do not include `scanner/.local/` or `scanner/.venv/`. Keep your own backup of the original scans if you want a permanent archive.

## Tests and limits

```sh
scanner/.venv/bin/python -m unittest discover -s scanner -p 'test_*.py' -v
```

Tests cover tilted inserts, perspective correction, unclear-edge fallback, exact panel splitting, invalid corners, original-byte preservation, exports, backup creation and local-request protection. Browser checks cover automatic inbox pickup, cropping, case presets, front/back selection and save validation. The tool has not been tested with a physical scan from your HP ENVY 5030 yet; a real scan is needed to assess detection quality for your artwork and scanner lid.

[HP ENVY 5030 specifications](https://support.hp.com/us-en/product/product-specs/hp-envy-5000-all-in-one-printer-series/model/14095720) · [Apple Image Capture guide](https://support.apple.com/guide/image-capture/image-capture-imgcp1003/mac)

## Scan a multi-movie case

Choose the physical case’s own title, such as **The Conjuring 7 Movie Collection**, when saving its insert. The case has its own artwork record, so saving its spine and front cover does not replace any of the individual movie covers shown inside the shelf popup. Refresh Cover Studio to load newly added case titles if they are not yet listed.

## SteelBook mode: two separate scans

Select **SteelBook · two scans** at the top of Cover Studio.

1. **Open case:** scan the outside of the opened case, or reuse the scan already in the folder. Crop and straighten the outer rectangle. Place the left/right guides at the inner edges of the back/front panels; the centre hinge area is discarded. Check which side is the front.
2. **Closed spine:** close the case and scan the full visible outside spine. Add that second file with **Choose closed-spine scan**, select it from the scan folder, or let the next image from Image Capture attach automatically. It has its own four-corner crop, rotation and preview. Crop the complete closed spine, rather than the narrow printed plate from the open case.
3. Review all three previews, select the film and save. **Save to collection** remains disabled until both crops are ready. The server also enforces two different source images and a completed, upright spine crop.

The front and back are exported from scan 1. The shelf spine is exported only from scan 2 and displayed at full height with no added top strip and at the photograph's original proportions, without a guessed shell or stretched artwork. Deadpool 2 can be selected directly at http://127.0.0.1:8787/?mode=steelbook&film=media-041.

Both original files are retained in their respective `scanner/.local/jobs/<job>/` directories. The save record links the two jobs, and the original collection artwork references are backed up. An existing open-case image can be reused: only the closed-spine image needs to be newly scanned. Do not disassemble the SteelBook for scanning.

This replaces the earlier narrow-spine-plate preset. Older exported files are kept, but the shelf waits for a dedicated closed-spine image for a SteelBook. Normal paper-insert scanning remains a one-scan option. Restart Cover Studio after updating the Python source, then refresh the browser to load the new mode. Existing scan files and jobs are retained across that update.


## Cardboard boxes: front cover and spine

Choose **Cardboard box · front + spine**. Scan the front face against the glass, then crop its four corners. This whole crop is the cover; there are no fold guides. Scan the box spine separately, crop its full artwork upright, and select the collection title before saving. You can upload either image or use the watched scan folder. Both different scans must be cropped before saving.

The box spine uses its actual proportions at full height, with no blue or black cap. Only the front and spine are exported as WebP; existing back-cover artwork stays unchanged. Both original images and a collection backup remain local. Refresh Cover Studio after restarting its server to see the new mode.


## Choose the last case on each shelf

Open **Choose where each shelf ends** in Cover Studio or the local collection. Select the last case on shelves 1, 2, 3 and so on (left to right, then down). Add the next shelf as needed, and press **Save shelf layout**. Collections appear as one case. Changes update `shelf-layout.json` with a local backup and appear in the local collection automatically. Publishing the edited layout to the public site still requires a GitHub push.


## Add a movie with metadata

Open **Add a movie** in Cover Studio or the shelf editor. Search Apple TV by title, select the matching movie/year, review the editable details, choose Blu-ray or 4K and the packaging, then choose which existing case it goes after. Press **Add to collection**. Cover artwork and coloured Apple logos are cached as WebP where available. Missing artwork can be replaced with scans later. Wishlist matches move into the owned collection; existing owned movies are rejected to prevent duplicates. Shelf-end IDs are preserved, and collection order is updated without moving any other cases relative to one another. Original scans and existing artwork are kept. These edits update the local collection; publishing requires a GitHub push.

Apple metadata is retrieved from its public UK catalogue without an API key. Availability can change, and some release dates differ by edition or storefront, so review the year before adding. IMDb scores are not supplied by this lookup.
