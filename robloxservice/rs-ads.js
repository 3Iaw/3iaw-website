// robloxservice.com ads, from Adsterra (the owner's publisher account). Loaded at the end of <head> on every public page
// (not /plans/ or /admin/), before the ad slots that call rsAd():
//   <div class="rs-ad rs-ad-banner"><script>...rsAd('banner')</script></div>  above the FAQ, or at the end of <main>
//   <div class="rs-ad rs-ad-native"><script>...rsAd('native')</script></div>  at the end of <main>
//   <script>...rsAd('end')</script>                                          just before </body>: Social Bar and Popunder
// rsAd() writes the Adsterra code into the page where it's called, while the page is being read (document.write),
// which is the same as pasting the code there. A slot with no code below stays hidden (.rs-ad.on in rs.css).
// Each code comes from the Adsterra dashboard (the website robloxservice.com -> the ad unit -> Get code); paste it
// between the backticks exactly as Adsterra gives it.
(function () {
  var CODES = {
    // Display Banner 728 x 90, for screens 760 px and wider
    bannerWide: `<script>
  atOptions = {
    'key' : 'afd2760f641c123584fa017bb500ab69',
    'format' : 'iframe',
    'height' : 90,
    'width' : 728,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/afd2760f641c123584fa017bb500ab69"></script>`,
    // Display Banner 320 x 50, for phones (also used on wide screens if there is no 728 x 90 code)
    bannerSmall: `<script>
  atOptions = {
    'key' : 'bf177f03bad2d6d3e6c8845465aebc01',
    'format' : 'iframe',
    'height' : 50,
    'width' : 320,
    'params' : {}
  };
</script>
<script data-cfasync="false" src="https://bauval.org/22/bf177f03bad2d6d3e6c8845465aebc01"></script>`,
    // Native Banner
    native: `<script async fetchpriority="high" data-cfasync="false" src="https://bauval.org/21/bf278bc7f110902e2170863b242e88c4"></script>
<div id="container-bf278bc7f110902e2170863b242e88c4"></div>`,
    // Social Bar
    socialBar: `<script data-cfasync="false" src="https://bauval.org/14/c5d421bc1882cc2eec1d1be0b6b869ec"></script>`,
    // Popunder
    popunder: `<script data-cfasync="false" src="https://abscloud.org/1/8d6bde7c448e6048867bb72c84db11c3"></script>`,
  };

  window.rsAd = function (slot) {
    var code = '';
    if (slot === 'banner') code = window.innerWidth >= 760 ? (CODES.bannerWide || CODES.bannerSmall) : CODES.bannerSmall;
    else if (slot === 'native') code = CODES.native;
    else if (slot === 'end') code = CODES.socialBar + CODES.popunder;
    code = code.trim();
    if (!code) return;
    var box = document.currentScript && document.currentScript.parentElement;
    if (box && box.classList.contains('rs-ad')) box.classList.add('on');
    document.write(code);
  };
})();
