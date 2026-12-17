"""Apple TV lookup and locally cached web artwork; no API key required."""
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlencode, urlsplit
from PIL import Image

PARAMS = {'sf':'143444', 'locale':'en_GB', 'caller':'wta', 'v':'46', 'pfm':'desktop', 'utsk':'0'}


def fetch(url):
    try:
        return subprocess.check_output(['curl', '--fail', '--silent', '--show-error', '--compressed', '--max-time', '20', '--max-filesize', '10000000', '--url', url], stderr=subprocess.PIPE)
    except subprocess.CalledProcessError as error:
        raise ValueError('Apple TV could not be reached. Please try again.') from error


def api(path, **params):
    try:
        return json.loads(fetch('https://uts-api.itunes.apple.com/uts/v3/' + path + '?' + urlencode(PARAMS | params)))['data']
    except (KeyError, json.JSONDecodeError) as error:
        raise ValueError('Apple TV returned an unreadable result. Please try again.') from error


def year_of(content):
    value = content.get('releaseDate')
    return datetime.fromtimestamp(value / 1000, timezone.utc).year if isinstance(value, (int,float)) else None


def search_movies(query):
    if not isinstance(query, str) or not 2 <= len(query.strip()) <= 150:
        raise ValueError('Enter at least two characters of the movie title.')
    data = api('search', searchTerm=query.strip())
    items = {item['id']:item for shelf in data.get('canvas',{}).get('shelves',[]) for item in shelf.get('items',[]) if item.get('type') == 'Movie'}
    return [dict(id=item['id'], title=item['title'], year=year_of(item)) for item in list(items.values())[:20]]


@lru_cache(maxsize=128)
def movie_details(ident):
    if not isinstance(ident, str) or not re.fullmatch(r'umc\.cmc\.[a-z0-9]+', ident):
        raise ValueError('Choose a movie from the search results.')
    content = api('movies/' + ident).get('content', {})
    if not content.get('title') or content.get('type') not in ('Movie', None):
        raise ValueError('That result is not a movie. Choose another result.')
    return content


def metadata(content):
    seconds = content.get('duration')
    return dict(title=content['title'], year=year_of(content), runtime=round(seconds/60) if isinstance(seconds,(int,float)) else None,
                ukRating=content.get('rating',{}).get('displayName',''), genres=[item['name'] for item in content.get('genres',[]) if item.get('name')],
                overview=content.get('description',''), artworkSource=content.get('url',''))


def cache_artwork(root, film, content):
    warnings = []
    images = content.get('images',{})
    for kind, image in [('poster', images.get('contentImageTall') or images.get('posterArt')), ('logo', images.get('contentLogo'))]:
        if film.get(kind) or not image:
            continue
        try:
            width = 600
            height = round(width * image.get('height',900) / max(1,image.get('width',600)))
            url = image['url'].replace('{w}',str(width)).replace('{h}',str(min(1400,height))).replace('{f}','png')
            host = urlsplit(url).hostname or ''
            if urlsplit(url).scheme != 'https' or not host.endswith('.mzstatic.com'):
                raise ValueError('Unexpected artwork address.')
            with Image.open(BytesIO(fetch(url))) as source:
                result = source.convert('RGBA' if kind == 'logo' else 'RGB')
                if kind == 'logo':
                    bounds = result.getchannel('A').getbbox()
                    if not bounds: continue
                    result = result.crop(bounds)
                result.thumbnail((480,96) if kind == 'logo' else (720,1080), Image.Resampling.LANCZOS)
                path = Path(root) / 'assets' / ('logos' if kind == 'logo' else 'covers') / (film['id'] + '.webp')
                path.parent.mkdir(parents=True, exist_ok=True)
                result.save(path, 'WEBP', quality=84, method=6)
                film[kind] = path.relative_to(root).as_posix()
                if kind == 'poster':
                    film['posterAspect'] = round(result.width/result.height,6)
        except (ValueError, OSError, KeyError):
            warnings.append(f'The {kind} was unavailable. You can scan your own artwork later.')
    return warnings
