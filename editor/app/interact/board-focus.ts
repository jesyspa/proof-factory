import { CLOSED_START, pan } from '../camera.ts';
import type { Ctx } from '../view.ts';
import { REST_MS } from './hover-actions.ts';
import { plugAt, plugBounds, plugKey, plugSelector } from './wire.ts';

const targets = `[data-node], [data-cap], ${plugSelector}`;
const labelOf = (title: string, label: string) => `${label}, ${title}`;

// Returns the scene's redraw, which labels its targets and keeps focus on the
// same target, and the tooltip's update for when only the camera moved.
export function setupBoardFocus({ game, view, svg, draw }: Ctx, layer: SVGGElement, tooltip: HTMLElement) {
  let restoring = false, resting = 0;
  let job = game.jobKey();
  const bounds = (el: Element) => el.matches(plugSelector) ? plugBounds(el) : el.getBoundingClientRect();
  const outside = (r: DOMRect, b: DOMRect) => r.bottom <= b.top || r.top >= b.bottom || r.right <= b.left || r.left >= b.right;

  function showFormula(el: Element | null = document.activeElement) {
    clearTimeout(resting);
    tooltip.hidden = true;
    if (!el || !svg.contains(el)) return;
    const formula = el.getAttribute('aria-description');
    const label = view.camera.scale < CLOSED_START && el.matches(plugSelector) ? el.getAttribute('aria-label') : null;
    const text = [label, formula].filter(Boolean).join(' · ');
    if (!text) return;
    const r = bounds(el);
    if (outside(r, svg.getBoundingClientRect())) return;
    tooltip.textContent = text;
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
  svg.addEventListener('focusout', () => { clearTimeout(resting); tooltip.hidden = true; });
  svg.addEventListener('pointermove', (event) => {
    if (view.camera.scale >= CLOSED_START || event.pointerType !== 'mouse') return;
    // A wire preview can redraw the board before this event reaches us.
    const port = !event.buttons && !view.placing ? document.elementFromPoint(event.clientX, event.clientY)?.closest(plugSelector) : null;
    showFormula();
    // A hovered port waits for the pointer to rest on it.
    if (port) resting = window.setTimeout(() => { if (port.isConnected) showFormula(port); }, REST_MS);
  });
  svg.addEventListener('pointerleave', () => showFormula());

  function scene(markup: string) {
    const key = job === game.jobKey() ? document.activeElement?.getAttribute('data-board-focus') : null;
    job = game.jobKey();
    layer.innerHTML = markup;
    for (const el of layer.querySelectorAll<SVGElement>(targets)) {
      if (el.closest('.layer-obscured') || el.hasAttribute('data-body-layer')) continue;
      const cap = el.getAttribute('data-cap');
      const plug = plugAt(el);
      const node = game.scene.byId.get(plug?.node ?? cap?.split('|')[0] ?? el.getAttribute('data-node')!);
      if (!node) continue;
      // The whole build is titled by the job's id, which a player never sees.
      const title = node.kind === 'machine' ? 'your machine' : node.title;
      const out = node.plugs.find(q => q.outlet?.kind === 'out');
      let label = title, formula = out?.type;
      if (cap) {
        const row = node.plugs.find(r => r.socket && r.key === cap.split('|')[1]);
        label = `Uncap ${row?.label || title}`;
        formula = row?.type;
      } else if (plug) {
        const row = plug.kind === 'outlet' ? node.plugs.find(r => r.outlet?.kind === 'port' && r.key === plug.key)
          : node.plugs.find(r => r.socket && r.key === plug.key);
        if (plug.kind === 'outlet') {
          label = row ? labelOf(`parameter ${row.label}`, 'Output') : labelOf(title, 'Output');
          formula = row ? row.type : out?.type;
        } else {
          // An unnamed argument counts among its own kind: type arguments apart.
          const kin = node.plugs.filter((r) => r.socket?.kind === 'arg' && (r.sort === undefined) === (row?.sort === undefined));
          const nth = kin.length > 1 ? ` ${kin.indexOf(row!) + 1}` : '';
          const name = row?.label || (plug.key.startsWith('arg:') ? `${row?.sort === undefined ? '' : 'type '}argument${nth}` : plug.key);
          label = title ? labelOf(title, `${name} input`) : `${name} input`;
          formula = row?.type;
        }
      }
      if (plug && view.camera.scale < CLOSED_START) el.querySelector(':scope > title')?.remove();
      el.setAttribute('tabindex', '0');
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', label);
      // A type not known yet tells nothing, so it gets no tooltip.
      if (formula && formula !== '?') el.setAttribute('aria-description', formula);
      el.dataset.boardFocus = cap ? `cap:${cap}` : plug ? plugKey(plug) : `node:${node.id}`;
    }
    if (key) {
      restoring = true;
      (svg.querySelector<SVGElement>(`[data-board-focus="${CSS.escape(key)}"]`) ?? svg).focus({ preventScroll: true });
      restoring = false;
    }
  }
  return { scene, moved: () => showFormula() };
}
