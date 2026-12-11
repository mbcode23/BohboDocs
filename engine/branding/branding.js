/* Bohbo Docs: use the Bohbo icon in the browser tab. */
(function () {
  try {
    var href = new URL('bohbo/logo.png', document.baseURI || window.location.href).href;
    var links = document.querySelectorAll('link[rel~="icon"]');
    if (links.length === 0) {
      var link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
      links = [link];
    }
    for (var i = 0; i < links.length; i++) { links[i].href = href; links[i].type = 'image/png'; }
  } catch (e) { /* branding is cosmetic; never break the editor */ }
})();
