import type { Ctx } from '../view.ts';
import type { setupDialog } from './dialog.ts';
import type { HintAction } from './hint.ts';

export function setupPlaytest(_ctx: Ctx, _host: HTMLElement, _campaignId: string, _dialog: ReturnType<typeof setupDialog>) {
  return {
    visit() {},
    refresh() {},
    hintPressed(_action: HintAction) {},
    afterOutro(_completedShift: string | null, action: () => void) { action(); },
  };
}
