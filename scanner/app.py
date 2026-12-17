#!/usr/bin/env python3
"""Local-only scan workbench. Scanner drivers stay with macOS Image Capture."""
from datetime import datetime, timezone
from io import BytesIO
import json
import hashlib
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import threading

from flask import Flask, abort, jsonify, request, send_file, send_from_directory
from PIL import Image
from werkzeug.exceptions import HTTPException
from imaging import detect, read_image, rectify, split_insert, web_image
from catalog import search_movies, movie_details, metadata, cache_artwork

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / 'scanner' / '.local'
INBOX = LOCAL / 'inbox'
JOBS = LOCAL / 'jobs'
BACKUPS = LOCAL / 'backups'
for directory in (INBOX, JOBS, BACKUPS):
    directory.mkdir(parents=True, exist_ok=True)
TOKEN_FILE = LOCAL / 'server-token'
if TOKEN_FILE.is_file():
    TOKEN = TOKEN_FILE.read_text().strip()
else:
    TOKEN = secrets.token_urlsafe(32)
    TOKEN_FILE.write_text(TOKEN)
    TOKEN_FILE.chmod(0o600)
LOCK = threading.Lock()
app = Flask(__name__, static_folder='static', static_url_path='/static')
app.config['MAX_CONTENT_LENGTH'] = 80 * 1024 * 1024
ALLOWED_HOSTS = {'127.0.0.1', 'localhost', '::1'}


@app.before_request
def local_only():
    if request.host.split(':')[0] not in ALLOWED_HOSTS:
        abort(403)
    if request.method == 'POST':
        if request.headers.get('X-Scan-Token') != TOKEN:
            abort(403)
        origin = request.headers.get('Origin')
        if origin and origin != request.host_url.rstrip('/'):
            abort(403)


@app.after_request
def headers(response):
    response.headers['Cache-Control'] = 'no-store'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    response.headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"
    return response


@app.errorhandler(Exception)
def handle_error(error):
    if isinstance(error, HTTPException):
        message = 'The scan is too large. Use 300 or 600 dpi, up to 80 MB.' if error.code == 413 else error.description
        return jsonify(error=message), error.code
    if isinstance(error, (ValueError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning)):
        return jsonify(error=str(error)), 400
    app.logger.exception('Scan processing failed')
    return jsonify(error='Could not process this scan. Try again or choose a different image.'), 500


def job_path(job):
    if not re.fullmatch(r'[a-f0-9]{24}', job):
        abort(404)
    path = JOBS / job
    if not path.is_dir():
        abort(404)
    return path


def load_source(path):
    with Image.open(path / 'source.png') as source:
        return source.convert('RGB')


def describe(job):
    path = job_path(job)
    image = load_source(path)
    preview = image.copy()
    preview.thumbnail((1600, 1600))
    preview.save(path / 'preview.jpg', quality=90)
    kind = json.loads((path / 'metadata.json').read_text()).get('kind', 'insert')
    return {'job': job, 'kind': kind, 'source': f'/api/jobs/{job}/preview.jpg?v={secrets.token_hex(3)}', 'size': image.size, **detect(image, kind)}


def new_job(contents, filename, kind='insert'):
    if kind not in ('insert', 'spine', 'cover'):
        raise ValueError('Choose an insert, front-cover or spine scan.')
    image = read_image(contents, kind)
    job = secrets.token_hex(12)
    path = JOBS / job
    path.mkdir()
    # Keep the original bytes, including embedded scan resolution, untouched.
    with Image.open(BytesIO(contents)) as source:
        extension = {'JPEG': 'jpg', 'TIFF': 'tiff', 'PNG': 'png', 'WEBP': 'webp', 'BMP': 'bmp'}[source.format]
    original = 'original.' + extension
    (path / original).write_bytes(contents)
    (path / 'metadata.json').write_text(json.dumps({'filename': Path(filename).name, 'original': original, 'kind': kind, 'sourceHash': hashlib.sha256(contents).hexdigest(), 'createdAt': datetime.now(timezone.utc).isoformat()}))
    image.save(path / 'source.png', compress_level=2)
    return describe(job)


@app.get('/')
def home():
    return send_from_directory(app.static_folder, 'index.html')


@app.get('/api/config')
def config():
    data = json.loads((ROOT / 'collection.json').read_text())
    return jsonify(apiVersion=3, token=TOKEN, inbox=str(INBOX), films=[{'id': f['id'], 'title': f['title'], 'year': f.get('year'), 'scanned': bool(f.get('spine')), 'caseType': f.get('caseType', '')} for f in data['films']])


