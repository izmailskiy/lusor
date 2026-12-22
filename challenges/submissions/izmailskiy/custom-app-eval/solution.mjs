// Northloom: buy one in-stock lamp from the catalog, skip Plus and warranty.
// Zero dependencies, Node 18+.
//
// makeDevice() plays screens.json as a phone. runAgent() drives it from the UI tree
// (text, desc, res, bounds). It never reuses a ref across a tap, and it retries while
// checkout is still showing a loading overlay.

export class StaleRefError extends Error {}
export class TapBlockedError extends Error {}

function renumber(elements) {
  return elements.map((el, i) => ({ ...el, ref: `e${i}` }));
}

function resId(el) {
  const res = el?.res ?? "";
  const idx = res.lastIndexOf(":id/");
  return idx === -1 ? res : res.slice(idx + 4);
}

function cloneElements(elements) {
  return structuredClone(elements);
}

/**
 * Phone simulator.
 * - snapshot() returns the current tree plus a version.
 * - tap(ref, version) throws StaleRefError if the tree moved since that snapshot.
 * - An open sheet intercepts taps that are not on layer "modal".
 * - Disabled or non-clickable nodes cannot be tapped.
 * - Unknown goto targets are treated as a wrong turn.
 * - Selecting a finish inserts a chip and enables Add to cart, shifting later refs.
 * - Place order first serves a loading overlay for N extra snapshots.
 */
export function makeDevice(fixture, options = {}) {
  const screens = structuredClone(fixture.screens);
  let screen = screens[0];
  let version = 0;
  let loadingReads = 0;
  const transitions = [screen.name];
  const defaultLoadingReads = options.loadingReads ?? 2;

  const loadingOverlay = () => ({
    name: `${screen.name}:loading`,
    seq: screen.seq,
    modalOpen: true,
    elements: [
      {
        ref: "e0",
        text: "Placing your order",
        desc: "Checkout loading overlay",
        res: "com.example.northloom:id/checkout_spinner",
        bounds: [72, 900, 1008, 1100],
        clickable: false,
        enabled: true,
        layer: "modal",
      },
      {
        ref: "e1",
        text: "",
        desc: "Loading spinner",
        res: "com.example.northloom:id/progress",
        bounds: [480, 1140, 600, 1260],
        clickable: false,
        enabled: true,
        layer: "modal",
      },
      ...cloneElements(screen.elements).map((el) => ({
        ...el,
        clickable: false,
      })),
    ],
  });

  return {
    transitions,
    snapshot() {
      if (loadingReads > 0) {
        loadingReads -= 1;
        version += 1;
        const overlay = loadingOverlay();
        overlay.elements = renumber(overlay.elements);
        return {
          version,
          screen: overlay.name,
          seq: overlay.seq,
          elements: cloneElements(overlay.elements),
        };
      }
      return {
        version,
        screen: screen.name,
        seq: screen.seq,
        elements: cloneElements(screen.elements),
      };
    },
    tap(ref, seenVersion) {
      if (seenVersion !== version) {
        throw new StaleRefError(`stale ref ${ref}: screen changed since snapshot ${seenVersion}`);
      }
      if (loadingReads > 0) {
        throw new TapBlockedError("tap intercepted by checkout loading overlay");
      }
      const el = screen.elements.find((item) => item.ref === ref);
      if (!el) throw new StaleRefError(`no element ${ref} on ${screen.name}`);
      if (screen.modalOpen && el.layer !== "modal") {
        throw new TapBlockedError(`tap on "${el.text}" intercepted by an open sheet`);
      }
      if (!el.enabled) throw new TapBlockedError(`"${el.text}" is disabled`);
      if (!el.clickable) throw new TapBlockedError(`"${el.text}" is not clickable`);

      if (el.dismiss) {
        screen.modalOpen = false;
        screen.elements = renumber(screen.elements.filter((item) => item.layer !== "modal"));
        transitions.push(`${screen.name}:sheet_closed`);
        version += 1;
        return;
      }

      if (el.selectFinish) {
        const already = screen.elements.some((item) => resId(item) === "selected_finish");
        if (!already) {
          const chip = {
            text: `Selected: ${el.selectFinish}`,
            desc: "Selected finish",
            res: "com.example.northloom:id/selected_finish",
            bounds: [48, 340, 520, 400],
            clickable: false,
            enabled: true,
          };
          const titleIdx = screen.elements.findIndex((item) => resId(item) === "pdp_title");
          screen.elements.splice(titleIdx >= 0 ? titleIdx + 1 : 0, 0, chip);
        }
        const addProduct = screen.elements.find((item) => resId(item) === "add_product");
        if (addProduct) addProduct.enabled = true;
        screen.elements = renumber(screen.elements);
        screen.selectedFinish = el.selectFinish;
        transitions.push(`${screen.name}:finish_${el.selectFinish.toLowerCase()}`);
        version += 1;
        return;
      }

      if (el.goto) {
        const next = screens.find((item) => item.name === el.goto);
        if (!next) {
          throw new Error(`wrong turn: "${el.text}" (${el.desc}) leads to ${el.goto}, outside this flow`);
        }
        screen = next;
        transitions.push(screen.name);
        version += 1;
        if (typeof el.loadingReads === "number" && el.loadingReads > 0) {
          loadingReads = el.loadingReads;
        } else if (el.goto === "checkout_confirmed") {
          loadingReads = defaultLoadingReads;
        }
        return;
      }

      throw new Error(`"${el.text}" has no effect on ${screen.name}`);
    },
  };
}

const centerY = (el) => (el.bounds[1] + el.bounds[3]) / 2;
const sameRow = (anchor, el) => centerY(el) > anchor.bounds[1] && centerY(el) < anchor.bounds[3];

