# Reference HTML snapshots

Use these to keep extension selectors in sync with the live site.

| File | Purpose |
|------|---------|
| `bid_submit_page.html` | Project page + **Place bid** form (`app-bid-form`, `#descriptionTextArea`, `#bidAmountInput`, `fltrackinglabel="PlaceBidButton"`). |
| `bidlists.html` | **Search results** listing cards (save “View Source” or DevTools → Elements → outerHTML of results). Currently empty — paste a snapshot here to refine `collectSearchProjectCards()` in `extension/content/freelancer-dom.js`. |

The extension loads `freelancer-dom.js`, which mirrors the structure found in `bid_submit_page.html`. When you add `bidlists.html`, extend `cardSelectors` in `collectSearchProjectCards()` to match the real card root nodes.

**Firefox:** load **`extension/manifest.firefox.json`** as a temporary add-on (`manifest.json` is MV3 for Chrome only).