@app.post('/api/upload')
def upload():
    scan = request.files.get('scan')
    if not scan:
        raise ValueError('Choose a scan image first.')
    return jsonify(new_job(scan.read(), scan.filename or 'scan', request.form.get('kind', 'insert')))


def shelf_cases():
    films = json.loads((ROOT / 'collection.json').read_text())['films']
    contained = {member for film in films for member in film.get('filmIds', [])}
    ordered = sorted([f for f in films if f.get('status') == 'owned' and f['id'] not in contained], key=lambda f: f.get('shelfOrder', float('inf')))
    return [{'id': f['id'], 'title': f['title'], 'year': f.get('year')} for f in ordered]


@app.get('/shelves')
def shelf_editor():
    return send_from_directory(app.static_folder, 'shelves.html')


@app.get('/movies')
def movie_editor():
    return send_from_directory(app.static_folder, 'movies.html')


@app.post('/api/movie-search')
def find_movies():
    return jsonify(results=search_movies(request.json.get('query')))


@app.post('/api/movie-details')
def get_movie_details():
    return jsonify(movie=metadata(movie_details(request.json.get('id'))))


@app.post('/api/movies')
def add_movie():
    payload = request.json
    ident = payload.get('id')
    content = movie_details(ident)
    details = metadata(content)
    for key, limit in [('title',250), ('ukRating',30), ('overview',10000)]:
        value = payload.get(key, details[key])
        if not isinstance(value, str) or len(value) > limit or (key == 'title' and not value.strip()):
            raise ValueError('Check the movie title, certificate and synopsis.')
        details[key] = value.strip()
    for key, low, high in [('year',1870,2100), ('runtime',1,1000)]:
        value = payload.get(key, details[key])
        if value is not None and (type(value) is not int or not low <= value <= high):
            raise ValueError('Check the release year and runtime.')
        details[key] = value
    genres = payload.get('genres', details['genres'])
    if not isinstance(genres,list) or len(genres)>15 or any(not isinstance(g,str) or not 1 <= len(g.strip()) <= 50 for g in genres):
        raise ValueError('Enter genres separated by commas.')
    details['genres'] = list(dict.fromkeys(g.strip() for g in genres))
    format_name = payload.get('format','Blu-ray')
    packaging = payload.get('packaging','standard')
    if format_name not in ('Blu-ray','4K UHD') or packaging not in ('standard','steelbook','cardboard'):
        raise ValueError('Choose the disc format and packaging.')
    with LOCK:
        path = ROOT / 'collection.json'
        data = json.loads(path.read_text())
        existing = next((f for f in data['films'] if not f.get('filmIds') and (f.get('catalogId') == ident or ident in f.get('artworkSource','') or (f['title'].casefold() == details['title'].casefold() and f.get('year') == details['year']))),None)
        if existing and existing.get('status') == 'owned':
            raise ValueError('This movie is already in your collection, possibly inside a collection case.')
        cases = shelf_cases()
        after = payload.get('after')
        if not isinstance(after,str) or (after and not any(case['id'] == after for case in cases)):
            raise ValueError('Choose an existing case to place the movie after, or the start of the collection.')
        film = dict(existing) if existing else dict(id='movie-' + secrets.token_hex(6), poster='', logo='', spineColor='#303b3a', franchise='', boxSet='', edition='')
        film.update(details, type='Film', catalogId=ident, status='owned', formats=[format_name], addedAt=datetime.now(timezone.utc).isoformat())
        film.pop('caseType',None)
        if packaging != 'standard': film['caseType'] = packaging
        if packaging == 'cardboard': film['spineFullHeight'] = True
        else: film.pop('spineFullHeight',None)
        warnings = cache_artwork(ROOT, film, content)
        if existing:
            data['films'][data['films'].index(existing)] = film
        else:
            data['films'].append(film)
        order = [case['id'] for case in cases]
        order.insert(order.index(after)+1 if after else 0,film['id'])
        positions = {case_id:index+1 for index,case_id in enumerate(order)}
        for item in data['films']:
            if item['id'] in positions: item['shelfOrder'] = positions[item['id']]
        backup = BACKUPS / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + '-' + secrets.token_hex(4) + '-collection.json')
        shutil.copy2(path,backup)
        temporary = path.with_suffix('.json.tmp')
        temporary.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
        os.replace(temporary,path)
    return jsonify(ok=True, title=film['title'], id=film['id'], warnings=warnings)


@app.get('/api/shelf-layout')
def get_shelf_layout():
    return jsonify(layout=json.loads((ROOT / 'shelf-layout.json').read_text()), cases=shelf_cases(), token=TOKEN)


