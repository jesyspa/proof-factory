// Opens a fresh job board for manual visual checks.
export async function openJob(page, id) {
  const found = await page.evaluate(async (id) => {
    const { files, game } = window.__next;
    await files.open();
    for (const [c, shift] of game.outline.entries()) {
      const i = shift.levels.findIndex((l) => l.id === id);
      if (i < 0) continue;
      // A scene the player hasn't seen plays first and holds open() until it ends.
      let opened = false;
      const opening = window.__next.open(c, i).finally(() => { opened = true; });
      while (!opened) {
        document.querySelector('#scene[open] [data-step="skip"]')?.click();
        await new Promise((done) => setTimeout(done, 20));
      }
      await opening;
      return true;
    }
    return false;
  }, id);
  if (!found) throw new Error(`no job ${id}`);
}
