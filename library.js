import { el, icon, posterArt, duration, formatBadges, image, loadLibrary } from './shared.js?v=fresh-scans-1';
import { buildShelfEntries, buildShelfLocations, matchesEntry, caseWidthFor } from './shelf-model.mjs?v=collection-page-1';

const byId = id => document.getElementById(id);
const search = byId('search');
const sort = byId('sort');
const genre = byId('genre');
const dialog = byId('film-dialog');
const shelves = byId('shelves');
let library;
let format = '';
let visible = [];
let shelfEntries = [];
let shelfLocations = new Map();
let matchingIds = null;
let activeCase = null;
let selectedMovieId;
let selectedId;
let shelfRows = [];
let shelfBays = 1;
let lastShelfWidth = 0;
let layoutQueued = false;
const spineRatios = new Map();

function queueShelfLayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => { layoutQueued = false; renderShelves(); });
}
function shelfMetrics() {
  const css = getComputedStyle(shelves);
  return {
    height: parseFloat(css.getPropertyValue('--case-height')),
    cap: parseFloat(css.getPropertyValue('--cap-height')),
    inset: parseFloat(css.getPropertyValue('--shelf-inset')),
    target: parseFloat(css.getPropertyValue('--minimum-target')),
  };
}
function caseWidth(film, metrics) {
  return caseWidthFor(film, metrics, spineRatios.get(film.spine));
}
function plasticColor(film) {
  return /^#[0-9a-f]{6}$/i.test(film.caseColor) ? film.caseColor : '';
}
let lastPage;
let returnFocusId;