@app.post('/api/shelf-layout')
def save_shelf_layout():
    ends = request.json.get('breakAfter')
    cases = shelf_cases()
    indices = {case['id']: index for index, case in enumerate(cases)}
    if not isinstance(ends, list) or any(not isinstance(ident, str) or ident not in indices for ident in ends):
        raise ValueError('Choose an owned film or collection for every shelf end.')
    positions = [indices[ident] for ident in ends]
    if positions != sorted(set(positions)):
        raise ValueError('Shelf ends must follow your shelf order, without duplicates.')
    with LOCK:
        path = ROOT / 'shelf-layout.json'
        layout = json.loads(path.read_text())
        backup = BACKUPS / (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + '-' + secrets.token_hex(4) + '-shelf-layout.json')
        shutil.copy2(path, backup)
        layout['breakAfter'] = ends
        temporary = path.with_suffix('.json.tmp')
        temporary.write_text(json.dumps(layout, ensure_ascii=False, indent=2) + '\n')
        os.replace(temporary, path)
    return jsonify(ok=True, layout=layout)


@app.get('/api/inbox')
def inbox():
    items = []
    for path in INBOX.iterdir():
        if path.suffix.lower() in {'.jpg', '.jpeg', '.png', '.tif', '.tiff', '.webp', '.bmp'} and path.is_file() and not path.is_symlink():
            stat = path.stat()
            # Give Image Capture time to finish writing.
            if datetime.now().timestamp() - stat.st_mtime > 3:
                items.append({'name': path.name, 'key': f'{path.name}:{stat.st_size}:{stat.st_mtime_ns}', 'mtime': stat.st_mtime})
    return jsonify(files=sorted(items, key=lambda item: item['mtime'], reverse=True))


@app.post('/api/import')
def import_scan():
    name = str(request.json.get('name', ''))
    if Path(name).name != name or not name:
        abort(400)
    path = INBOX / name
    if not path.is_file() or path.is_symlink():
        abort(404)
    if path.stat().st_size > app.config['MAX_CONTENT_LENGTH']:
        abort(413)
    return jsonify(new_job(path.read_bytes(), name, request.json.get('kind', 'insert')))


@app.post('/api/open/<target>')
def open_app(target):
    if sys.platform != 'darwin':
        raise ValueError('Open your scanner app manually, then save the image to the scan folder.')
    if target == 'scanner':
        subprocess.run(['open', '-a', 'Image Capture'], check=True, timeout=10)
    elif target == 'inbox':
        subprocess.run(['open', str(INBOX)], check=True, timeout=10)
    else:
        abort(404)
    return jsonify(ok=True)


@app.get('/api/jobs/<job>/<filename>')
def job_file(job, filename):
    if filename not in {'preview.jpg', 'crop.jpg'}:
        abort(404)
    return send_from_directory(job_path(job), filename)


@app.post('/api/jobs/<job>/rotate')
def rotate(job):
    path = job_path(job)
    angle = request.json.get('angle')
    if angle not in (90, 180, 270):
        abort(400)
    image = load_source(path).rotate(angle, expand=True)
    image.save(path / 'source.png', compress_level=2)
    (path / 'crop.png').unlink(missing_ok=True)
    return jsonify(describe(job))


@app.post('/api/jobs/<job>/crop')
def crop(job):
    path = job_path(job)
    kind = json.loads((path / 'metadata.json').read_text()).get('kind', 'insert')
    image = rectify(load_source(path), request.json.get('corners'), kind)
    image.save(path / 'crop.png', compress_level=2)
    preview = image.copy()
    preview.thumbnail((1600, 1000))
    preview.save(path / 'crop.jpg', quality=92)
    return jsonify(crop=f'/api/jobs/{job}/crop.jpg?v={secrets.token_hex(3)}', size=image.size)


