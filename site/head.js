// Loaded in <head> before the page draws. Kept in a file (not inline) so the page's
// Content-Security-Policy can block all inline scripts.

// Apply a saved light/dark choice first, so the page never flashes the wrong theme.
try {
  const t = localStorage.getItem("explore916:theme");
  if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
} catch (e) { /* private mode */ }

// Google Analytics (GA4). The tag only loads on the live domain, so local previews aren't counted.
window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
if (location.hostname === "explore916.com") {
  const ga = document.createElement("script");
  ga.async = true;
  ga.src = "https://www.googletagmanager.com/gtag/js?id=G-SXTX2GCQ88";
  document.head.appendChild(ga);
}
gtag("js", new Date());
gtag("config", "G-SXTX2GCQ88");
