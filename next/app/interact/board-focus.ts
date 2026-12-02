import { pan } from '../camera.ts';
import type { Ctx } from '../view.ts';
import { plugAt, plugBounds, plugKey, plugSelector } from './wire.ts';

const targets = `[data-node], ${plugSelector}`;
const labelOf = (title: string, label: string) => `${label}, ${title}`;

export function setupBoardFocus({ game, view, svg, draw }: Ctx, tooltip: HTMLElement) {
  let restoring = false;
  let job = game.jobKey();
  const bounds = (el: Element) => el.matches(plugSelector) ? plugBounds(el) : el.getBoundingClientRect();
  const outside = (r: DOMRect, b: DOMRect) => r.bottom <= b.top || r.top >= b.bottom || r.right <= b.left || r.left >= b.right;

  function showFormula() {
    tooltip.hidden = true;
    const el = document.activeElement;
    if (!el || !svg.contains(el)) return;
    const formula = el.getAttribute('aria-description');
    if (!formula) return;
    const r = bounds(el);
    if (outside(r, svg.getBoundingClientRect())) return;
    tooltip.textContent = formula;
    tooltip.hidden = false;
    tooltip.style.left = `${Math.max(8, Math.min(r.left, innerWidth - tooltip.offsetWidth - 8))}px`;
    tooltip.style.top = `${r.bottom + 6 + tooltip.offsetHeight < innerHeight ? r.bottom + 6 : Math.max(8, r.top - 6 - tooltip.offsetHeight)}px`;
  }

  svg.addEventListener('focusin', (event) => {
    if (restoring) return;
    const el = event.target as Element;
    if (el.hasAttribute('data-board-focus')) {
      const r = bounds(el), b = svg.getBoundingClientRect();
      if (outside(r, b)) {
        view.camera = pan(view.camera, b.left + b.width / 2 - r.left - r.width / 2, b.top + b.height / 2 - r.top - r.height / 2);
        draw();
        return;
      }
    }
    showFormula();
  });
  svg.addEventListener('focusout', () => { tooltip.hidden = true; });

  return (markup: string) => {
    const key = job === game.jobKey() ? document.activeElement?.getAttribute('data-board-focus') : null;
    job = game.jobKey();
    svg.innerHTML = markup;
    for (const el of svg.querySelectorAll<SVGElement>(targets)) {
      const plug = plugAt(el);
      const node = game.scene.byId.get(plug?.node ?? el.getAttribute('data-node')!);
      if (!node) continue;
      const { title } = node;
      let label = title, formula = node.out?.type;
      if (plug) {
        const row = (plug.kind === 'outlet' ? node.rows : [...node.rows, ...node.right]).find(r => r.key === plug.key);
        if (plug.kind === 'outlet') {
          label = row ? labelOf(`input ${row.label}`, 'Outlet') : labelOf(title, 'Outlet');
          formula = row ? row.type : node.out?.type;
        } else {
          label = labelOf(title, `${row?.label ?? plug.key} socket`);
          formula = row?.type;
        }
      }
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', label);
      if (formula) el.setAttribute('aria-description', formula);
      el.dataset.boardFocus = plug ? plugKey(plug) : `node:${node.id}`;
    }
    if (key) {
      restoring = true;
      (svg.querySelector<SVGElement>(`[data-board-focus="${CSS.escape(key)}"]`) ?? svg).focus({ preventScroll: true });
      restoring = false;
    }
    showFormula();
  };
}