byId('search-icon').append(icon('search'));
byId('reset').addEventListener('click', () => {
  search.value = ''; genre.value = ''; format = ''; render(); search.focus();
});
for (const control of [sort, genre]) control.addEventListener('change', render);
search.addEventListener('input', render);
for (const button of document.querySelectorAll('[data-format]')) {
  button.addEventListener('click', () => { format = button.dataset.format; render(); });
}
addEventListener('hashchange', render);
dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
});
dialog.addEventListener('close', () => {
  document.body.classList.remove('film-open');
  document.getElementById(returnFocusId)?.focus({ preventScroll: true });
});
byId('previous').addEventListener('click', () => step(-1));
byId('next').addEventListener('click', () => step(1));
dialog.addEventListener('keydown', event => {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault(); step(event.key === 'ArrowLeft' ? -1 : 1);
  }
});
function step(direction) {
  if (activeCase) {
    const index = activeCase.members.findIndex(film => film.id === selectedMovieId);
    if (activeCase.members[index + direction]) showFilm(activeCase.members[index + direction]);
  } else {
    const index = visible.findIndex(film => film.id === selectedId);
    if (visible[index + direction]) showEntry(visible[index + direction]);
  }
}
function showEntry(entry, member = null) {
  selectedId = entry.id;
  activeCase = entry.members?.length ? entry : null;
  showFilm(member || (activeCase ? activeCase.members[0] : entry));
}
function showFilm(film) {
  selectedMovieId = film.id;
  const sequence = activeCase ? activeCase.members : visible;
  const itemWord = activeCase?.members.every(member => member.type === 'Film') ? 'movie' : 'entry';
  const index = sequence.findIndex(item => item.id === film.id);
  const focusedMember = document.activeElement?.closest('.box-film-button')?.id;
  const previousScroll = byId('detail').querySelector('.box-films')?.scrollLeft || 0;
  const meta = [film.year, film.ukRating ? `UK ${film.ukRating}` : '', film.runtime ? duration(film.runtime) : '', film.type !== 'Film' ? film.type : ''].filter(Boolean).join(' · ');
  const logo = image(film.logo, '', 'eager');
  if (logo) logo.className = 'detail-logo';
  const shelfEntry = activeCase || film;
  const facts = [['On the shelf', locationText(shelfEntry.id)], ['Genre', film.genres.join(' / ')], ['Edition', film.edition], ['Packaging', shelfEntry.caseType === 'steelbook' ? 'SteelBook' : ''], ['Box set', activeCase?.title || film.boxSet], ['IMDb', Number.isFinite(film.imdbRating) ? `${film.imdbRating.toFixed(1)} / 10` : '']].filter(([, value]) => value);
  let boxHeader = null;
  if (activeCase) {
    boxHeader = el('section', { class: 'box-set-header', 'aria-label': 'Titles in this case' },
      el('p', { class: 'eyebrow' }, `${activeCase.members.length} ${itemWord === 'movie' ? 'MOVIES' : 'ENTRIES'} · ONE CASE`),
      el('h2', { id: 'box-set-title' }, activeCase.title),
      el('p', { class: 'box-set-hint' }, 'Choose a cover to explore this collection in case order.'),
      el('ol', { class: 'box-films' }, activeCase.members.map((member, position) => {
        const button = el('button', { type: 'button', id: `box-film-${member.id}`, class: 'box-film-button',
          'aria-pressed': String(member.id === film.id), 'aria-label': `${position + 1}. ${member.title} (${member.year})` },
          posterArt(member), el('span', { class: 'box-film-number' }, String(position + 1).padStart(2, '0')),
          el('span', { class: 'box-film-title' }, member.title));
        button.addEventListener('click', () => showFilm(member));
        return el('li', {}, button);
      })));
  }
  dialog.classList.toggle('box-set-dialog', Boolean(activeCase));
  dialog.setAttribute('aria-labelledby', activeCase ? 'box-set-title' : 'detail-title');
  byId('detail').replaceChildren(...[boxHeader, el('div', { class: 'detail-layout' },
    el('div', { class: `cover-stage ${film.formats.includes('4K UHD') ? 'is-uhd' : ''} ${film.caseType === 'steelbook' ? 'is-steelbook' : ''} ${plasticColor(film) ? 'custom-case' : ''}`, style: plasticColor(film) ? `--case-plastic:${plasticColor(film)}` : null },
      el('span', { class: 'case-top', 'aria-hidden': 'true' }, film.formats.includes('4K UHD') ? '4K ULTRA HD' : 'Blu-ray Disc'), posterArt(film, true), el('span', { class: 'case-bottom', 'aria-hidden': 'true' })),
    el('div', { class: 'detail-copy' }, el('p', { class: 'eyebrow' }, activeCase ? `${itemWord.toUpperCase()} ${index + 1} OF ${sequence.length}` : film.status === 'wishlist' ? 'ON THE WISHLIST' : 'FROM THE COLLECTION'), logo,
      el('h2', { id: 'detail-title', tabindex: '-1' }, film.title), el('p', { class: 'detail-meta' }, meta), formatBadges(film),
      film.overview ? el('p', { class: 'synopsis' }, film.overview) : null,
      el('dl', { class: 'film-facts' }, facts.map(([label, value]) => el('div', {}, el('dt', {}, label), el('dd', {}, value))))))].filter(Boolean));
  const filmStrip = byId('detail').querySelector('.box-films');
  if (filmStrip) {
    filmStrip.scrollLeft = previousScroll;
    const selected = byId(`box-film-${film.id}`);
    if (selected.offsetLeft < filmStrip.scrollLeft) filmStrip.scrollLeft = selected.offsetLeft;
    else if (selected.offsetLeft + selected.offsetWidth > filmStrip.scrollLeft + filmStrip.clientWidth) filmStrip.scrollLeft = selected.offsetLeft + selected.offsetWidth - filmStrip.clientWidth;
  }
  if (focusedMember) byId(`box-film-${film.id}`)?.focus({ preventScroll: true });
  byId('previous').textContent = activeCase ? `← Previous ${itemWord}` : '← Previous film';
  byId('next').textContent = activeCase ? `Next ${itemWord} →` : 'Next film →';
  byId('previous').disabled = index <= 0;
  byId('next').disabled = index >= sequence.length - 1;
  byId('detail-position').textContent = `${index + 1} / ${sequence.length}`;
  returnFocusId = `spine-${shelfEntry.id}`;
  if (!dialog.open) {
    dialog.showModal();
    document.body.classList.add('film-open');
  }
}

