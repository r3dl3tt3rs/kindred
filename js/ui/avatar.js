/* Profile photos: the round avatar (initial first, photo when it loads) and
 * shrinking a picked photo to a small square JPEG before upload. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  /* An avatar element for a profile. cls: extra class, e.g. 'big'. */
  KD.avatar = function (profile, cls) {
    var name = (profile && profile.display_name) || '?';
    var el = h('div.avatar' + (cls && cls !== 'avatar' ? '.' + cls : ''), { 'aria-hidden': 'true' }, name.charAt(0).toUpperCase());
    if (profile && profile.avatar_path) {
      KD.cloud.avatarUrl(profile).then(function (url) {
        if (!url) return;
        var img = h('img', { src: url, alt: '' });
        img.onload = function () { el.textContent = ''; el.appendChild(img); };
      });
    }
    return el;
  };

  /* File -> Blob: centre-cropped square, at most size px, JPEG. */
  KD.shrinkPhoto = function (file, size) {
    size = size || 320;
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var s = Math.min(img.naturalWidth, img.naturalHeight);
        var out = Math.min(size, s);
        var c = document.createElement('canvas');
        c.width = c.height = out;
        c.getContext('2d').drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, out, out);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? res(b) : rej(new Error('That photo could not be read.')); }, 'image/jpeg', 0.85);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('That photo could not be read.')); };
      img.src = url;
    });
  };
})();
