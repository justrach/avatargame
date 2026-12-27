import { rallyDraft, type Rally } from '../../shared/rally.ts';
import { h } from './dom.ts';
import './share.css';

/** Preview the exact public text and URL before the player chooses where it goes. */
export function reviewRally(rally: Rally) {
  const draft = rallyDraft(rally);
  const status = h('p', { role: 'status' });
  const input = h('input', { value: draft.url, readonly: true, 'aria-label': 'Challenge link' });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.url);
      status.textContent = 'Link copied.';
    } catch {
      input.focus();
      input.select();
      status.textContent = 'Copy the selected link.';
    }
  };
  const share = async () => {
    try {
      await navigator.share(draft);
      dialog.close();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) status.textContent = 'Try copying the link instead.';
    }
  };
  const dialog = h('dialog', { class: 'rally-dialog', 'aria-label': 'Review invitation' },
    h('h2', {}, draft.title), h('p', {}, draft.text), input,
    h('p', {}, 'Opens a separate solo game. No names, saves or private room codes are included.'),
    h('div', {},
      h('button', { class: 'btn small', onclick: () => dialog.close() }, 'Close'),
      h('button', { class: 'btn small', onclick: copy }, 'Copy link'),
      typeof navigator.share === 'function' && h('button', { class: 'btn small hot', onclick: share }, 'Share…')),
    status);
  dialog.addEventListener('keydown', e => e.stopPropagation());
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}
