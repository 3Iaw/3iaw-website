# Builds the extra pages of 3iaw.com from index.html, so the homepage stays the one place to edit:
#   systems/<name>.html  one page per system (served as /systems/<name>)
#   systems.html         all systems (/systems)
#   ugc.html             custom UGC (/ugc)
#   games.html           the Roblox games (/games)
#   robloxservice/roblox-audio-converter/index.html
#                        the Audio Converter, served at robloxservice.com/roblox-audio-converter/ (from scripts/audio-page.html);
#                        on 3iaw.com only the homepage button links to it
#   sitemap.xml          every page above plus the homepage
# Run it after changing systems, UGC or games on the homepage, then commit the results:
#   powershell -ExecutionPolicy Bypass -File scripts\build-pages.ps1
# This file is plain ASCII on purpose (Windows PowerShell reads scripts as ANSI); special characters are HTML entities.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$utf8 = New-Object Text.UTF8Encoding $false
$index = [IO.File]::ReadAllText((Join-Path $root 'index.html'), $utf8)
$today = (Get-Date).ToString('yyyy-MM-dd')
$site = 'https://3iaw.com'

function Slug([string]$name) { ($name.ToLower() -replace '[^a-z0-9]+', '-').Trim('-') }
function Html([string]$s) { $s.Replace('&', '&amp;').Replace('"', '&quot;').Replace('<', '&lt;').Replace('>', '&gt;') }
function PlainText([string]$html) {
  $t = [regex]::Replace($html, '<[^>]+>', ' ')
  $t = [Net.WebUtility]::HtmlDecode($t)
  ([regex]::Replace($t, '\s+', ' ')).Trim()
}
function Short([string]$text, [int]$max) {
  if ($text.Length -le $max) { return $text }
  $cut = $text.Substring(0, $max)
  $cut.Substring(0, $cut.LastIndexOf(' ')).TrimEnd(',', '.', ':', ';') + '...'
}
function Save([string]$rel, [string]$content) {
  $path = Join-Path $root $rel
  New-Item -ItemType Directory -Force (Split-Path -Parent $path) | Out-Null
  [IO.File]::WriteAllText($path, $content, $utf8)
  "  wrote $rel"
}

# ---------- pieces taken from the homepage ----------
$shopJson = [regex]::Match($index, '(?s)<script id="shopData" type="application/json">(.*?)</script>').Groups[1].Value
if (-not $shopJson) { throw 'shopData not found in index.html' }
$shopScript = '<script id="shopData" type="application/json">' + $shopJson + '</script>'

$articles = @()
foreach ($m in [regex]::Matches($index, '(?s)<article class="sys [^"]*">.*?</article>')) {
  $name = [regex]::Match($m.Value, 'data-order="([^"]+)"').Groups[1].Value
  if ($name) { $articles += [pscustomobject]@{ Name = $name; Slug = (Slug $name); Html = $m.Value } }
}
if ($articles.Count -eq 0) { throw 'no system cards found in index.html' }

$ugcGrid = [regex]::Match($index, '(?s)<div class="ugc-grid">.*?\n  </div>').Value
$gameGrids = @([regex]::Matches($index, '(?s)<div class="game-grid">\r?\n.*?\r?\n  </div>') | ForEach-Object { $_.Value })
$ownCount = [regex]::Match($index, 'My own games <span class="group-count">(\d+)').Groups[1].Value
$devCount = [regex]::Match($index, 'Worked on as a developer <span class="group-count">(\d+)').Groups[1].Value
if (-not $ugcGrid -or $gameGrids.Count -lt 2) { throw 'UGC or game grids not found in index.html' }

# card markup reused on other pages: no scroll-in animation, order buttons go to the homepage order form
function ForPage([string]$html) {
  $html = $html.Replace(' reveal"', '"')
  # the pages live in folders, so files are linked from the site root
  $html = $html.Replace('src="assets/', 'src="/assets/').Replace('href="assets/', 'href="/assets/')
  [regex]::Replace($html, 'href="#orderForm"([^>]*)data-order="([^"]+)"', {
    param($m) 'href="/?item=' + [uri]::EscapeDataString($m.Groups[2].Value) + '#order"' + $m.Groups[1].Value + 'data-order="' + $m.Groups[2].Value + '"'
  })
}

