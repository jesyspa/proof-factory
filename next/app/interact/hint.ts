import type { Ctx } from '../view.ts';

export function setupHint(_ctx: Ctx, _button: HTMLButtonElement, _enabled: boolean) {
  return { refresh() {}, draw() {} };
}
