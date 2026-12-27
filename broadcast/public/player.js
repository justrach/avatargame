const film = document.querySelector('#film');
const cover = document.querySelector('#cover');
const quality = document.querySelector('#quality');
const now = document.querySelector('#now');
const failure = document.querySelector('#failure');
const trailer = document.querySelector('.trailer');
const chapters = [...document.querySelectorAll('ol a')].map(link => ({
  link, second: Number(new URL(link.href).searchParams.get('t')),
  name: link.querySelector('span').textContent,
}));
const params = new URL(location.href).searchParams;
const initial = Number(params.get('t'));
const start = initial > 0 && initial < 120 ? initial : 0;
const small = navigator.connection?.saveData || matchMedia('(max-width: 720px)').matches;
let short = params.get('film') === 'first-light';
let resolution = small ? '720' : '1080';
let active;
let firstSeek = start;

function mark(second) {
  const chapter = chapters.findLast(item => item.second <= second);
  const link = short ? trailer : chapter.link;
  if (link !== active) {
    active?.removeAttribute('aria-current');
    link.setAttribute('aria-current', 'true');
    active = link;
  }
  now.textContent = short ? 'First Light' : !cover.hidden && !second ? 'Full walkthrough' : chapter.name;
}

function source(second) {
  const file = short
    ? quality.value === '4k' ? 'first-light-4k' : 'first-light'
    : quality.value === '720' ? 'wickwild-720' : 'wickwild';
  const url = '/' + file + '.mp4';
  failure.hidden = true;
  firstSeek = second;
  film.poster = short ? '/short.jpg' : '/poster.jpg';
  film.setAttribute('aria-label', short ? 'First Light trailer' : 'Wickwild and The Kindling walkthrough');
  const caption = film.querySelector('track');
  if (short) caption.removeAttribute('src');
  else if (!caption.hasAttribute('src')) caption.src = '/guide.vtt';
  if (film.getAttribute('src') !== url) film.src = url;
  document.querySelector('#download').href = url + '?download';
  mark(second);
}

function mode(isShort, second) {
  short = isShort;
  const choices = short ? [['1080p', '1080'], ['4K', '4k']] : [['1080p', '1080'], ['720p', '720']];
  quality.replaceChildren(...choices.map(([label, value]) => new Option(label, value)));
  quality.value = short ? '1080' : resolution;
  source(second);
}

function reveal() {
  cover.hidden = true;
  film.controls = true;
}
async function watch(second) {
  reveal();
  failure.hidden = true;
  firstSeek = second;
  if (film.readyState >= 1) film.currentTime = second;
  try {
    await film.play();
  } catch (error) {
    if (error.name !== 'AbortError' && error.name !== 'NotAllowedError') failure.hidden = false;
  }
}

function jump(event, isShort, second) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (short !== isShort) mode(isShort, second);
  history.replaceState(null, '', event.currentTarget.href);
  watch(second);
  if (film.getBoundingClientRect().top < 0) film.scrollIntoView({block:'center'});
}

film.addEventListener('loadedmetadata', () => {
  if (firstSeek) film.currentTime = firstSeek;
  firstSeek = 0;
});
film.addEventListener('timeupdate', () => mark(film.currentTime));
film.addEventListener('error', () => { failure.hidden = false; });
film.addEventListener('play', reveal);
cover.addEventListener('click', () => watch(start));
for (const {link, second} of chapters) {
  link.addEventListener('click', event => jump(event, false, second));
}
trailer.addEventListener('click', event => jump(event, true, 0));
quality.addEventListener('change', () => {
  if (!short) resolution = quality.value;
  const resume = !film.paused;
  const second = cover.hidden ? film.currentTime : start;
  source(second);
  if (resume) watch(second);
  else if (cover.hidden) film.preload = 'metadata';
});

mode(short, short ? 0 : start);
if (short || start) {
  film.preload = 'metadata';
  film.load();
} else {
  film.controls = false;
  cover.hidden = false;
  mark(0);
}
