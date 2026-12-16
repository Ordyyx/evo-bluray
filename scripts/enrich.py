#!/usr/bin/env python3
"""Cache matched Apple TV title logos and derive lightweight shelf colours.
Run manually when adding titles; the website never calls Apple at runtime.
"""
import argparse
from datetime import datetime, timezone
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import urlencode
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
PARAMS = {'sf': '143444', 'locale': 'en_GB', 'caller': 'wta', 'v': '46', 'pfm': 'desktop', 'utsk': '0'}

def fetch(url):
    result = subprocess.run(['curl', '--compressed', '--fail', '--silent', '--show-error', '--max-time', '25', '--max-filesize', '10000000', '--url', url], capture_output=True, check=True)
    return result.stdout

def api(path, **params):
    return json.loads(fetch('https://uts-api.itunes.apple.com/uts/v3/' + path + '?' + urlencode(PARAMS | params)))['data']

def normal(value):
    return re.sub(r'[^a-z0-9]', '', value.lower().replace('&', 'and').replace('’', "'"))

def enrich(film, logos):
    poster = ROOT / film.get('poster', '')
    if poster.is_file():
        with Image.open(poster) as img:
            colors = img.convert('RGB').resize((32, 32)).quantize(colors=6).convert('RGB').getcolors(1024)
            colors.sort(reverse=True)
            # Prefer an artwork colour with enough contrast for an ivory title.
            color = next((c for _, c in colors if 25 < sum(c) / 3 < 120), colors[0][1])
            film['spineColor'] = '#%02x%02x%02x' % tuple(round(v * .68) for v in color)
    if not logos or film.get('logo') or film.get('type', 'Film') != 'Film':
        return
    data = api('search', searchTerm=film['title'])
    candidates = {i['id']: i for s in data.get('canvas', {}).get('shelves', []) for i in s.get('items', []) if i.get('type') == 'Movie'}
    matches = [i for i in candidates.values() if normal(i['title']) == normal(film['title']) and abs(datetime.fromtimestamp(i.get('releaseDate', 0) / 1000, timezone.utc).year - film.get('year', 0)) <= 1]
    if len(matches) != 1:
        print('No unambiguous match:', film['title'], flush=True)
        return
    item = matches[0]
    content = api('movies/' + item['id']).get('content', {})
    logo = content.get('images', {}).get('contentLogo')
    if not logo:
        return
    url = logo['url'].replace('{w}', '600').replace('{h}', '300').replace('{f}', 'png')
    with Image.open(BytesIO(fetch(url))) as img:
        img = img.convert('RGBA')
        bbox = img.getchannel('A').getbbox()
        if not bbox:
            return
        img = img.crop(bbox)
        img.thumbnail((480, 96), Image.Resampling.LANCZOS)
        target = ROOT / 'assets' / 'logos' / (film['id'] + '.webp')
        target.parent.mkdir(exist_ok=True)
        img.save(target, 'WEBP', quality=80, method=6)
    film['logo'] = target.relative_to(ROOT).as_posix()
    film['artworkSource'] = item['url']
    print('Saved logo:', film['title'], flush=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--logos', action='store_true', help='Fetch missing logos from Apple TV (UK).')
    args = parser.parse_args()
    path = ROOT / 'collection.json'
    data = json.loads(path.read_text())
    try:
        for film in data['films']:
            try:
                enrich(film, args.logos)
            except (subprocess.SubprocessError, ValueError, KeyError, OSError) as error:
                print(f"Skipped {film['title']}: {error}", flush=True)
            if args.logos:
                time.sleep(.15)
    finally:
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')

if __name__ == '__main__':
    main()
