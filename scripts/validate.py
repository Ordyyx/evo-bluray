#!/usr/bin/env python3
"""Validate collection data and every local artwork reference before publishing."""
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
data = json.loads((ROOT / 'collection.json').read_text())
ids = set()
for film in data['films']:
    assert film['id'] not in ids, f"Duplicate ID: {film['id']}"
    ids.add(film['id'])
    assert film['status'] in ('owned', 'wishlist'), film['id']
    assert film['title'] and isinstance(film['genres'], list), film['id']
    assert isinstance(film['formats'], list) and film['formats'], film['id']
    if film.get('spineColor'):
        assert re.fullmatch(r'#[0-9a-fA-F]{6}', film['spineColor']), film['id']
    for key in ('poster', 'logo', 'spine', 'backCover', 'wraparound'):
        asset = film.get(key)
        if asset and not urlsplit(asset).scheme:
            assert asset.startswith('assets/') and (ROOT / asset).is_file(), f"Missing {key}: {film['id']} ({asset})"
by_id = {film['id']: film for film in data['films']}
for film in data['films']:
    if 'filmIds' not in film:
        continue
    members = film['filmIds']
    assert isinstance(members, list) and members and len(members) == len(set(members)), film['id']
    for member_id in members:
        assert member_id in by_id and member_id != film['id'], f"Missing box-set member: {member_id}"
        assert not by_id[member_id].get('filmIds'), 'Nested box sets are not supported'
        assert by_id[member_id]['status'] == film['status'], 'Case and members must have the same ownership status'
layout = json.loads((ROOT / 'shelf-layout.json').read_text())
assert isinstance(layout['standardCasesPerShelf'], int) and 1 <= layout['standardCasesPerShelf'] <= 50
assert isinstance(layout.get('columns', 2), int) and 1 <= layout.get('columns', 2) <= 4
assert len(layout['breakAfter']) == len(set(layout['breakAfter'])), 'Repeated shelf boundary'
for film_id in layout['breakAfter']:
    assert film_id in ids, f"Unknown shelf boundary: {film_id}"
print(f"Validated {len(ids)} unique records, local artwork and shelf boundaries.")
