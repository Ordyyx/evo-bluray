const $ = id => document.getElementById(id);
let token, films = [], job = null, corners = [], detected = [], busy = false, saved = false;
let openCrop = null, spineJob = null, spineCorners = [], spineDetected = [], spineCrop = null;
let waitingForSpine = false, inboxReady = false;
const seen = new Set();
const steelbook = () => $('scan-mode').value === 'steelbook';
const cardboard = () => $('scan-mode').value === 'cardboard';
const twoScans = () => steelbook() || cardboard();
const firstKind = () => cardboard() ? 'cover' : 'insert';
function message(text, error = false) {
  $('notice').hidden = !text;
  $('notice').textContent = text;
  $('notice').classList.toggle('error', error);
}
async function api(path, data, form = false) {
  const options = data === undefined ? {} : {method:'POST',headers:{'X-Scan-Token':token},body:form?data:JSON.stringify(data)};
  if (data !== undefined && !form) options.headers['Content-Type']='application/json';
  const response=await fetch(path,options),result=await response.json();
  if (!response.ok) throw new Error(result.error || 'The request could not be completed.');
  return result;
}
function saveState() {
  const ready=Boolean(openCrop && $('film').value && (!twoScans() || spineCrop) && !saved);
  $('save').disabled=busy || !ready;
  $('save-status').textContent=saved?'Artwork saved.':!openCrop?'Crop the first scan before saving.':twoScans()&&!spineCrop?'Both scans are required. Add and crop the spine.':!$('film').value?'Choose a film to save this artwork.':twoScans()?'Both scans ready.':'Artwork ready.';
}
async function action(fn) {
  if (busy) return;
  busy=true;
  const controls=[...document.querySelectorAll('button,input,select')].map(el=>[el,el.disabled]);
  controls.forEach(([el])=>el.disabled=true);
  document.body.classList.add('busy');
  try {await fn();} catch(error){message(error.message,true);$('notice').scrollIntoView({behavior:'smooth',block:'nearest'});}
  finally {busy=false;controls.forEach(([el,disabled])=>el.disabled=disabled);document.body.classList.remove('busy');saveState();}
}
function clearSpine() {
  spineJob=null;spineCrop=null;spineCorners=[];spineDetected=[];
  $('spine-edit-controls').hidden=true;$('closed-spine-result').hidden=true;
  $('spine-status').textContent='Waiting for a spine scan.';
}
function updateMode() {
  const dual=twoScans();
  $('mode-summary').textContent=dual?'Scan 1: open case for front and back. Scan 2: spine. Both are required.':'One scan supplies the front, printed spine and back.';
  $('import-title').textContent=dual?'Scan 1 · The open SteelBook':'Bring in an insert';
  $('import-instructions').textContent=dual?'Scan the outside of the fully opened SteelBook. An existing open-case scan works too: choose it from the scan folder or drop it here. The front and back come from this image.':'Remove the paper insert and lay it flat, artwork down. Leave a little space around all four edges. Use a contrasting sheet behind it if the artwork blends into the scanner lid.';
  $('open-crop-title').textContent=dual?'Crop the open case':'Find the edges';
  $('split-title').textContent=dual?'Front and back, then the spine':'A cover. A spine. A perfect fit.';
  $('split-hint').textContent=dual?'Put the left guide at the end of the left panel and the right guide at the start of the right panel. The centre hinge area is discarded.':'Check the two fold lines. Case widths and print margins vary, so these are starting points.';
  $('left-fold-label').textContent=dual?'Left panel ends':'Left fold';
  $('right-fold-label').textContent=dual?'Right panel starts':'Right fold';
  $('preset-label').hidden=dual;
  $('closed-spine-step').hidden=!dual;
  if(cardboard()) {
    $('mode-summary').textContent='Scan 1: front cover. Scan 2: spine. Both are required.';
    $('import-title').textContent='Scan 1 · The box front';
    $('import-instructions').textContent='Lay the front of the cardboard box flat against the scanner glass. Leave space around its edges. The entire crop becomes the front cover.';
    $('open-crop-title').textContent='Crop the front cover';
    $('split-title').textContent='Front cover and box spine';
    $('split-hint').textContent='The full first crop is your cover. Add a separate spine scan below; no fold lines or back-cover scan are needed.';
  }
  for(const selector of ['.split-controls','#split-editor','.sliders']) document.querySelector(selector).hidden=cardboard();
  $('back-preview').parentElement.hidden=cardboard();
  $('spine-step-title').textContent=cardboard()?'Scan 2 · The box spine':'Scan the spine';
  $('spine-instructions').textContent=cardboard()?'Lay the box spine against the scanner glass. Crop its complete artwork, including the top and bottom. This becomes the full-height shelf spine, with no plastic strip.':'Close the SteelBook and scan its complete outside spine. Crop to the edges of the closed case, including its visible top and bottom.';
  $('save-description').textContent=cardboard()?'Saves only the front cover and spine as WebP. Both original scans and a collection backup stay on this Mac. Existing back-cover artwork is kept.':'Saves the front, spine, back and full insert as WebP. Your original scans and a collection backup stay on this Mac. Existing artwork files are kept.';
  waitingForSpine=dual && Boolean(openCrop) && !spineJob;
  if (openCrop) renderSplit();
  saveState();
}
$('scan-mode').addEventListener('change',()=>{
  job=null;openCrop=null;saved=false;clearSpine();waitingForSpine=false;
  $('crop-step').hidden=true;$('split-step').hidden=true;$('success').hidden=true;
  updateMode();message('Mode changed. Add the first scan for this mode. Earlier scan files are kept.');
});
function setJob(result) {
  job=result.job;corners=structuredClone(result.corners);detected=structuredClone(result.corners);
  openCrop=null;saved=false;clearSpine();waitingForSpine=false;
  $('source').src=result.source;$('detection-message').textContent=result.message;
  $('confidence').textContent=result.confidence==='detected'?'EDGES FOUND':'CHECK CROP';
  $('crop-step').hidden=false;$('split-step').hidden=true;$('success').hidden=true;
  drawCorners('open');saveState();message('First scan ready. Check the four corners.');
  $('crop-step').scrollIntoView({behavior:'smooth',block:'start'});
}
function setSpine(result) {
  spineJob=result.job;spineCorners=structuredClone(result.corners);spineDetected=structuredClone(result.corners);
  spineCrop=null;waitingForSpine=false;saved=false;
  $('spine-source').src=result.source;$('spine-status').textContent=result.message;
  $('spine-edit-controls').hidden=false;$('closed-spine-result').hidden=true;
  drawCorners('spine');renderSplit();saveState();message('Second scan ready. Crop the complete spine.');
  $('closed-spine-step').scrollIntoView({behavior:'smooth',block:'start'});
}
async function upload(file,kind=firstKind()) {
  if (!file) return;
  if (kind!=='spine'&&job&&!saved&&!confirm('Replace the current open scan? Its crop has not been saved to the collection.')) return;
  await action(async()=>{
    message(kind==='spine'?'Finding the spine…':'Finding the cover edges…');
    const data=new FormData();data.append('scan',file);data.append('kind',kind);
    const result=await api('/api/upload',data,true);
    if(kind==='spine')setSpine(result);else setJob(result);
  });
}
$('scan-file').addEventListener('change',event=>{upload(event.target.files[0]);event.target.value='';});
$('spine-file').addEventListener('change',event=>{upload(event.target.files[0],'spine');event.target.value='';});
const drop=$('drop-zone');
for(const type of ['dragenter','dragover'])drop.addEventListener(type,event=>{event.preventDefault();drop.classList.add('dragging');});
for(const type of ['dragleave','drop'])drop.addEventListener(type,event=>{event.preventDefault();drop.classList.remove('dragging');});
drop.addEventListener('drop',event=>upload(event.dataTransfer.files[0]));
$('open-scanner').addEventListener('click',()=>action(async()=>{await api('/api/open/scanner',{});message('Image Capture is open. Scan in colour and save into the scan folder.');}));
$('open-inbox').addEventListener('click',()=>action(async()=>{await api('/api/open/inbox',{});message('Scan folder opened in Finder.');}));
$('copy-path').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('inbox-path').textContent);message('Scan folder path copied.');}catch{message('Select and copy the folder path shown above.');}});
function drawCorners(which) {
  const points=which==='spine'?spineCorners:corners;
  const prefix=which==='spine'?'spine':'crop';
  $(prefix+'-polygon').setAttribute('points',points.map(([x,y])=>`${x*1000},${y*1000}`).join(' '));
  for(const handle of document.querySelectorAll(which==='spine'?'[data-spine-corner]':'[data-corner]')) {
    const index=Number(which==='spine'?handle.dataset.spineCorner:handle.dataset.corner);
    handle.style.left=`${points[index][0]*100}%`;handle.style.top=`${points[index][1]*100}%`;
  }
}
function invalidate(which) {
  saved=false;$('success').hidden=true;
  if(which==='spine'){spineCrop=null;$('closed-spine-result').hidden=true;$('spine-status').textContent='Crop changed. Confirm the spine again.';if(openCrop)renderSplit();}
  else {openCrop=null;$('split-step').hidden=true;}
  saveState();
}
for(const which of ['open','spine'])for(const handle of document.querySelectorAll(which==='spine'?'[data-spine-corner]':'[data-corner]')) {
  let dragging=false;
  const points=()=>which==='spine'?spineCorners:corners;
  const index=()=>Number(which==='spine'?handle.dataset.spineCorner:handle.dataset.corner);
  handle.addEventListener('pointerdown',event=>{if(busy)return;dragging=true;handle.setPointerCapture(event.pointerId);event.preventDefault();});
  handle.addEventListener('pointermove',event=>{
    if(!dragging)return;
    const rect=$(which==='spine'?'spine-editor':'crop-editor').getBoundingClientRect();
    points()[index()]=[Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height))];
    drawCorners(which);invalidate(which);
  });
  for(const type of ['pointerup','pointercancel'])handle.addEventListener(type,()=>dragging=false);
  handle.addEventListener('keydown',event=>{
    const move={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if(!move||busy)return;
    event.preventDefault();const step=event.shiftKey?.01:.002;
    points()[index()]=points()[index()].map((value,i)=>Math.max(0,Math.min(1,value+move[i]*step)));
    drawCorners(which);invalidate(which);
  });
}
$('reset-corners').addEventListener('click',()=>{corners=structuredClone(detected);drawCorners('open');invalidate('open');});
$('reset-spine').addEventListener('click',()=>{spineCorners=structuredClone(spineDetected);drawCorners('spine');invalidate('spine');});
for(const [id,angle,which] of [['rotate-left',90,'open'],['rotate-half',180,'open'],['rotate-spine',90,'spine'],['flip-spine',180,'spine']])$(id).addEventListener('click',()=>action(async()=>{
  const result=await api(`/api/jobs/${which==='spine'?spineJob:job}/rotate`,{angle});
  if(which==='spine')setSpine(result);
  else {job=result.job;corners=structuredClone(result.corners);detected=structuredClone(result.corners);$('source').src=result.source;drawCorners('open');invalidate('open');}
}));
$('crop').addEventListener('click',()=>action(async()=>{
  message('Straightening the first scan…');
  openCrop=await api(`/api/jobs/${job}/crop`,{corners});
  $('cropped').src=openCrop.crop;await $('cropped').decode();
  $('split-step').hidden=false;$('success').hidden=true;saved=false;
  updateMode();renderSplit();message(cardboard()?'Front cover ready. Add and crop the separate box spine.':steelbook()?'First scan ready. Set the front/back guides, then add the spine scan.':'Crop ready. Check the front, spine and back.');
  $('split-step').scrollIntoView({behavior:'smooth',block:'start'});
}));
$('crop-spine').addEventListener('click',()=>action(async()=>{
  message('Cropping the spine…');
  const result=await api(`/api/jobs/${spineJob}/crop`,{corners:spineCorners});
  const ratio=result.size[0]/result.size[1];
  if(ratio<.015||ratio>(cardboard()?.8:.4))throw new Error('Crop the complete spine as a tall, narrow image. Check the four corners.');
  $('closed-spine-result').src=result.crop;await $('closed-spine-result').decode();
  spineCrop=result;$('closed-spine-result').hidden=false;
  $('spine-status').textContent='Closed-spine crop ready. Both original scans are kept.';
  renderSplit();message('Both scans ready. Check the artwork previews and choose the film.');
}));
$('await-spine').addEventListener('click',()=>{clearSpine();waitingForSpine=true;saved=false;if(openCrop)renderSplit();saveState();$('spine-status').textContent='Waiting for the next image from Image Capture. It will be attached as the spine.';message('The next new scan will be used as the spine.');});
$('import-spine').addEventListener('click',()=>action(async()=>{
  if(!$('spine-inbox-file').value)throw new Error('Choose the spine scan from the folder first.');
  setSpine(await api('/api/import',{name:$('spine-inbox-file').value,kind:'spine'}));
}));
function paint(canvas,img,start=0,end=1) {
  const w=(end-start)*img.naturalWidth,h=img.naturalHeight,scale=Math.min(1,500/h);
  canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.round(h*scale);
  canvas.getContext('2d').drawImage(img,start*img.naturalWidth,0,w,h,0,0,canvas.width,canvas.height);
}
function renderSplit() {
  if(!openCrop)return;
  const left=Number($('split-left').value),right=Number($('split-right').value);
  $('left-value').textContent=`${left.toFixed(2)}%`;$('right-value').textContent=`${right.toFixed(2)}%`;
  $('left-line').style.left=`${left}%`;$('right-line').style.left=`${right}%`;
  $('left-tint').style.width=`${left}%`;$('right-tint').style.left=`${right}%`;
  $('spine-tint').style.left=`${left}%`;$('spine-tint').style.width=`${Math.max(0,right-left)}%`;
  $('spine-tint').classList.toggle('discarded',steelbook());
  const front=$('front-side').value;
  $('left-label').textContent=front==='left'?'FRONT':'BACK';$('right-label').textContent=front==='right'?'FRONT':'BACK';
  const img=$('cropped');if(!img.naturalWidth||left>=right)return;
  if(cardboard())paint($('front-preview'),img);
  else paint($('front-preview'),img,...(front==='right'?[right/100,1]:[0,left/100]));
  paint($('back-preview'),img,...(front==='right'?[0,left/100]:[right/100,1]));
  if(twoScans()) {
    if(spineCrop)paint($('spine-preview'),$('closed-spine-result'));
    else {const canvas=$('spine-preview');canvas.width=24;canvas.height=300;canvas.getContext('2d').clearRect(0,0,24,300);}
  } else paint($('spine-preview'),img,left/100,right/100);
}
for(const id of ['split-left','split-right'])$(id).addEventListener('input',()=>{$('case-width').value='custom';saved=false;renderSplit();saveState();});
$('front-side').addEventListener('change',()=>{saved=false;renderSplit();saveState();});
$('case-width').addEventListener('change',()=>{
  if($('case-width').value==='custom')return;
  const mm=Number($('case-width').value),percent=mm/(259+mm)*100;
  $('split-left').value=50-percent/2;$('split-right').value=50+percent/2;saved=false;renderSplit();saveState();
});
function filmOptions() {
  const selected=$('film').value,query=$('film-search').value.toLocaleLowerCase().trim();
  const matches=films.filter(f=>`${f.title} ${f.year||''}`.toLocaleLowerCase().includes(query));
  $('film').replaceChildren(new Option(matches.length?'Choose a film…':'No matching titles',''),...matches.map(f=>new Option(`${f.title}${f.year?` (${f.year})`:''}${f.scanned?' · scan exists':''}`,f.id)));
  if(matches.some(f=>f.id===selected))$('film').value=selected;
  saveState();
}
$('film-search').addEventListener('input',filmOptions);
$('film').addEventListener('change',()=>{
  const film=films.find(f=>f.id===$('film').value);
  if(['steelbook','cardboard'].includes(film?.caseType)&&$('scan-mode').value!==film.caseType){$('scan-mode').value=film.caseType;$('scan-mode').dispatchEvent(new Event('change'));}
  saveState();
});
$('save').addEventListener('click',()=>action(async()=>{
  if(!$('film').value)throw new Error('Choose the film before saving.');
  if(saved)throw new Error('This artwork is already saved.');
  if(twoScans()&&!spineCrop)throw new Error('Add and crop the spine scan before saving.');
  message('Saving artwork and keeping both originals…');
  const result=await api(`/api/jobs/${job}/save`,{film:$('film').value,left:Number($('split-left').value)/100,right:Number($('split-right').value)/100,front:$('front-side').value,mode:$('scan-mode').value,spineJob:twoScans()?spineJob:null});
  saved=true;films.find(f=>f.id===$('film').value).scanned=true;
  $('success-title').textContent=`${result.title}, on the shelf.`;
  $('saved-files').textContent=cardboard()?'Saved the complete front cover and separate full-height box spine. Both originals are kept.':steelbook()?'Saved front and back from the open case, and the shelf spine from the separate closed-case scan.':'Front cover, spine, back cover and full insert saved.';
  $('backup-path').textContent=`Collection backup: ${result.backup}`;
  $('success').hidden=false;$('success').scrollIntoView({behavior:'smooth',block:'start'});message('Artwork saved to the collection.');
}));
$('next-scan').addEventListener('click',()=>{
  job=null;openCrop=null;saved=false;clearSpine();waitingForSpine=false;
  $('crop-step').hidden=true;$('split-step').hidden=true;$('success').hidden=true;
  $('film-search').value='';filmOptions();message('Ready for the next case.');$('import-step').scrollIntoView({behavior:'smooth',block:'start'});saveState();
});
async function pollInbox() {
  if(busy)return;
  try {
    const result=await api('/api/inbox');
    $('inbox-files').replaceChildren(...result.files.slice(0,15).map(file=>{
      const button=document.createElement('button');button.type='button';button.className='inbox-file';button.textContent=`↳ ${file.name}`;
      button.addEventListener('click',async()=>{
        if(job&&!saved&&!confirm('Replace the current open scan?'))return;
        await action(async()=>setJob(await api('/api/import',{name:file.name,kind:firstKind()})));
      });return button;
    }));
    const selected=$('spine-inbox-file').value;
    $('spine-inbox-file').replaceChildren(new Option('Choose an existing scan…',''),...result.files.map(file=>new Option(file.name,file.name)));
    if(result.files.some(file=>file.name===selected))$('spine-inbox-file').value=selected;
    const fresh=result.files.filter(file=>!seen.has(file.key));result.files.forEach(file=>seen.add(file.key));
    if(inboxReady&&$('watch').checked&&fresh.length) {
      if(twoScans()&&waitingForSpine)await action(async()=>setSpine(await api('/api/import',{name:fresh[0].name,kind:'spine'})));
      else if(!job)await action(async()=>setJob(await api('/api/import',{name:fresh[0].name,kind:firstKind()})));
    }
    inboxReady=true;
  } catch { /* Keep the current crops if the server is briefly unavailable. */ }
}
try {
  const config=await api('/api/config');token=config.token;films=config.films.sort((a,b)=>a.title.localeCompare(b.title)||a.year-b.year);
  if(config.apiVersion!==3)throw new Error('Restart Cover Studio to enable cardboard-box scanning. Existing scan files are kept.');
  const params=new URLSearchParams(location.search);
  if(['steelbook','cardboard'].includes(params.get('mode')))$('scan-mode').value=params.get('mode');
  $('inbox-path').textContent=config.inbox;filmOptions();
  if(films.some(f=>f.id===params.get('film')))$('film').value=params.get('film');
  updateMode();await pollInbox();setInterval(pollInbox,5000);
} catch(error){message(error.message,true);}
