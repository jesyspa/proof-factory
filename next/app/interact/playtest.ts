import type { Ctx } from '../view.ts';
import type { setupDialog } from './dialog.ts';

export function setupPlaytest(_ctx: Ctx, _host: HTMLElement, _campaignId: string, _dialog: ReturnType<typeof setupDialog>) {
  return {
    visit() {},
    refresh() {},
    afterOutro(_completedShift: string | null, action: () => void) { action(); },
  };
}
