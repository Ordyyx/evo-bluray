// Physical cases are separate from the movie records they contain.
export function buildShelfLocations(entries, layout) {
  const cases = entries.filter(entry => entry.status === 'owned').slice().sort((a,b) => (a.shelfOrder ?? Infinity) - (b.shelfOrder ?? Infinity));
  const ends = new Set(layout.breakAfter);
  const lastMapped = cases.reduce((last, entry, i) => ends.has(entry.id) ? i : last, -1);
  const locations = new Map();
  let shelf = 1, position = 0;
  for (const [index, entry] of cases.entries()) {
    if (index > lastMapped && position >= layout.standardCasesPerShelf) { shelf++; position = 0; }
    const location = { shelf, case: ++position, overall: index + 1, estimated: index > lastMapped };
    locations.set(entry.id, location);
    for (const member of entry.members || []) locations.set(member.id, location);
    if (ends.has(entry.id)) { shelf++; position = 0; }
  }
  return locations;
}

export function buildShelfEntries(films) {
  const byId = new Map(films.map(film => [film.id, film]));
  const contained = new Set(films.flatMap(film => film.filmIds || []));
  return films.filter(film => !contained.has(film.id)).map(film => {
    if (!film.filmIds?.length) return film;
    const members = film.filmIds.map(id => byId.get(id));
    if (members.some(member => !member || member.filmIds?.length)) {
      throw new Error(`The movies in “${film.title}” could not be loaded.`);
    }
    return { ...film, members,
      genres: [...new Set(members.flatMap(member => member.genres))],
      formats: film.formats.length ? film.formats : [...new Set(members.flatMap(member => member.formats))],
      runtime: members.reduce((sum, member) => sum + (member.runtime || 0), 0),
    };
  });
}

export function matchesEntry(entry, query) {
  if (!query) return true;
  return [entry, ...(entry.members || [])].some(film =>
    [film.title, film.year, film.franchise, film.boxSet, film.edition, ...film.genres, ...film.formats]
      .some(value => String(value ?? '').toLocaleLowerCase().includes(query)));
}

export function caseWidthFor(entry, metrics, measuredRatio) {
  if (entry.caseType === 'steelbook') {
    // A dedicated closed-spine scan is the whole visible spine, not a plate inside a guessed shell.
    if (entry.spineSource === 'closed-case') {
      const ratio = measuredRatio || entry.spineAspect;
      if (Number.isFinite(ratio) && ratio > .005 && ratio < 1) return metrics.height * ratio;
    }
    const thickness = Number.isFinite(entry.closedSpineMm) && entry.closedSpineMm >= 5 && entry.closedSpineMm <= 60 ? entry.closedSpineMm : 15;
    const height = Number.isFinite(entry.caseHeightMm) && entry.caseHeightMm >= 100 && entry.caseHeightMm <= 250 ? entry.caseHeightMm : 171.4;
    return metrics.height * thickness / height;
  }
  const supplied = entry.spineAspect;
  const ratio = measuredRatio || (Number.isFinite(supplied) && supplied > .005 && supplied < 1 ? supplied : 14 / 149);
  return (metrics.height - (entry.spineFullHeight ? 0 : metrics.cap)) * ratio;
}
