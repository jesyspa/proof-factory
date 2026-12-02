import type { Ctx } from '../view.ts';

export function setupFirstUse(_ctx: Ctx, _toolbar: HTMLElement) {
  return { refresh() {}, draw() {} };
}
