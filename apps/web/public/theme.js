// Apply saved appearance before the first paint, including offline launches.
try {
  const theme = localStorage.getItem("theme");
  if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
} catch {
  // The system appearance still works when storage is unavailable.
}
