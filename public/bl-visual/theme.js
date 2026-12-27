/* Standalone Studio documents share the existing appearance preference.
   Read only: no room, camera, session, or other application data is touched. */
(() => {
  const root = document.documentElement;
  if (!root.hasAttribute("data-bl-visual") || root.classList.contains("output-mode")) return;
  let theme = "dark";
  try { if (localStorage.getItem("bobLostStudioTheme") === "light") theme = "light"; } catch {}
  root.dataset.studioTheme = theme;
})();
