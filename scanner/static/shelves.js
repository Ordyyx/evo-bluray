const $ = id => document.getElementById(id);
let cases = [], ends = [], token, busy = false;
const position = id => cases.findIndex(item => item.id === id);
const title = item => `${item.title}${item.year ? ` (${item.year})` : ''}`;
function valid() {
  return ends.every((id, index) => position(id) >= 0 && (!index || position(id) > position(ends[index - 1])));
}
function update() {
  $('save-layout').disabled = busy || !valid();
  const last = ends.length ? position(ends.at(-1)) : -1;
  $('add-shelf').disabled = busy || !valid() || last === cases.length - 1;
  $('remaining').textContent = valid() ? `${cases.length - last - 1} cases remain after your last mapped shelf.` : 'Choose a last case for each shelf in shelf order.';
}
function render() {
  const rows = ends.map((id, index) => {
    const row = document.createElement('div'); row.className = 'shelf-end';
    const label = document.createElement('label'); label.htmlFor = `end-${index}`; label.textContent = `Shelf ${index + 1}`;
    const select = document.createElement('select'); select.id = label.htmlFor;
    select.append(new Option('Choose the last case…', ''));
    const lower = index ? position(ends[index - 1]) : -1;
    const upper = index < ends.length - 1 && ends[index + 1] ? position(ends[index + 1]) : cases.length;
    cases.forEach((item, i) => { if (i > lower && i < upper) select.append(new Option(title(item), item.id)); });
    select.value = id;
    select.addEventListener('change', () => { ends[index] = select.value; $('status').textContent = 'Unsaved changes'; render(); $(`end-${index}`).focus(); });
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'text-button'; remove.textContent = 'Remove'; remove.setAttribute('aria-label', `Remove shelf ${index + 1} boundary`);
    remove.addEventListener('click', () => { ends.splice(index, 1); $('status').textContent = 'Unsaved changes'; render(); });
    const range = document.createElement('p'); range.className = 'shelf-range';
    const last = position(id), first = lower + 1;
    range.textContent = last >= first ? `${cases[first].title} → ${cases[last].title} · ${last - first + 1} cases` : 'Choose the case furthest to the right on this shelf.';
    row.append(label, select, remove, range); return row;
  });
  $('shelf-ends').replaceChildren(...rows); update();
}
$('add-shelf').addEventListener('click', () => { ends.push(''); $('status').textContent = 'Choose the next shelf’s last case.'; render(); $(`end-${ends.length - 1}`).focus(); });
$('layout-form').addEventListener('submit', async event => {
  event.preventDefault(); if (busy || !valid()) return;
  busy = true; document.querySelectorAll('#layout-form select, #layout-form button').forEach(el => el.disabled = true);
  $('status').textContent = 'Saving…';
  try {
    const response = await fetch('/api/shelf-layout', { method:'POST', headers:{'Content-Type':'application/json','X-Scan-Token':token}, body:JSON.stringify({breakAfter:ends}) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error);
    ends = result.layout.breakAfter;
    $('status').textContent = 'Saved. Your local collection will update automatically within a few seconds.';
  } catch (error) { $('status').textContent = `Could not save: ${error.message}`; }
  finally { busy = false; render(); }
});
try {
  const response = await fetch('/api/shelf-layout', {cache:'no-store'});
  const result = await response.json(); if (!response.ok) throw new Error(result.error);
  cases = result.cases; ends = result.layout.breakAfter.slice(); token = result.token;
  render(); $('status').textContent = 'Choose the last case on each shelf, then save.';
} catch (error) { $('status').textContent = `Could not load shelves: ${error.message}`; }