function spine(film, index, metrics) {
  const uhd = film.formats.includes('4K UHD');
  const memberWord = film.members?.every(member => member.type === 'Film') ? 'movies' : 'entries';
  const button = el('button', { type: 'button', id: `spine-${film.id}`, class: `spine ${uhd ? 'uhd' : 'bluray'} ${film.caseType === 'steelbook' ? 'steelbook' : ''}`, 'aria-label': `${film.title}${film.year ? `, ${film.year}` : ''}, ${film.formats.join(' and ')}. ${film.members ? `View ${film.members.length} ${memberWord}` : 'View cover'}`, 'aria-haspopup': 'dialog', title: film.members ? `${film.title} · ${film.members.length} ${memberWord}` : `${film.title} (${film.year || '—'})` });
  // Collection-derived colours stay useful even when a title has no logo.
  button.style.setProperty('--spine-color', /^#[0-9a-f]{6}$/i.test(film.spineColor) ? film.spineColor : '#303b3a');
  if (plasticColor(film)) {
    button.classList.add('custom-case');
    button.style.setProperty('--case-plastic', plasticColor(film));
  }
  const width = caseWidth(film, metrics);
  button.classList.toggle('search-muted', Boolean(matchingIds && !matchingIds.has(film.id)));
  button.classList.toggle('full-height-spine', Boolean(film.spineFullHeight));
  button.style.setProperty('--case-width', `${width}px`);
  button.style.setProperty('--target-width', `${Math.max(metrics.target, width)}px`);
  const scanned = film.caseType === 'steelbook' && film.spineSource !== 'closed-case' ? null : image(film.spine, '');
  if (scanned) {
    scanned.className = 'scan-spine-art';
    const measure = () => {
      if (!scanned.naturalWidth || !scanned.naturalHeight) return;
      const ratio = scanned.naturalWidth / scanned.naturalHeight;
      if (spineRatios.get(film.spine) !== ratio) {
        spineRatios.set(film.spine, ratio);
        queueShelfLayout();
      }
    };
    scanned.addEventListener('load', measure, { once: true });
    if (scanned.complete) measure();
    button.classList.add('scanned-spine');
    scanned.addEventListener('error', () => button.classList.remove('scanned-spine'), { once: true });
  }
  const logo = !scanned ? image(film.logo, '') : null;
  if (logo) {
    logo.className = 'spine-logo';
    logo.addEventListener('error', () => button.classList.remove('has-logo'), { once: true });
    button.classList.add('has-logo');
  }
  button.append(el('span', { class: 'spine-case', 'aria-hidden': 'true' }, el('span', { class: 'spine-cap', 'aria-hidden': 'true' }),
    el('span', { class: 'spine-body', 'aria-hidden': 'true' }, scanned, logo, el('span', { class: 'spine-title' }, film.title)),
    el('span', { class: 'spine-year', 'aria-hidden': 'true' }, film.members ? `${film.members.length}×` : film.year || '—'),
    el('span', { class: 'spine-disc', 'aria-hidden': 'true' }, '◉')));
  button.addEventListener('click', () => showEntry(film));
  button.addEventListener('keydown', event => {
    let targetIndex;
    if (event.key === 'ArrowRight') targetIndex = index + 1;
    else if (event.key === 'ArrowLeft') targetIndex = index - 1;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const rowIndex = shelfRows.findIndex(row => row.includes(index));
      const column = shelfRows[rowIndex]?.indexOf(index);
      const nextRow = shelfRows[rowIndex + (event.key === 'ArrowDown' ? shelfBays : -shelfBays)];
      if (nextRow) targetIndex = nextRow[Math.min(column, nextRow.length - 1)];
    } else return;
    const target = visible[targetIndex];
    if (target) { event.preventDefault(); byId(`spine-${target.id}`)?.focus(); }
  });
  return el('li', {}, button);
}
function renderShelves() {
  if (!library) return;
  const focusId = document.activeElement?.matches('.spine') ? document.activeElement.id : null;
  const metrics = shelfMetrics();
  const mobile = matchMedia('(max-width: 599px)').matches;
  lastShelfWidth = shelves.clientWidth;
  // Each bay mirrors a shelf that holds eleven standard 14 mm cases.
  // Touch-target spacing affects mobile packing, never the artwork's proportions.
  const standard = (metrics.height - metrics.cap) * 14 / 149;
  const caseCount = library.shelfLayout.standardCasesPerShelf;
  const capacity = standard * caseCount + 2 * (caseCount - 1);
  const board = 10;
  const bayMinimum = capacity + metrics.inset * 2;
  let bays = Math.min(library.shelfLayout.columns || 2, Math.max(1, visible.length));
  while (bays > 1 && bayMinimum * bays + board * (bays + 1) > lastShelfWidth) bays--;
  shelfBays = bays;
  shelves.style.setProperty('--shelf-bays', bays);
  const bayWidth = (lastShelfWidth - board * (bays + 1)) / bays;
  const available = Math.max(1, bayWidth - metrics.inset * 2 - 1);
  const explicitEnds = new Set(sort.value === 'shelf' && lastPage === 'collection' ? library.shelfLayout.breakAfter : []);
  const lastExplicitIndex = visible.reduce((last, film, index) => explicitEnds.has(film.id) ? index : last, -1);
  const physicalShelves = [];
  let group = [], physicalUsed = 0;
  for (let i = 0; i < visible.length; i++) {
    const width = caseWidth(visible[i], metrics);
    if (i > lastExplicitIndex && group.length && physicalUsed + width + 2 > capacity + .01) {
      physicalShelves.push(group); group = []; physicalUsed = 0;
    }
    physicalUsed += width + (group.length ? 2 : 0);
    group.push(i);
    if (explicitEnds.has(visible[i].id)) {
      physicalShelves.push(group); group = []; physicalUsed = 0;
    }
  }
  if (group.length) physicalShelves.push(group);
  shelfRows = [];
  const labels = [];
  for (const [shelfIndex, indices] of physicalShelves.entries()) {
    const parts = [];
    let row = [], used = 0;
    for (const i of indices) {
      const width = Math.max(metrics.target, caseWidth(visible[i], metrics));
      if (!mobile && row.length && used + width + 2 > available + .01) {
        parts.push(row); row = []; used = 0;
      }
      used += width + (row.length ? 2 : 0);
      row.push(i);
    }
    if (row.length) parts.push(row);
    for (const [partIndex, part] of parts.entries()) {
      shelfRows.push(part);
      labels.push({ number: shelfIndex + 1, part: partIndex + 1, total: parts.length });
    }
  }
  bays = Math.min(bays, Math.max(1, shelfRows.length));
  shelfBays = bays;
  shelves.style.setProperty('--shelf-bays', bays);
  const columnWidths = Array.from({ length: bays }, () => 0);
  for (const [rowIndex, indices] of shelfRows.entries()) {
    const width = indices.reduce((sum, i) => sum + Math.max(metrics.target, caseWidth(visible[i], metrics)), 0) + Math.max(0, indices.length - 1) * 2 + metrics.inset * 2;
    columnWidths[rowIndex % bays] = Math.max(columnWidths[rowIndex % bays], Math.ceil(width));
  }
  // Keep both bays the same width; spare room is shared between cases in CSS.
  columnWidths.fill(Math.max(...columnWidths));
  if (mobile) columnWidths.fill(Math.floor(bayWidth));
  const rowElements = shelfRows.map((indices, rowIndex) => {
    const row = el('section', { class: 'shelf-row', 'aria-label': `Shelf ${labels[rowIndex].number}${labels[rowIndex].total > 1 ? `, part ${labels[rowIndex].part} of ${labels[rowIndex].total}` : ''}` },
      el('div', { class: 'shelf-row-label' },
        el('span', {}, `SHELF ${String(labels[rowIndex].number).padStart(2, '0')}${labels[rowIndex].total > 1 ? ` · ${labels[rowIndex].part}/${labels[rowIndex].total}` : ''}`),
        el('span', {}, `${String(indices[0] + 1).padStart(3, '0')} — ${String(indices.at(-1) + 1).padStart(3, '0')}`)),
      el('ul', { class: 'spine-row', role: 'list' }, indices.map(i => spine(visible[i], i, metrics))),
      el('div', { class: 'shelf-ledge', 'aria-hidden': 'true' }));
    row.classList.toggle('is-narrow', columnWidths[rowIndex % bays] < 140);
    return row;
  });
  if (rowElements.length) {
    // Fill the final grid cell so the cabinet has a complete rectangular frame.
    while (rowElements.length % bays) {
      rowElements.push(el('div', { class: 'shelf-row shelf-row-empty', 'aria-hidden': 'true' },
        el('div', { class: 'shelf-row-label' }), el('div', { class: 'spine-row' }), el('div', { class: 'shelf-ledge' })));
    }
    const frame = el('div', { class: 'cabinet-frame' }, rowElements);
    frame.style.gridTemplateColumns = columnWidths.map(width => `${width}px`).join(' ');
    frame.style.width = `${columnWidths.reduce((sum, width) => sum + width, 0) + board * (bays + 1)}px`;
    shelves.replaceChildren(frame);
  } else shelves.replaceChildren();
  shelves.setAttribute('aria-busy', 'false');
  if (focusId) byId(focusId)?.focus({ preventScroll: true });
}
function locationText(id) {
  const location = shelfLocations.get(id);
  return location ? `Shelf ${location.shelf} · Case ${location.case}` : 'Wishlist';
}
function renderSearchResults(matches, query) {
  const results = byId('search-results');
  results.hidden = !query || !matches.length;
  results.replaceChildren(...(query ? matches.map(entry => {
    const members = entry.members?.filter(member => matchesEntry(member, query)) || [];
    const member = members.length === 1 ? members[0] : null;
    const open = el('button', { type: 'button', class: 'search-result-title', id: `result-${entry.id}` },
      el('span', {}, member?.title || entry.title),
      el('small', {}, member ? entry.title : entry.year || (entry.members ? `${entry.members.length} titles` : '')));
    open.addEventListener('click', () => { showEntry(entry, member); returnFocusId = open.id; });
    const location = shelfLocations.get(entry.id);
    const position = location ? el('button', { type:'button', class:'search-result-location', 'aria-label':`Show ${entry.title} on shelf ${location.shelf}, case ${location.case}` }, locationText(entry.id), el('small', {}, location.estimated ? 'Estimated · Show on shelf' : 'Show on shelf')) : el('span', { class:'search-result-location' }, 'Wishlist');
    if (location) position.addEventListener('click', () => {
      sort.value = 'shelf'; genre.value = ''; format = ''; render();
      const target = byId(`spine-${entry.id}`);
      target?.focus({ preventScroll:true });
      target?.scrollIntoView({ behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block:'center', inline:'center' });
    });
    return el('div', { class:'search-result' }, open, position);
  }) : []));
}
function render() {
  if (!library) return;
  const [route, encodedGenre] = location.hash.slice(1).split('/');
  const page = route === 'wishlist' ? 'wishlist' : 'collection';
  if (page !== lastPage) {
    search.value = ''; genre.value = ''; format = '';
    const genres = [...new Set(shelfEntries.filter(film => film.status === (page === 'wishlist' ? 'wishlist' : 'owned')).flatMap(film => film.genres))].sort();
    genre.replaceChildren(el('option', { value: '' }, 'All genres'), ...genres.map(name => el('option', { value: name }, name)));
    lastPage = page;
  }
  // Preserve links from the previous collection interface.
  if (encodedGenre && page !== 'wishlist' && genre.dataset.route !== encodedGenre) {
    try { genre.value = decodeURIComponent(encodedGenre); } catch { /* Ignore malformed links. */ }
    genre.dataset.route = encodedGenre;
  } else if (!encodedGenre) delete genre.dataset.route;
  const base = shelfEntries.filter(film => film.status === (page === 'wishlist' ? 'wishlist' : 'owned'));
  const query = search.value.trim().toLocaleLowerCase();
  visible = base.filter(film => (!format || film.formats.includes(format)) && (!genre.value || film.genres.includes(genre.value)));
  const matches = visible.filter(film => matchesEntry(film, query));
  matchingIds = query ? new Set(matches.map(film => film.id)) : null;
  const orders = {
    shelf: (a, b) => (a.shelfOrder ?? Infinity) - (b.shelfOrder ?? Infinity),
    title: (a, b) => a.title.localeCompare(b.title),
    year: (a, b) => (b.year || 0) - (a.year || 0),
    added: (a, b) => (b.addedAt || '').localeCompare(a.addedAt || '') || (b.shelfOrder || 0) - (a.shelfOrder || 0),
    runtime: (a, b) => (b.runtime || 0) - (a.runtime || 0),
  };
  visible.sort(orders[sort.value]);
  for (const link of document.querySelectorAll('[data-route]')) {
    if (link.dataset.route === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const button of document.querySelectorAll('[data-format]')) button.setAttribute('aria-pressed', String(button.dataset.format === format));
  byId('collection-title').textContent = page === 'wishlist' ? 'Film wishlist' : 'Film collection';
  const titleCount = base.reduce((sum, entry) => sum + (entry.members?.length || 1), 0);
  byId('stats').replaceChildren(...[[titleCount, page === 'wishlist' ? 'Wishlist titles' : 'Films & series'], ...(page === 'collection' ? [[base.length, 'Cases']] : []), [base.filter(film => film.formats.includes('4K UHD')).length, '4K cases']].map(([value, label]) => el('div', {}, el('strong', {}, value), el('span', {}, label))));
  byId('all-count').textContent = base.length;
  byId('result-count').textContent = query ? `${matches.length} ${matches.length === 1 ? 'matching case' : 'matching cases'}` : '';
  byId('result-count').hidden = !query;
  byId('empty').hidden = matches.length > 0;
  shelves.hidden = !matches.length;
  renderSearchResults(matches, query);
  renderShelves();
}
new ResizeObserver(() => {
  if (shelves.clientWidth !== lastShelfWidth) queueShelfLayout();
}).observe(shelves);
function applyLibrary(data) {
  library = data;
  shelfEntries = buildShelfEntries(data.films);
  shelfLocations = buildShelfLocations(shelfEntries, data.shelfLayout);
  if (lastPage) {
    const selectedGenre = genre.value;
    const names = [...new Set(shelfEntries.filter(film => film.status === (lastPage === 'wishlist' ? 'wishlist' : 'owned')).flatMap(film => film.genres))].sort();
    genre.replaceChildren(el('option', { value: '' }, 'All genres'), ...names.map(name => el('option', { value: name }, name)));
    genre.value = names.includes(selectedGenre) ? selectedGenre : '';
  }
  byId('owned-count').textContent = data.films.filter(film => film.status === 'owned' && !film.filmIds?.length).length;
  byId('wish-count').textContent = data.films.filter(film => film.status === 'wishlist' && !film.filmIds?.length).length;
  render();
}
if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
  const editorLink = byId('edit-shelves');
  editorLink.hidden = false;
  editorLink.href = `http://${location.hostname}:8787/shelves`;
  const movieLink = byId('add-movie-link');
  movieLink.hidden = false;
  movieLink.href = `http://${location.hostname}:8787/movies`;
}
loadLibrary().then(data => {
  applyLibrary(data);
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    let snapshot = JSON.stringify(data), refreshing = false;
    async function refreshLocalScans() {
      if (refreshing || document.hidden || dialog.open) return;
      refreshing = true;
      try {
        const updated = await loadLibrary();
        const nextSnapshot = JSON.stringify(updated);
        if (nextSnapshot !== snapshot && !dialog.open) {
          applyLibrary(updated);
          snapshot = nextSnapshot;
        }
      } catch { /* Keep the current shelf if the local server is temporarily unavailable. */ }
      finally { refreshing = false; }
    }
    setInterval(refreshLocalScans, 5000);
    addEventListener('focus', refreshLocalScans);
    document.addEventListener('visibilitychange', refreshLocalScans);
  }
}).catch(error => {
  shelves.setAttribute('aria-busy', 'false');
  byId('empty').hidden = false;
  byId('empty-title').textContent = 'The shelf couldn’t be opened.';
  byId('empty-copy').textContent = error.message;
  byId('reset').textContent = 'Try again ↗';
  byId('reset').addEventListener('click', () => location.reload(), { once: true });
  byId('result-count').textContent = 'Collection unavailable';
});
