import '@fontsource/londrina-solid/latin-400.css';
import '@fontsource/londrina-solid/latin-900.css';
import '@fontsource/alegreya-sans/latin-500.css';
import '@fontsource/alegreya-sans/latin-700.css';
import './style.css';
import './welcome.css';
import { realmName } from './net.ts';
import { captureError, initSentry } from './sentry.ts';
import { requestWebGL2 } from './webgl.ts';

initSentry('wickwild', realmName());

const canvas = document.getElementById('view') as HTMLCanvasElement;
function offerAlternatives(message: string) {
  const status = document.getElementById('boot-status');
  // A late failure may occur after the title menu has replaced the loading card.
  if (!status) return;
  canvas.hidden = true;
  status.textContent = message;
  document.getElementById('boot-play')!.hidden = false;
}

// Keep the world, controls and render loop out of unsupported browsers. Three
// throws on a failed first request even when its diagnostic retry succeeds.
if (!requestWebGL2(canvas)) {
  offerAlternatives('This browser couldn’t start WebGL 2. Try opening the 3D world in your main browser with graphics acceleration on, or play the map game in 2D.');
} else {
  void import('./main.ts').catch(error => {
    // Unexpected startup failures still belong in Sentry.
    console.error('Could not start Wickwild', error);
    captureError(error, { area: 'world-startup' });
    offerAlternatives('The 3D world couldn’t finish loading. Try again, or play The Kindling on the map.');
  });
}
