// Opens a fresh job board for manual visual checks.
export async function openJob(page, id) {
  const found = await page.evaluate(async (id) => {
    const { files, game } = window.__next;
    await files.open();
    for (const [c, shift] of game.outline.entries()) {
      const i = shift.levels.findIndex((l) => l.id === id);
      if (i < 0) continue;
      await window.__next.open(c, i);
      return true;
    }
    return false;
  }, id);
  if (!found) throw new Error(`no job ${id}`);
}
