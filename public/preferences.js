// Run before the app stylesheet so the first paint uses the selected theme.
(() => {
  const root = document.documentElement;
  const colorScheme = matchMedia('(prefers-color-scheme: dark)');
  const themes = ['light', 'dark', 'system'];
  const sharedDomain = /^(?:(?:www|general|study|careers|abroad|culture)\.)?interoom\.org$/.test(location.hostname);

  function read(name) {
    try {
      const prefix = `${name}=`;
      return document.cookie.split('; ').find(value => value.startsWith(prefix))?.slice(prefix.length);
    } catch { return undefined; }
  }

  function save(name, value) {
    try {
      document.cookie = `${name}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}${sharedDomain ? '; Domain=interoom.org' : ''}`;
    } catch { /* Apply the preference for this page if storage is unavailable. */ }
  }

  const savedTheme = read('interoom_theme');
  let theme = themes.includes(savedTheme) ? savedTheme : 'system';
  let reducedMotion = read('interoom_motion') === 'reduce';

  function applyTheme() {
    const dark = theme === 'dark' || (theme === 'system' && colorScheme.matches);
    const next = dark ? 'dark' : 'light';
    if (root.dataset.theme === next) return;
    root.dataset.theme = next;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#1b2d25' : '#203a30');
    window.dispatchEvent(new Event('interoom-theme-change'));
  }

  root.dataset.motion = reducedMotion ? 'reduce' : 'system';
  function syncVisibility() {
    root.toggleAttribute('data-page-hidden', document.hidden);
  }
  syncVisibility();
  document.addEventListener('visibilitychange', syncVisibility);
  applyTheme();
  if (colorScheme.addEventListener) colorScheme.addEventListener('change', applyTheme);
  else colorScheme.addListener(applyTheme);

  window.interoomPreferences = {
    get theme() { return theme; },
    get reducedMotion() { return reducedMotion; },
    setTheme(value) {
      if (!themes.includes(value)) return;
      theme = value;
      save('interoom_theme', theme);
      applyTheme();
    },
    setReducedMotion(value) {
      reducedMotion = Boolean(value);
      root.dataset.motion = reducedMotion ? 'reduce' : 'system';
      save('interoom_motion', root.dataset.motion);
      window.dispatchEvent(new Event('interoom-motion-change'));
    },
  };
})();
