import { createViewer } from '../src/index';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $('status');
const say = (text: string, err = false) => {
  status.textContent = text;
  status.className = err ? 'err' : '';
};

const viewer = createViewer($('viewer'), {
  onError: (e) => say(`${e.name}: ${e.message}`, true),
  onLoad: (i) =>
    say(`Loaded ${i.type}, ${i.size} bytes` + (i.pages ? `, ${i.pages} pages` : '') + (i.sheets ? `, sheets: ${i.sheets.join(', ')}` : '')),
});
const open = (src: File | string) => {
  say('Opening…');
  viewer.open(src).catch(() => {}); // already reported through onError
};

$<HTMLInputElement>('file').onchange = (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) open(f);
};
$('go').onclick = () => {
  const u = $<HTMLInputElement>('url').value.trim();
  if (u) open(u);
};
const drop = $('drop');
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const f = e.dataTransfer?.files[0];
  if (f) open(f);
};
