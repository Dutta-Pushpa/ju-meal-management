// Runs before the first paint, so a dark page never flashes white while loading.
// The same rule as in src/theme.ts, which takes over once the app has started.
(function () {
  var choice = null;
  try {
    choice = localStorage.getItem('ju_meal_theme');
  } catch {
    // Storage is blocked: follow the device.
  }
  var dark =
    choice === 'dark' || (choice !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
