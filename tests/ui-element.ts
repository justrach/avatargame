// Use the real HUD listeners and an in-memory element tree. No WebGL or sound device needed.
export class Element extends EventTarget {
  children: (Element | string)[] = [];
  className = '';
  classList = { toggle() {}, add() {}, remove() {} };
  style = { setProperty() {} };
  hidden = false;
  value = '';
  setAttribute(k: string, value: string) { if (k === 'hidden') this.hidden = true; else Object.assign(this, { [k]: value }); }
  append(...kids: Element[]) { this.children.push(...kids); }
  replaceChildren(...kids: Element[]) { this.children = kids; }
  get firstElementChild() { return this.children[0]; }
  contains() { return false; }
  focus() {}
  blur() {}
  remove() {}
  click() { this.dispatchEvent(new Event('click')); }
  findClass(name: string): Element | undefined {
    if (this.className.split(' ').includes(name)) return this;
    for (const item of this.children) {
      if (typeof item === 'string') continue;
      const found = item.findClass(name);
      if (found) return found;
    }
  }
  find(text: string): Element | undefined {
    if (this.children.includes(text)) return this;
    for (const c of this.children) {
      if (typeof c === 'string') continue;
      const child = c.find(text);
      if (child) return child;
    }
  }
}
