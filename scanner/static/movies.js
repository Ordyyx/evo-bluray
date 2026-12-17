const $ = id => document.getElementById(id);
let token, selectedId, cases = [], busy = false, saved = false;
async function api(path, data) {
  const response = await fetch(path, data ? {method:'POST',headers:{'Content-Type':'application/json','X-Scan-Token':token},body:JSON.stringify(data)} : {cache:'no-store'});
  const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Please try again.'); return result;
}
async function action(fn) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('button,input,select,textarea')].map(el => [el,el.disabled]);
  controls.forEach(([el]) => el.disabled = true);
  try { await fn(); } catch(error) { $('movie-status').textContent = error.message; }
  finally { busy=false; controls.forEach(([el,disabled])=>el.disabled=disabled); $('add-movie').disabled=saved; }
}
function locations(defaultAfter) {
  $('after').replaceChildren(new Option('At the start of the collection',''),...cases.map(item=>new Option(`After ${item.title}${item.year?` (${item.year})`:''}`,item.id)));
  $('after').value=defaultAfter || cases.at(-1)?.id || '';
}
$('search-form').addEventListener('submit', event => {
  event.preventDefault();
  action(async()=>{
    $('movie-status').textContent='Searching Apple TV…'; $('movie-form').hidden=true; $('added').hidden=true; $('results').hidden=false; selectedId=null; saved=false;
    const {results}=await api('/api/movie-search',{query:$('query').value});
    $('results').replaceChildren(...results.map(movie=>{
      const button=document.createElement('button'); button.type='button'; button.textContent=`${movie.title}${movie.year?` (${movie.year})`:''}`;
      button.addEventListener('click',()=>action(async()=>{
        $('movie-status').textContent='Getting movie details…'; $('movie-form').hidden=true; selectedId=null;
        const {movie:details}=await api('/api/movie-details',{id:movie.id});
        selectedId=movie.id; saved=false;
        for(const [id,value] of Object.entries({title:details.title,year:details.year,runtime:details.runtime,rating:details.ukRating,genres:details.genres.join(', '),overview:details.overview})) $(id).value=value??'';
        [...$('results').children].forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
        $('chosen-title').textContent=details.title; $('movie-form').hidden=false; $('results').hidden=true;
        $('movie-status').textContent='Check the details, choose its format and position, then add it.';
        $('movie-form').scrollIntoView({behavior:'smooth',block:'start'});
      })); return button;
    }));
    $('movie-status').textContent=results.length?'Choose the matching film and year.':'No films found. Try a different spelling or a shorter title.';
  });
});
$('movie-form').addEventListener('submit',event=>{
  event.preventDefault(); if(!selectedId||saved)return;
  action(async()=>{
    $('movie-status').textContent='Saving the movie and downloading its artwork…';
    const result=await api('/api/movies',{id:selectedId,title:$('title').value,year:$('year').value?Number($('year').value):null,runtime:$('runtime').value?Number($('runtime').value):null,ukRating:$('rating').value,genres:$('genres').value.split(',').map(x=>x.trim()).filter(Boolean),overview:$('overview').value,format:$('format').value,packaging:$('packaging').value,after:$('after').value});
    saved=true; $('movie-status').textContent='Added to your collection.';
    $('added-message').textContent=`${result.title} is on the shelf. The local collection will update automatically. ${result.warnings.join(' ')}`;
    $('scan-added').href=`/?film=${encodeURIComponent(result.id)}${$('packaging').value==='standard'?'':`&mode=${$('packaging').value}`}`;
    $('added').hidden=false;
    const options=await api('/api/shelf-layout'); cases=options.cases; locations(result.id);
  });
});
try {
  const result=await api('/api/shelf-layout'); token=result.token; cases=result.cases; locations();
  $('search-movies').disabled=false; $('movie-status').textContent='Search for a movie to get started.';
} catch(error) { $('movie-status').textContent=error.message; }
