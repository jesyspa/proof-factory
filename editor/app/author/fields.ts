// The form controls shared by the campaign editor's screens.
import { setCommentField } from './comments.ts';
import { el } from './dom.ts';

// What follows an edit made in any control.
let edited = () => {};
export const onEdit = (then: () => void) => { edited = then; };
export const edit = () => edited();

// A field with a key can be commented on: select its label or focus it.
export function field(name: string, control: Node, key?: string) {
  const label = key ? el('button', { type: 'button', className: 'label' }, name) : el('span', {}, name);
  const row = el('div', { className: 'field' }, label, control);
  const pick = () => {
    if (row.classList.contains('selected')) return;
    document.querySelector('.field.selected')?.classList.remove('selected');
    row.classList.add('selected');
    setCommentField(key);
  };
  if (key) {
    row.addEventListener('focusin', pick);
    row.addEventListener('click', pick);
  }
  return row;
}

export function input(name: string, value: string, set: (value: string) => void, { long = false, mono = false, key = name } = {}) {
  const control = document.createElement(long ? 'textarea' : 'input') as HTMLInputElement;
  if (!long) control.type = 'text';
  control.value = value;
  control.name = name;
  control.className = mono ? 'mono' : '';
  control.setAttribute('aria-label', name);
  control.oninput = () => { set(control.value); edit(); };
  return field(name, control, key);
}

export function toggle(text: string, type: 'checkbox' | 'radio', checked: boolean, set: (checked: boolean) => void, group = 'kind') {
  const box = Object.assign(document.createElement('input'), { type, name: type === 'radio' ? group : text, checked });
  box.onchange = () => { set(box.checked); edit(); };
  return el('label', {}, box, ` ${text}`);
}

export const words = (text: string) => text.split(/[\s,]+/).filter(Boolean);
