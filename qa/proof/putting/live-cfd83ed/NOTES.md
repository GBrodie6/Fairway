# Live check of cfd83ed (gh-pages e72892f): cups on fast greens

The full verify passed on cfd83ed (503 tests, the build, 56 of 56 smoke combinations). Vercel
had no token or login; the verified build went to gh-pages (e72892f), the staged tree matched
it, and all 168 files the site then served matched it byte for byte.

- `live.mjs` (`l.json`): 390x844 and 1366x768. The first run's phone pass had 1 failed request
  and 1 console error: GitHub Pages answered 503 for `assets/models/fir.glb`. The desktop pass
  of the same run loaded that file, ten direct fetches right after all returned 200 with the
  verified file's bytes, and the rerun alone (`l-rerun.json`) had 0 failed requests and 0
  console errors at both sizes. The 503 came from the host, not the build.
- `bot.mjs --url ... --course augusta --start 17 --holes 2` (`bot/`): Augusta's 17th (its new
  cup) and 18th through real touch at 390x844: 7 strokes, 0 stuck, 0 console errors, scorecard
  matches.
