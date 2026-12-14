// Audio Converter on robloxservice.com: takes in what the converter saved on 3iaw.com, its old address.
// 3iaw.com/roblox-audio-converter (roblox-audio-converter.html in the repo root) sends it here after #import=.
// Loaded in <head> before the converter's own scripts, so they read the merged values.
// History is merged by job ID (newest first, at most 100); the Roblox account, language and speed are only
// filled in when this site has none yet. The #import= part is removed from the address right away.
(function () {
  var h = location.hash;
  if (h.indexOf('#import=') !== 0) return;
  history.replaceState(null, '', location.pathname + location.search);
  var parse = function (v, d) { try { var x = JSON.parse(v); return x == null ? d : x; } catch (e) { return d; } };
  try {
    var s = h.slice(8).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var data = JSON.parse(decodeURIComponent(escape(atob(s))));
    var ls = localStorage;

    if (data['ac.jobs']) {
      var mine = parse(ls.getItem('ac.jobs'), []), seen = {};
      mine.forEach(function (j) { if (j && j.id) seen[j.id] = 1; });
      var all = mine.concat(parse(data['ac.jobs'], []).filter(function (j) { return j && j.id && !seen[j.id]; }));
      all.sort(function (a, b) { return (b.createdAt || 0) - (a.createdAt || 0); });
      ls.setItem('ac.jobs', JSON.stringify(all.slice(0, 100)));
    }
    if (data['ac.cfg'] && !parse(ls.getItem('ac.cfg'), {}).creatorId) ls.setItem('ac.cfg', data['ac.cfg']);
    if (data['ac.profiles']) {
      var p = parse(ls.getItem('ac.profiles'), {}), q = parse(data['ac.profiles'], {});
      for (var k in q) if (!p[k]) p[k] = q[k];
      ls.setItem('ac.profiles', JSON.stringify(p));
    }
    ['ac.key', 'ac.lang', 'ac-last-speed'].forEach(function (k) {
      if (data[k] != null && ls.getItem(k) === null) ls.setItem(k, data[k]);
    });
  } catch (e) { /* bad data or no storage: start fresh */ }
})();