function parseMoney(text) {
  const match = String(text).replace(/,/g, "").match(/^\$(\d+)(?:\.(\d{2}))?$/);
  if (!match) return undefined;
  const cents = Number(match[1]) * 100 + Number(match[2] ?? "00");
  return cents / 100;
}

function one(list, what) {
  if (list.length !== 1) throw new Error(`expected exactly one ${what}, found ${list.length}`);
  return list[0];
}

function isLoading(snap) {
  return snap.elements.some(
    (el) =>
      /loading/i.test(el.desc) ||
      resId(el) === "checkout_spinner" ||
      /placing your order/i.test(el.text)
  );
}

/** Resolve a target on a fresh snapshot, then tap. Never carry refs across taps. */
function tapFresh(device, pick, what) {
  const snap = device.snapshot();
  if (isLoading(snap)) throw new Error(`cannot tap ${what} while checkout is loading`);
  const target = pick(snap.elements);
  if (!target) throw new Error(`could not find ${what} on ${snap.screen}`);
  device.tap(target.ref, snap.version);
  return target;
}

function waitForSettled(device, { maxReads = 8 } = {}) {
  let snap;
  for (let i = 0; i < maxReads; i += 1) {
    snap = device.snapshot();
    if (!isLoading(snap)) return snap;
  }
  throw new Error(`checkout still loading after ${maxReads} reads`);
}

function moneyBeside(elements, labelText) {
  const label = one(
    elements.filter((el) => el.text === labelText),
    `"${labelText}" label`
  );
  const value = one(
    elements.filter((el) => el !== label && sameRow(label, el) && parseMoney(el.text) !== undefined),
    `"${labelText}" value`
  );
  return { label, value, amount: parseMoney(value.text) };
}

export function runAgent(
  device,
  goal = { itemName: "Harbor Desk Lamp", finish: "Oak" }
) {
  // 1. Close the membership sheet before touching the catalog.
  const first = device.snapshot();
  const dismiss = first.elements.find(
    (el) => el.clickable && el.enabled && /^(dismiss|close)\b/i.test(el.desc)
  );
  if (dismiss) {
    tapFresh(
      device,
      (els) => els.find((el) => el.res === dismiss.res),
      "membership sheet dismiss"
    );
  }

  // 2. Page until the target product title is on screen, then tap View on that row.
  let opened = false;
  for (let page = 0; page < 6; page += 1) {
    const snap = device.snapshot();
    const title = snap.elements.find(
      (el) => resId(el) === "product_title" && el.text === goal.itemName
    );
    if (title) {
      tapFresh(
        device,
        (els) => {
          const row = one(
            els.filter((el) => resId(el) === "product_title" && el.text === goal.itemName),
            `${goal.itemName} title`
          );
          return one(
            els.filter(
              (el) =>
                el.clickable &&
                el.enabled &&
                el.text === "View" &&
                sameRow(row, el) &&
                el.desc.includes(goal.itemName)
            ),
            `View on the ${goal.itemName} row`
          );
        },
        `${goal.itemName} view`
      );
      opened = true;
      break;
    }
    tapFresh(
      device,
      (els) =>
        els.find(
          (el) => el.clickable && el.enabled && /^show next catalog page$/i.test(el.desc)
        ),
      "next catalog page"
    );
  }
  if (!opened) throw new Error(`${goal.itemName} never appeared in the catalog`);

  // 3. Skip the sold-out finish. Selecting Oak inserts a chip and enables Add to cart,
  // so the product button's ref is re-read after the tap.
  tapFresh(
    device,
    (els) =>
      one(
        els.filter(
          (el) =>
            el.clickable &&
            el.enabled &&
            el.text === goal.finish &&
            new RegExp(`finish:\\s*${goal.finish}`, "i").test(el.desc)
        ),
        `${goal.finish} finish`
      ),
    `${goal.finish} finish`
  );

  tapFresh(
    device,
    (els) =>
      one(
        els.filter(
          (el) =>
            el.clickable &&
            el.enabled &&
            el.text === "Add to cart" &&
            /add .+ to cart/i.test(el.desc) &&
            !/protection|warranty/i.test(el.desc)
        ),
        "product Add to cart"
      ),
    "product Add to cart"
  );

  // 4. Read the order total from the labeled row, not the first dollar string.
  const cart = device.snapshot();
  const { amount: orderTotal, value: totalEl } = moneyBeside(cart.elements, "Order total");
  const line = one(
    cart.elements.filter((el) => resId(el) === "cart_item"),
    "cart line item"
  );
  if (!line.text.includes(goal.itemName) || !line.text.includes(goal.finish)) {
    throw new Error(`cart shows "${line.text}", expected ${goal.itemName} · ${goal.finish}`);
  }

  tapFresh(
    device,
    (els) =>
      one(
        els.filter((el) => el.clickable && el.enabled && /^place order$/i.test(el.text)),
        "Place order"
      ),
    "Place order"
  );

  // 5. Checkout keeps a loading overlay on screen for a few reads. Retry until it lifts.
  const done = waitForSettled(device);
  const code = one(
    done.elements.filter((el) => resId(el) === "confirm_code" || el.desc === "Order code"),
    "order code"
  ).text.trim();
  const paid = one(
    done.elements.filter((el) => resId(el) === "confirm_total" || el.desc === "Paid order total"),
    "paid total"
  );
  const paidTotal = parseMoney(paid.text);
  if (paidTotal !== orderTotal) {
    throw new Error(`paid ${paid.text} does not match cart ${totalEl.text}`);
  }

  return {
    item: goal.itemName,
    finish: goal.finish,
    orderTotal,
    orderCode: code,
  };
}
