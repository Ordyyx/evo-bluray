import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildShelfEntries, buildShelfLocations, matchesEntry } from '../shelf-model.mjs';

const data = JSON.parse(await readFile(new URL('../collection.json', import.meta.url)));
const entries = buildShelfEntries(data.films);
const box = entries.find(entry => entry.id === 'conjuring-7-movie-collection');
const expected = ['The Nun', 'Annabelle: Creation', 'The Nun II', 'Annabelle', 'The Conjuring', 'Annabelle Comes Home', 'The Conjuring 2'];

test('physical shelf and case numbers include collections and remain independent of search', () => {
  const layout={breakAfter:['media-036','media-002','media-066'],standardCasesPerShelf:11};
  const locations=buildShelfLocations(entries,layout);
  assert.equal(locations.get('media-036').shelf,1);
  assert.equal(locations.get('media-036').case,10);
  assert.equal(locations.get(box.id).shelf,2);
  assert.equal(locations.get(box.id).case,1);
  for (const member of box.members) assert.deepEqual(locations.get(member.id),locations.get(box.id));
  assert.equal(locations.get('media-002').shelf,2);
  assert.equal(locations.get('media-002').case,10);
  const matches=entries.filter(entry=>matchesEntry(entry,'annabelle'));
  assert.equal(matches.length,1);
  assert.equal(locations.get(matches[0].id).shelf,2);
  assert.equal(locations.get(matches[0].id).case,1);
  assert.equal(locations.get('media-003').estimated,false);
  assert.equal(locations.get('gavin-stacey-complete-collection').estimated,true);
});

test('one physical case contains the seven movies in the requested order', () => {
  assert.deepEqual(box.members.map(film => film.title), expected);
  assert.equal(entries.filter(entry => entry.id === box.id).length, 1);
  for (const id of box.filmIds) assert.equal(entries.some(entry => entry.id === id), false);
  assert.equal(entries.filter(entry => entry.status === 'owned').length, 108);
  assert.equal(entries.filter(entry => entry.status === 'owned').reduce((total, entry) => total + (entry.members?.length || 1), 0), 156);
});

test('movies retain their own covers, ratings and metadata', () => {
  for (const member of box.members) {
    assert.equal(member, data.films.find(film => film.id === member.id));
    assert.ok(member.poster);
    assert.ok(member.year);
    assert.ok(member.runtime);
  }
  assert.ok(entries.find(entry => entry.title === 'The Conjuring: The Devil Made Me Do It'));
  assert.ok(entries.find(entry => entry.title === 'The Conjuring: Last Rites'));
});

test('search and genre filtering can find the case through its members', () => {
  for (const member of box.members) assert.ok(matchesEntry(box, member.title.toLocaleLowerCase()));
  assert.ok(matchesEntry(box, '2013'));
  assert.ok(matchesEntry(box, '7 movie collection'));
  assert.ok(box.genres.includes('Fantasy'));
  assert.equal(matchesEntry(box, 'zzzzzz'), false);
});

test('missing or nested members are rejected', () => {
  assert.throws(() => buildShelfEntries([{id:'case',filmIds:['missing'],formats:[]}]), /could not be loaded/);
});

test('a closed SteelBook spine scan determines its full displayed width', async () => {
  const {caseWidthFor}=await import('../shelf-model.mjs');
  const entry={caseType:'steelbook',spineSource:'closed-case',spineAspect:.09,closedSpineMm:15};
  const desktop={height:276,cap:24};
  assert.equal(caseWidthFor(entry,desktop,.08),276*.08);
  assert.equal(caseWidthFor(entry,desktop,.1),276*.1);
  assert.equal(caseWidthFor(entry,{height:250,cap:22},.08),250*.08);
  assert.equal(caseWidthFor(entry,desktop),276*.09);
});

test('paper-insert spines still follow the actual artwork proportions', async () => {
  const {caseWidthFor}=await import('../shelf-model.mjs');
  assert.equal(caseWidthFor({}, {height:276,cap:24}, .09),252*.09);
  assert.equal(caseWidthFor({}, {height:250,cap:22}, .09),228*.09);
});

test('Harry Potter artwork covers the complete case without changing its proportions', async () => {
  const {caseWidthFor}=await import('../shelf-model.mjs');
  const entry=entries.find(entry=>entry.id==='harry-potter-8-film-collection');
  assert.equal(entry.spineFullHeight,true);
  assert.ok(entry.formats.includes('4K UHD'));
  assert.equal(caseWidthFor(entry,{height:276,cap:24},.2),276*.2);
  assert.equal(caseWidthFor(entry,{height:280,cap:24},.2),280*.2);
});
