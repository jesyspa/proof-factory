// Classic script loaded synchronously from <head> so the saved or preferred
// colour scheme applies before first paint. main.ts reads it back from
// data-theme and saves changes under the same key.
{
  const saved = localStorage.getItem('proving-with-pipes-next:scheme');
  document.documentElement.dataset.theme = saved === 'dark' || saved === 'light' ? saved
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