# ---------- shared page frame ----------
$videoDialog = @'
<dialog class="video-modal" id="videoModal" aria-labelledby="videoTitle">
  <div class="video-head">
    <h3 id="videoTitle">Preview</h3>
    <button type="button" class="video-close" id="videoClose" aria-label="Close preview">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>
    </button>
  </div>
  <div class="video-frame"><iframe id="videoFrame" title="System preview video" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
  <a class="video-yt" id="videoYouTube" href="#" target="_blank" rel="noopener">Watch on YouTube</a>
</dialog>
'@

function Page([string]$path, [string]$title, [string]$description, [string]$active, [string]$body, [string]$extraHead, [string]$extraBody) {
  $url = $site + $path
  $nav = ''
  foreach ($link in @(@('/', 'Home'), @('/systems', 'Systems'), @('/ugc', 'UGC'), @('/games', 'Games'), @('/#shop', 'Order &amp; reviews'))) {
    $cls = if ($link[0] -eq $active) { ' class="active" aria-current="page"' } else { '' }
    $nav += '      <li><a href="' + $link[0] + '"' + $cls + '>' + $link[1] + "</a></li>`n"
  }
  $nav += '      <li><a href="/#contact" class="nav-cta">Contact</a></li>'
  $t = Html $title; $d = Html $description
  return @"
<!DOCTYPE html>
<html lang="en">
<head>
<!-- Google tag (GTM-T7337BW3, reports to Analytics G-HSWBRSMDQW): the same block as in index.html -->
<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-T7337BW3"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<!-- made by scripts/build-pages.ps1 from index.html: edit the homepage, then rerun the script -->
<title>$t</title>
<meta name="description" content="$d">
<meta name="theme-color" content="#0a0a0c">
<link rel="canonical" href="$url">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="/assets/icon-32.png">
<link rel="icon" type="image/png" sizes="48x48" href="/assets/icon-48.png">
<link rel="icon" type="image/png" sizes="192x192" href="/assets/icon-192.png">
<link rel="apple-touch-icon" href="/assets/icon-192.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="3Iaw">
<meta property="og:url" content="$url">
<meta property="og:title" content="$t">
<meta property="og:description" content="$d">
<meta property="og:image" content="$site/assets/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="$t">
<meta name="twitter:description" content="$d">
<meta name="twitter:image" content="$site/assets/og-image.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
$extraHead
</head>
<body class="subpage">
<header id="siteHeader">
  <div class="brand-wrap"></div>
  <button class="nav-toggle" id="navToggle" type="button" aria-label="Open menu" aria-expanded="false" aria-controls="siteNav"><span></span></button>
  <nav id="siteNav" aria-label="Main">
    <ul>
$nav
    </ul>
  </nav>
</header>

<main>
$body
</main>

<footer>
  <span>&copy; <span id="year">2026</span> 3Iaw &middot; Roblox developer &middot; <a href="/">3iaw.com</a></span>
  <a href="#siteHeader" class="to-top">Back to top
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </a>
</footer>
$extraBody
<script src="/assets/pages.js" defer></script>
<script src="/assets/sound.js" defer></script>
</body>
</html>
"@
}

function Crumbs([array]$items) {
  $parts = @('<a href="/">Home</a>')
  for ($i = 0; $i -lt $items.Count; $i++) {
    if ($i -eq $items.Count - 1) { $parts += '<span aria-current="page">' + $items[$i][1] + '</span>' }
    else { $parts += '<a href="' + $items[$i][0] + '">' + $items[$i][1] + '</a>' }
  }
  '<nav class="crumbs" aria-label="Breadcrumb">' + ($parts -join ' <span aria-hidden="true">&rsaquo;</span> ') + '</nav>'
}

$shop = $shopJson | ConvertFrom-Json
$pages = @()
"Building pages from index.html ($($articles.Count) systems)"

