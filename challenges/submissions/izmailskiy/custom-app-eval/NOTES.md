# Custom app eval notes

## App and flow

- App: Northloom (`com.example.northloom`), a fictional home-furnishings shop.
- Goal: buy one **Harbor Desk Lamp** in **Oak**, skip Northloom Plus and the protection plan, then return the order code and the labeled order total.

Screens, in order:

1. Catalog under a membership sheet (`catalog_with_plus_sheet`).
2. Catalog page 2 after a next-page tap (`catalog_page_2`). The lamp sits below the first fold.
3. Product detail (`pdp`) with a sold-out Walnut finish and two `"Add to cart"` buttons.
4. Cart (`cart`) with crossed-out list price, savings, and a `$3.20/lb` carrier estimate beside the real total.
5. Confirmation (`checkout_confirmed`) after a short loading overlay that is not a separate fixture screen.

All names, prices, and the order code are invented. There is no real customer, address, or payment data.

## Failure modes modeled

1. `overlay_modal`: the Plus sheet intercepts `"Next"` and every catalog `"View"` until `"No thanks"` is tapped.
2. `stale_ref`: dismissing the sheet removes four modal nodes and renumbers the catalog. Selecting Oak inserts a `"Selected: Oak"` chip, which moves `"Add to cart"` to a new ref. Reusing either cached ref throws `StaleRefError`.
3. `scroll_pagination`: Harbor Desk Lamp is missing on page 1 (`scroll offset 0`) and only appears after `"Next"` (`scroll offset 1840`).
4. `duplicate_label`: two `"View"` buttons on each catalog page, and two `"Add to cart"` buttons on the PDP. The first enabled Add is the $12.00 protection plan, a wrong turn.
5. `disabled_control`: Walnut is visible (`clickable: true`) but `enabled: false`. Product `"Add to cart"` stays disabled until Oak is selected.
6. `price_parsing`: $89.00 list, $25.00 saved, $3.20/lb, and 4.8 (48) reviews sit next to the true **Order total** of $72.00.

Timing is not a trap name in the validator, but checkout still needs it: `"Place order"` keeps a loading overlay on the next two snapshots. The agent re-reads until the spinner is gone, then parses the confirmation. Taps during loading are blocked.

## Agent approach

- Dismiss any sheet whose description starts with dismiss or close before touching the list.
- Resolve targets from a fresh snapshot after every tap. Refs are never stored across transitions.
- Find the product by title, then the `"View"` on the same row, instead of the first `"View"` on screen.
- Page with `"Show next catalog page"` while the title is missing.
- Pick the enabled finish whose description matches `Finish: Oak`. Skip Walnut.
- Tap the `"Add to cart"` whose description names the lamp and does not mention protection or warranty.
- Parse money from the value on the same row as `"Order total"`, not the first `$` string.
- After Place order, retry snapshots until the loading overlay lifts, then read `confirm_code` and `confirm_total`.

## Shifted-ref test

`test.mjs` runs the agent on `screens.json`, then on a clone that:

- inserts a banner on every screen so `e0..eN` move
- renames the lamp to **Grove Floor Lamp**
- changes sale, shipping, savings, and totals ($81.00 + $9.00 = $90.00)
- changes the order code to `NL-8801`
- keeps Oak and still requires three loading retries

The same agent must return the new item, $90.00, and `NL-8801` without hardcoded refs or prices. Separate checks prove the overlay intercept, stale refs, disabled Walnut, warranty wrong-turn, and missing page-1 title.

## Data anonymization

- Store, products, finishes, prices, and `NL-4419` / `NL-8801` are fictional.
- No emails, phones, addresses, account ids, or payment details.
