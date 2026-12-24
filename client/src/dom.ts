// Small helpers for building the page, shared by the 3D world and the map.

export type Child = Node | string | null | false | undefined;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'c') e.style.setProperty('--c', v as string);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) e.append(c);
  return e;
}

/** 0xff8800 as '#ff8800'. */
export const css = (c: number) => '#' + c.toString(16).padStart(6, '0');

export function icon(path: string): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'ic');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  p.setAttribute('fill-rule', 'evenodd');
  s.append(p);
  return s;
}

/** One for each element, in the order of ELEMENTS. */
export const EL_ICON = [
  'M13 1c1 5 6 7 6 13a7 7 0 0 1-14 0c0-3 2-5 3-7 1 2 2 3 3 3 1-3 0-6 2-9zm-1 13c-2 2-2.500 3-2.500 4.500a2.500 2.500 0 0 0 5 0C14.500 17 14 16 12 14z',
  'M1 9c3-5 8-6 12-3 2 2 5 2 6 0 3 5 0 9-4 8-3-1-4-4-7-4-3 0-5 1-7 4zm0 9c3-4 6-4 9-2s7 2 13-1c-2 6-8 8-13 5-3-2-6-2-9 1z',
  'M8 2h8l2 6H6zM3 10h9v6H1zm11 0h7l2 6h-9zM5 18h15v4H4z',
  'M2 7h12a2.500 2.500 0 1 0-2.500-2.500h-2.500A5 5 0 1 1 14 9.500H2zm0 5h16a4.500 4.500 0 1 1-4.500 4.500H16a2 2 0 1 0 2-2H2zm0 5h8v2.500H2z',
  'M14 1 4 13h6l-3 10 13-14h-7z',
];