# ---------- one page per system ----------
foreach ($a in $articles) {
  $card = ForPage $a.Html
  # the card title becomes the page's main heading
  $card = [regex]::Replace($card, '<h3 class="sys-title"><a href="[^"]*">(.*?)</a></h3>', '<h1 class="sys-title">$1</h1>')
  $intro = PlainText ([regex]::Match($a.Html, '(?s)<div class="sys-body">\s*<p>(.*?)</p>').Groups[1].Value)
  $p = $shop.systems.($a.Name)
  $description = Short ($a.Name + ' for Roblox: ' + $intro) 155
  $others = ($articles | Where-Object { $_.Name -ne $a.Name } | ForEach-Object { '<a class="chip" href="/systems/' + $_.Slug + '">' + (Html $_.Name) + '</a>' }) -join ''
  $nameHtml = Html $a.Name
  $orderUrl = '/?item=' + [uri]::EscapeDataString($a.Name) + '#order'
  $ld = [ordered]@{
    '@context' = 'https://schema.org'; '@type' = 'Product'; 'name' = $a.Name; 'description' = $intro
    'image' = "$site/assets/og-image.png"; 'url' = "$site/systems/$($a.Slug)"; 'category' = 'Roblox game system'
    'brand' = @{ '@type' = 'Brand'; 'name' = '3Iaw' }
    'offers' = @{ '@type' = 'Offer'; 'price' = [string]$p.bdt; 'priceCurrency' = 'BDT'; 'availability' = 'https://schema.org/InStock'; 'url' = "$site/systems/$($a.Slug)" }
  } | ConvertTo-Json -Depth 4 -Compress
  $body = @"
<section class="page-top grid-bg">
  $(Crumbs @(@('/systems', 'Systems'), @('', $nameHtml)))
  <div class="sys-page">
$card
  </div>
</section>

<section id="item-reviews">
  <div class="section-head">
    <div>
      <span class="eyebrow">Reviews</span>
      <h2>What buyers say about the $nameHtml</h2>
    </div>
    <p>Every review comes from a real purchase I have confirmed was paid.</p>
  </div>
  <div class="review-summary" id="reviewSummary" hidden></div>
  <div class="review-grid" id="reviewList" data-item="$nameHtml">
    <p class="review-empty">Loading reviews...</p>
  </div>
  <div class="page-actions">
    <a class="btn btn-solid" href="$orderUrl">Order the $nameHtml</a>
    <a class="btn btn-outline" href="/#review">Leave a review</a>
  </div>
</section>

<section class="more-links">
  <div class="section-head"><div><span class="eyebrow">More systems</span><h2>Other Roblox systems</h2></div></div>
  <div class="skill-cloud">$others</div>
  <div class="page-actions"><a class="btn btn-outline" href="/systems">See all systems</a></div>
</section>
"@
  $pages += @{ Path = "/systems/$($a.Slug)"; Priority = '0.8' }
  Save ("systems\" + $a.Slug + '.html') (Page "/systems/$($a.Slug)" ($a.Name + ' for Roblox | 3Iaw') $description '/systems' $body ('<script type="application/ld+json">' + $ld + '</script>') ($shopScript + "`n" + $videoDialog))
}

# ---------- all systems ----------
$allCards = ($articles | ForEach-Object {
  $c = ForPage $_.Html
  [regex]::Replace($c, '<h3 class="sys-title">(.*?)</h3>', '<h2 class="sys-title">$1</h2>')
}) -join "`n"
$list = ($articles | ForEach-Object { '<a class="chip" href="/systems/' + $_.Slug + '">' + (Html $_.Name) + '</a>' }) -join ''
$body = @"
<section class="page-top grid-bg">
  $(Crumbs (,@('', 'Systems')))
  <div class="section-head">
    <div>
      <span class="eyebrow">Roblox systems</span>
      <h1 class="page-title">Ready-made Roblox systems</h1>
    </div>
    <p>Drop-in systems for hangout and social games, tested and mobile friendly. Pay with Robux, bKash or Nagad and get the system by email.</p>
  </div>
  <div class="skill-cloud page-index">$list</div>
  <div class="sys-grid">
$allCards
  </div>
</section>
"@
$pages += @{ Path = '/systems'; Priority = '0.9' }
Save 'systems.html' (Page '/systems' 'Roblox Systems for Sale: Fly Race, Donation, Kite Fighting & More | 3Iaw' 'Ready-made Roblox systems: Fly Race, Donation, Kite Fighting, Concert Stage, Profile, Partner and more. Pay with Robux, bKash or Nagad.' '/systems' $body '' ($shopScript + "`n" + $videoDialog))

# ---------- custom UGC ----------
$ugc = ForPage $ugcGrid
$body = @"
<section class="page-top grid-bg">
  $(Crumbs (,@('', 'UGC')))
  <div class="section-head">
    <div>
      <span class="eyebrow">Roblox UGC</span>
      <h1 class="page-title">Custom Roblox UGC</h1>
    </div>
    <p>Hats, hair, head wraps, backpacks, crowns and more, made to your idea. Every piece is priced on the work it takes: tell me what you want and I'll send you a quote.</p>
  </div>
  <div class="page-actions page-actions-top">
    <a class="btn btn-solid" href="/#contact">Get a UGC quote</a>
    <a class="btn btn-outline" href="/?item=Custom%20UGC#order">Already chosen? Pay now</a>
  </div>
  <h2 class="group-title"><span class="group-dot own"></span>UGC I've made</h2>
  $ugc
  <p class="games-note">Tap a poster to see it full size.</p>
</section>

<section class="more-links">
  <div class="section-head">
    <div><span class="eyebrow">How it works</span><h2>Ordering custom UGC</h2></div>
  </div>
  <ol class="order-steps">
    <li><b>Tell me your idea</b> Send a message with what you want, a reference picture if you have one.</li>
    <li><b>Get a quote</b> I reply with the price for the work it takes.</li>
    <li><b>Pay with bKash or Nagad</b> Choose "Custom UGC (already chosen)" in the order form and enter the agreed price.</li>
    <li><b>Get your UGC, then review it</b> Once your payment is confirmed I send it to you, and you can leave a review with your order ID.</li>
  </ol>
</section>
"@
$pages += @{ Path = '/ugc'; Priority = '0.8' }
Save 'ugc.html' (Page '/ugc' 'Custom Roblox UGC: Hats, Hair, Accessories | 3Iaw' 'Custom Roblox UGC made to your idea: hats, hair, head wraps, backpacks, crowns and more. Priced on the work it takes. Pay with bKash or Nagad.' '/ugc' $body '' '')

# ---------- games ----------
$body = @"
<section class="page-top grid-bg">
  $(Crumbs (,@('', 'Games')))
  <div class="section-head">
    <div>
      <span class="eyebrow">Roblox games</span>
      <h1 class="page-title">Roblox games I've made and worked on</h1>
    </div>
    <p>My own Roblox games, and the games I work on as a developer. Visits, names and pictures update live from Roblox.</p>
  </div>
  <h2 class="group-title"><span class="group-dot own"></span>My own games <span class="group-count">$ownCount</span></h2>
  $(ForPage $gameGrids[0])
  <h2 class="group-title"><span class="group-dot"></span>Worked on as a developer <span class="group-count">$devCount</span></h2>
  $(ForPage $gameGrids[1])
  <p class="games-note"><span id="statsNote">Visit counts as of $((Get-Date).ToString('MMMM yyyy')).</span></p>
</section>
"@
$pages += @{ Path = '/games'; Priority = '0.8' }
Save 'games.html' (Page '/games' 'Roblox Games by 3Iaw: Bangali Hood, Bangla Town & More' 'Roblox games by 3Iaw: Bangali Era, Ondhokar, CTG CITY and Bangla Beach Hangout, plus developer work on Bangali Hood, Bangla Town, Mystic Hangout and more.' '/games' $body '' '')

# ---------- Audio Converter: lives on robloxservice.com/roblox-audio-converter/ (body is scripts/audio-page.html, the tool is robloxservice/assets/audio.js) ----------
# It is framed like the other robloxservice.com pages (rs.css header and footer), not like 3iaw.com, and is not in 3iaw.com's sitemap.
$audioBody = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'audio-page.html'), $utf8)
$rsUrl = 'https://robloxservice.com/roblox-audio-converter/'
$rsTitle = 'Roblox Audio Converter: MP3 to Roblox Audio ID | robloxservice.com'
$rsDesc = 'Free Roblox audio converter. Turn an MP3 or song into a Roblox audio ID: speed it up, slow it down, pitch shift it (nightcore, slowed), trim it and upload it.'
Save 'robloxservice\roblox-audio-converter\index.html' @"
<!DOCTYPE html>
<html lang="en">
<head>
<!-- Google tag (GTM-54XP6VXT, robloxservice.com's own container). Google wants it first inside the head. -->
<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-54XP6VXT"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<!-- made by scripts/build-pages.ps1 from scripts/audio-page.html: edit that file, then rerun the script -->
<title>$rsTitle</title>
<meta name="description" content="$rsDesc">
<meta name="robots" content="index, follow, max-image-preview:large">
<meta name="theme-color" content="#09090c">
<link rel="canonical" href="$rsUrl">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" type="image/png" sizes="32x32" href="/icons/icon-32.png">
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/icon-180.png">
<link rel="manifest" href="/site.webmanifest">
<meta property="og:type" content="website">
<meta property="og:site_name" content="robloxservice.com">
<meta property="og:url" content="$rsUrl">
<meta property="og:title" content="$rsTitle">
<meta property="og:description" content="$rsDesc">
<meta property="og:image" content="https://robloxservice.com/og/og-audio.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Roblox Audio Converter: speed, pitch and upload">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="$rsTitle">
<meta name="twitter:description" content="$rsDesc">
<meta name="twitter:image" content="https://robloxservice.com/og/og-audio.png">
<script type="application/ld+json">
 {
  "@context": "https://schema.org",
  "@graph": [
   {
    "@type": "WebApplication",
    "name": "Roblox Audio Converter",
    "url": "https://robloxservice.com/roblox-audio-converter/",
    "applicationCategory": "MultimediaApplication",
    "operatingSystem": "Any (web browser)",
    "offers": {
     "@type": "Offer",
     "price": "0",
     "priceCurrency": "USD"
    },
    "publisher": {
     "@type": "Person",
     "name": "3Iaw",
     "url": "https://3iaw.com"
    },
    "image": "https://robloxservice.com/og/og-audio.png",
    "description": "Speed up, slow down or pitch shift a song, trim it, turn it into an MP3 and upload it to your Roblox account.",
    "featureList": [
     "Speed and pitch control",
     "Sped up, slowed and nightcore effects with the speed slider",
     "Trim audio",
     "YouTube link as a source",
     "MP3 under Roblox's 20 MB limit",
     "Upload to a Roblox user or group with Open Cloud",
     "Moderation status of uploads",
     "Roblox PlaybackSpeed for each conversion"
    ]
   },
   {
    "@type": "BreadcrumbList",
    "itemListElement": [
     {
      "@type": "ListItem",
      "position": 1,
      "name": "robloxservice.com",
      "item": "https://robloxservice.com/"
     },
     {
      "@type": "ListItem",
      "position": 2,
      "name": "Roblox Audio Converter",
      "item": "https://robloxservice.com/roblox-audio-converter/"
     }
    ]
   },
   {
    "@type": "FAQPage",
    "mainEntity": [
     {
      "@type": "Question",
      "name": "How do I convert audio for Roblox?",
      "acceptedAnswer": {
       "@type": "Answer",
       "text": "Pick an audio file or paste a YouTube link, choose a preset or set the speed yourself, trim it if you want, and press Convert. You get an MP3 under 20 MB, which is what Roblox accepts."
      }
     },
     {
      "@type": "Question",
      "name": "How do I make a sped up, slowed or nightcore song for Roblox?",
      "acceptedAnswer": {
       "@type": "Answer",
       "text": "Use the speed slider. Below 1x slows the song down and above 1x speeds it up, and the pitch goes with it, like a record played slower or faster. That's the slowed and nightcore sound. The presets (2.1x to 2.9x) are different. They're sped way up on purpose, and you play them back at normal speed in Roblox with PlaybackSpeed."
      }
     },
     {
      "@type": "Question",
      "name": "How do I upload audio to Roblox?",
      "acceptedAnswer": {
       "@type": "Answer",
       "text": "Sign in with Google, then make an Open Cloud API key with the Assets API set to Read and Write and add it under Roblox key at the top of the converter with your user or group ID. Keep Upload to Roblox ticked when you convert and the audio goes to your account, where Roblox reviews it."
      }
     },
     {
      "@type": "Question",
      "name": "Is the Roblox Audio Converter free?",
      "acceptedAnswer": {
       "@type": "Answer",
       "text": "Converting and downloading is free. Every Google account gets 2 free uploads to Roblox, and a plan gives you unlimited uploads plus every other tool on robloxservice.com."
      }
     },
     {
      "@type": "Question",
      "name": "What PlaybackSpeed should I use in Roblox Studio?",
      "acceptedAnswer": {
       "@type": "Answer",
       "text": "History shows it for each conversion. It's 1 divided by the speed you used. Set that on the Sound and the song plays at its normal speed and pitch in your game."
      }
     },
     {
      "@type": "Question",
      "name": "Is my Open Cloud API key safe?",
      "acceptedAnswer": {
       "@type": "Answer",
       "text": "With Remember ticked, it's saved encrypted with your Google account, so it comes back when you sign in on another device, and it leaves this browser when you sign out. It's only sent to Roblox, through robloxservice.com, when you upload something or check a status, and it's never logged or used for anything else."
      }
     },
     {
      "@type": "Question",
      "name": "Can it turn a Roblox sound ID into an MP3?",
      "acceptedAnswer": {
       "@type": "Answer",
       "text": "No, it only works the other way round. It turns your own audio file into an MP3 and uploads it to Roblox, where it gets an audio ID. It can't download sounds that are already on Roblox."
      }
     }
    ]
   }
  ]
 }
</script>
<!-- brings over what the converter saved on 3iaw.com (#import=); must run before the converter's scripts -->
<script src="/assets/audio-import.js"></script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/assets/site.css">
<link rel="stylesheet" href="/rs.css">
<link rel="stylesheet" href="/rs-tools.css">
<link rel="stylesheet" href="/assets/audio.css">
<!-- ads: Adsterra, the codes are in /rs-ads.js -->
<script src="/rs-ads.js"></script>
</head>
<body class="rs rs-audio">
<header class="rs-top">
  <a class="rs-logo" href="/" aria-label="robloxservice.com home"><img src="/favicon.svg" alt="" width="28" height="28">robloxservice<span>.com</span></a>
  <div class="rs-nav" role="navigation" aria-label="Main">
    <a class="rs-home" href="/">Home</a>
    <details class="rs-menu here">
      <summary>Tools</summary>
      <div class="rs-menu-list">
        <a href="/roblox-clothing-previewer/">Clothing Previewer</a>
        <a href="/roblox-game-images/">Game Images</a>
        <a href="/roblox-audio-converter/" aria-current="page">Audio Converter</a>
        <a href="/roblox-bulk-image-uploader/">Bulk Image Uploader</a>
        <a href="/roblox-text-to-speech/">Text to Speech</a>
        <a href="/roblox-game-pass-creator/">Game Pass Creator</a>
        <a href="/roblox-datastore-editor/">Data Store Editor</a>
        <a href="/roblox-server-control/">Server Control</a>
      </div>
    </details>
    <a href="/plans/">Plans</a>
    <a href="/plans/#acct"><span class="rs-acct-dot"></span>Account</a>
    <a class="rs-ext" href="https://3iaw.com" target="_blank" rel="noopener">3iaw.com &#8599;</a>
  </div>
</header>

<main>
$audioBody
<div class="rs-main">
  <section class="rs-faq rs-how" aria-labelledby="how-h">
    <h2 id="how-h">How to turn an MP3 into a Roblox audio ID</h2>
    <ol>
      <li><b>Pick your audio.</b> Drop in an MP3 or another audio or video file. Use audio you made or have permission to use.</li>
      <li><b>Pick a preset.</b> Default works for most songs. Trim it or change the speed if you want.</li>
      <li><b>Connect Roblox.</b> Sign in with Google and add an Open Cloud API key with Assets read and write under Roblox key at the top of the page. You get 2 free uploads.</li>
      <li><b>Press Convert &amp; upload.</b> The MP3 goes to your Roblox account, where Roblox checks it.</li>
      <li><b>Copy the ID.</b> Once it's approved, copy its ID from History into a Sound's SoundId in Roblox Studio, and set the PlaybackSpeed History shows for your preset.</li>
    </ol>
  </section>

  <div class="rs-ad rs-ad-banner"><script>window.rsAd && rsAd('banner')</script></div>
  <section class="rs-faq" aria-labelledby="faq-h">
    <h2 id="faq-h">FAQ</h2>
    <details><summary>How do I convert audio for Roblox?</summary><p>Pick an audio file or paste a YouTube link, choose a preset or set the speed yourself, trim it if you want, and press Convert. You get an MP3 under 20 MB, which is what Roblox accepts.</p></details>
    <details><summary>How do I make a sped up, slowed or nightcore song for Roblox?</summary><p>Use the speed slider. Below 1x slows the song down and above 1x speeds it up, and the pitch goes with it, like a record played slower or faster. That's the slowed and nightcore sound. The presets (2.1x to 2.9x) are different. They're sped way up on purpose, and you play them back at normal speed in Roblox with PlaybackSpeed.</p></details>
    <details><summary>How do I upload audio to Roblox?</summary><p>Sign in with Google, then make an Open Cloud API key with the Assets API set to Read and Write and add it under Roblox key at the top of the converter with your user or group ID. Keep Upload to Roblox ticked when you convert and the audio goes to your account, where Roblox reviews it.</p></details>
    <details><summary>Is the Roblox Audio Converter free?</summary><p>Converting and downloading is free. Every Google account gets 2 free uploads to Roblox, and a plan gives you unlimited uploads plus every other tool on robloxservice.com.</p></details>
    <details><summary>What PlaybackSpeed should I use in Roblox Studio?</summary><p>History shows it for each conversion. It's 1 divided by the speed you used. Set that on the Sound and the song plays at its normal speed and pitch in your game.</p></details>
    <details><summary>Is my Open Cloud API key safe?</summary><p>With Remember ticked, it's saved encrypted with your Google account, so it comes back when you sign in on another device, and it leaves this browser when you sign out. It's only sent to Roblox, through robloxservice.com, when you upload something or check a status, and it's never logged or used for anything else.</p></details>
    <details><summary>Can it turn a Roblox sound ID into an MP3?</summary><p>No, it only works the other way round. It turns your own audio file into an MP3 and uploads it to Roblox, where it gets an audio ID. It can't download sounds that are already on Roblox.</p></details>
  </section>
</div>
  <div class="rs-ad rs-ad-native"><script>window.rsAd && rsAd('native')</script></div>
</main>

<footer class="rs-foot">
  <span>&copy; <span id="year">2026</span> robloxservice.com &middot; <a href="/about/">About</a> &middot; <a href="/contact/">Contact</a> &middot; <a href="/privacy/">Privacy</a></span>
  <span>Not affiliated with or endorsed by Roblox Corporation.</span>
</footer>
<script>document.getElementById('year').textContent = new Date().getFullYear();</script>
<script type="module" src="/assets/audio.js"></script>
<script src="/rs-nav.js" defer></script>
<script>window.rsAd && rsAd('end')</script>
</body>
</html>
"@

# ---------- sitemap ----------
$ugcImages = ([regex]::Matches($ugcGrid, 'src="(assets/ugc/[^"]+\.png)"') | ForEach-Object { "    <image:image><image:loc>$site/$($_.Groups[1].Value)</image:loc></image:image>" }) -join "`n"
$urls = @("  <url>`n    <loc>$site/</loc>`n    <lastmod>$today</lastmod>`n    <changefreq>weekly</changefreq>`n    <priority>1.0</priority>`n    <image:image><image:loc>$site/assets/og-image.png</image:loc></image:image>`n  </url>")
foreach ($pg in $pages) {
  $img = if ($pg.Path -eq '/ugc') { "`n" + $ugcImages } else { '' }
  $urls += "  <url>`n    <loc>$site$($pg.Path)</loc>`n    <lastmod>$today</lastmod>`n    <changefreq>weekly</changefreq>`n    <priority>$($pg.Priority)</priority>$img`n  </url>"
}
Save 'sitemap.xml' ("<?xml version=`"1.0`" encoding=`"UTF-8`"?>`n<!-- made by scripts/build-pages.ps1; the admin page and /api are left out on purpose -->`n<urlset xmlns=`"http://www.sitemaps.org/schemas/sitemap/0.9`" xmlns:image=`"http://www.google.com/schemas/sitemap-image/1.1`">`n" + ($urls -join "`n") + "`n</urlset>`n")
"Done: $($pages.Count + 1) pages in the sitemap"