@app.post('/api/jobs/<job>/save')
def save(job):
    path = job_path(job)
    payload = request.json
    film_id = str(payload.get('film', ''))
    left, right = float(payload.get('left', 0)), float(payload.get('right', 0))
    if not (path / 'crop.png').is_file():
        raise ValueError('Crop and straighten the insert before saving.')
    with Image.open(path / 'crop.png') as source:
        wrap = source.convert('RGB')
    mode = payload.get('mode', 'standard')
    cardboard = mode == 'cardboard'
    pieces = {'cover': wrap} if cardboard else split_insert(wrap, left, right, payload.get('front', 'right'))
    with LOCK:
        collection = ROOT / 'collection.json'
        data = json.loads(collection.read_text())
        film = next((film for film in data['films'] if film['id'] == film_id), None)
        if not film:
            raise ValueError('Choose a film from the collection.')
        mode = payload.get('mode', 'standard')
        if mode not in ('standard', 'steelbook', 'cardboard'):
            raise ValueError('Choose paper insert, SteelBook or cardboard-box scanning mode.')
        steelbook = mode == 'steelbook' or film.get('caseType') == 'steelbook'
        if film.get('caseType') == 'cardboard' and not cardboard:
            raise ValueError('Use cardboard-box mode for this case.')
        dual = steelbook or cardboard
        spine_path = None
        if dual:
            spine_id = payload.get('spineJob')
            if (steelbook and mode != 'steelbook') or not spine_id or spine_id == job:
                raise ValueError('Two separate scans are required: the front/open case and the spine.')
            spine_path = job_path(str(spine_id))
            open_metadata = json.loads((path / 'metadata.json').read_text())
            if open_metadata.get('kind', 'insert') != ('cover' if cardboard else 'insert'):
                raise ValueError('Use a front-cover scan for cardboard boxes, or the whole open case for SteelBooks.')
            metadata = json.loads((spine_path / 'metadata.json').read_text())
            open_hash = open_metadata.get('sourceHash') or hashlib.sha256((path / open_metadata['original']).read_bytes()).hexdigest()
            spine_hash = metadata.get('sourceHash') or hashlib.sha256((spine_path / metadata['original']).read_bytes()).hexdigest()
            if open_hash == spine_hash:
                raise ValueError('The closed spine must come from a different scan, not another crop of the first image.')
            if metadata.get('kind') != 'spine' or not (spine_path / 'crop.png').is_file():
                raise ValueError('Crop the separate spine scan before saving.')
            with Image.open(spine_path / 'crop.png') as source:
                closed_spine = source.convert('RGB')
            if closed_spine.width >= closed_spine.height or not .015 <= closed_spine.width / closed_spine.height <= (.8 if cardboard else .4):
                raise ValueError('Crop the complete closed spine as a tall, narrow image.')
            pieces['spine'] = closed_spine
        # Use an opaque folder name, never a client-controlled filesystem path.
        revision = secrets.token_hex(8)
        target = ROOT / 'assets' / 'scans' / revision
        target.mkdir(parents=True)
        spine_size = None
        for key, bounds in [('cover', (1000, 1200)), ('back', (1000, 1200)), ('spine', (160, 1100))]:
            if key not in pieces:
                continue
            size = web_image(pieces[key], target / f'{key}.webp', bounds, 88)
            if key == 'spine':
                spine_size = size
        if not cardboard:
            web_image(wrap, target / 'wrap.webp', (2200, 1300), 86)
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + '-' + revision
        backup = BACKUPS / f'{stamp}-collection.json'
        shutil.copy2(collection, backup)
        # Keep the prior artwork references for a transparent, reversible edit.
        old = {key: film.get(key) for key in ('poster', 'posterAspect', 'spine', 'spineAspect', 'spineSource', 'caseType', 'spineFullHeight', 'backCover', 'wraparound', 'coverSource')}
        (path / f'{stamp}-saved.json').write_text(json.dumps({'film': film_id, 'previous': old, 'backup': backup.name, 'export': target.name, 'mode': mode, 'spineJob': payload.get('spineJob') if dual else None}, indent=2))
        base = target.relative_to(ROOT).as_posix()
        film.update(poster=f'{base}/cover.webp', posterAspect=round(pieces['cover'].width / pieces['cover'].height, 6), spine=f'{base}/spine.webp', coverSource='Scanned physical insert')
        if not cardboard:
            film.update(backCover=f'{base}/back.webp', wraparound=f'{base}/wrap.webp')
        film.update(spineAspect=spine_size[0] / spine_size[1], spineSource='closed-case' if steelbook else 'insert')
        if cardboard:
            film.update(caseType='cardboard', spineFullHeight=True, spineSource='box-spine', coverSource='Scanned cardboard box: front cover and spine')
        if steelbook:
            film.update(caseType='steelbook', coverSource='Scanned SteelBook: open case and closed spine')
        temporary = collection.with_suffix('.json.tmp')
        temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n')
        os.replace(temporary, collection)
    originals = [str(path / json.loads((path / 'metadata.json').read_text())['original'])]
    if spine_path:
        originals.append(str(spine_path / json.loads((spine_path / 'metadata.json').read_text())['original']))
    return jsonify(originals=originals, ok=True, title=film['title'], files={key: f'{base}/{key}.webp' for key in (('cover', 'spine') if cardboard else ('cover', 'spine', 'back', 'wrap'))}, backup=str(backup), archive=str(path / json.loads((path / 'metadata.json').read_text())['original']))


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8787)
    args = parser.parse_args()
    print(f'Cover Studio: http://127.0.0.1:{args.port}', flush=True)
    print(f'Save scans to: {INBOX}', flush=True)
    app.run(host='127.0.0.1', port=args.port, debug=False, threaded=False)
