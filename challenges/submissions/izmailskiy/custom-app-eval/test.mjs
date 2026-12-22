// Base run, shifted-ref run, and trap checks. Exit 0 only if every check passes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeDevice, runAgent, StaleRefError, TapBlockedError } from "./solution.mjs";

const base = JSON.parse(readFileSync(new URL("./screens.json", import.meta.url), "utf8"));
const results = [];

function check(name, fn) {
  try {
    fn();
    results.push(`PASS ${name}`);
  } catch (err) {
    results.push(`FAIL ${name}: ${err.message}`);
  }
}

function byRes(screen, id) {
  return screen.elements.find((el) => el.res.endsWith(`:id/${id}`));
}

function refOf(snap, id) {
  const el = snap.elements.find((item) => item.res.endsWith(`:id/${id}`));
  assert.ok(el, `missing :id/${id} on ${snap.screen}`);
  return el.ref;
}

function insertAt(screen, index, element) {
  screen.elements.splice(index, 0, element);
}

function renumberAll(fixture) {
  for (const screen of fixture.screens) {
    screen.elements.forEach((el, i) => {
      el.ref = `e${i}`;
    });
  }
}

function replaceItemName(fixture, from, to) {
  for (const screen of fixture.screens) {
    for (const el of screen.elements) {
      if (typeof el.text === "string") el.text = el.text.split(from).join(to);
      if (typeof el.desc === "string") el.desc = el.desc.split(from).join(to);
    }
  }
}

function replaceAllText(fixture, from, to) {
  for (const screen of fixture.screens) {
    for (const el of screen.elements) {
      if (typeof el.text === "string") el.text = el.text.split(from).join(to);
    }
  }
}

// ---------- traps actually bite ----------

check("overlay: Next is intercepted while the Plus sheet is open", () => {
  const device = makeDevice(base);
  const snap = device.snapshot();
  assert.throws(() => device.tap(refOf(snap, "catalog_next"), snap.version), TapBlockedError);
});

check("stale ref: a catalog Next ref cached under the sheet fails after dismiss", () => {
  const device = makeDevice(base);
  const before = device.snapshot();
  const cachedNext = refOf(before, "catalog_next");
  device.tap(refOf(before, "plus_sheet_dismiss"), before.version);
  assert.throws(() => device.tap(cachedNext, before.version), StaleRefError);
  const after = device.snapshot();
  assert.notEqual(refOf(after, "catalog_next"), cachedNext);
});

check("duplicate label: the first enabled Add to cart is the warranty, a wrong turn", () => {
  const device = makeDevice(base);
  let snap = device.snapshot();
  device.tap(refOf(snap, "plus_sheet_dismiss"), snap.version);
  snap = device.snapshot();
  device.tap(refOf(snap, "catalog_next"), snap.version);
  snap = device.snapshot();
  device.tap(refOf(snap, "product_view"), snap.version);
  snap = device.snapshot();
  const firstEnabledAdd = snap.elements.find(
    (el) => el.text === "Add to cart" && el.clickable && el.enabled
  );
  assert.match(firstEnabledAdd.desc, /protection/i);
  assert.throws(() => device.tap(firstEnabledAdd.ref, snap.version), /wrong turn/);
});

check("disabled control: Walnut cannot be tapped", () => {
  const device = makeDevice(base);
  let snap = device.snapshot();
  device.tap(refOf(snap, "plus_sheet_dismiss"), snap.version);
  snap = device.snapshot();
  device.tap(refOf(snap, "catalog_next"), snap.version);
  snap = device.snapshot();
  device.tap(refOf(snap, "product_view"), snap.version);
  snap = device.snapshot();
  const walnut = snap.elements.find((el) => el.text === "Walnut");
  assert.equal(walnut.enabled, false);
  assert.throws(() => device.tap(walnut.ref, snap.version), TapBlockedError);
});

check("stale ref: Add to cart ref from before Oak is stale after the finish chip appears", () => {
  const device = makeDevice(base);
  let snap = device.snapshot();
  device.tap(refOf(snap, "plus_sheet_dismiss"), snap.version);
  snap = device.snapshot();
  device.tap(refOf(snap, "catalog_next"), snap.version);
  snap = device.snapshot();
  device.tap(refOf(snap, "product_view"), snap.version);
  snap = device.snapshot();
  const cachedAdd = refOf(snap, "add_product");
  device.tap(refOf(snap, "finish_oak"), snap.version);
  assert.throws(() => device.tap(cachedAdd, snap.version), StaleRefError);
  const after = device.snapshot();
  assert.notEqual(refOf(after, "add_product"), cachedAdd);
  assert.equal(after.elements.find((el) => el.res.endsWith(":id/add_product")).enabled, true);
});

check("scroll: Harbor Desk Lamp is absent on page 1 and present after Next", () => {
  const page1 = base.screens.find((s) => s.name === "catalog_with_plus_sheet");
  const page2 = base.screens.find((s) => s.name === "catalog_page_2");
  assert.equal(
    page1.elements.some((el) => el.text === "Harbor Desk Lamp"),
    false
  );
  assert.equal(
    page2.elements.some((el) => el.text === "Harbor Desk Lamp"),
    true
  );
});

check("timing: Place order keeps a loading overlay on the next two snapshots", () => {
  const device = makeDevice(base, { loadingReads: 2 });
  const out = runAgent(device);
  assert.equal(out.orderCode, "NL-4419");
  const loading = device.transitions.filter((name) => name === "checkout_confirmed");
  assert.equal(loading.length, 1);
});

// ---------- run 1: base fixture ----------

check("base run buys Oak Harbor Desk Lamp and reads $72.00 / NL-4419", () => {
  const device = makeDevice(base);
  assert.deepEqual(runAgent(device), {
    item: "Harbor Desk Lamp",
    finish: "Oak",
    orderTotal: 72,
    orderCode: "NL-4419",
  });
  assert.deepEqual(device.transitions, [
    "catalog_with_plus_sheet",
    "catalog_with_plus_sheet:sheet_closed",
    "catalog_page_2",
    "pdp",
    "pdp:finish_oak",
    "cart",
    "checkout_confirmed",
  ]);
});

// ---------- run 2: shifted refs and new values ----------

const shifted = structuredClone(base);
const screen = (name) => shifted.screens.find((item) => item.name === name);
const P = "com.example.northloom:id/";

insertAt(screen("catalog_with_plus_sheet"), 4, {
  text: "Free shipping over $50",
  desc: "Store banner",
  res: `${P}store_banner`,
  bounds: [48, 200, 1032, 260],
  clickable: false,
  enabled: true,
});
insertAt(screen("catalog_page_2"), 1, {
  text: "Page 2 of 2",
  desc: "Pagination caption",
  res: `${P}page_caption`,
  bounds: [48, 210, 400, 250],
  clickable: false,
  enabled: true,
});
insertAt(screen("pdp"), 1, {
  text: "Ships in 2 days",
  desc: "Fulfillment note",
  res: `${P}ship_note`,
  bounds: [48, 230, 1032, 280],
  clickable: false,
  enabled: true,
});
insertAt(screen("cart"), 1, {
  text: "Saved for later (3)",
  desc: "Saved count banner",
  res: `${P}saved_banner`,
  bounds: [48, 210, 1032, 270],
  clickable: false,
  enabled: true,
});
insertAt(screen("checkout_confirmed"), 1, {
  text: "Thanks for shopping Northloom",
  desc: "Thanks banner",
  res: `${P}thanks_banner`,
  bounds: [48, 270, 1032, 320],
  clickable: false,
  enabled: true,
});

replaceItemName(shifted, "Harbor Desk Lamp", "Grove Floor Lamp");
replaceAllText(shifted, "$64.00", "$81.00");
replaceAllText(shifted, "$89.00", "$110.00");
replaceAllText(shifted, "$25.00", "$29.00");
replaceAllText(shifted, "$8.00", "$9.00");
replaceAllText(shifted, "$72.00", "$90.00");
byRes(screen("checkout_confirmed"), "confirm_code").text = "NL-8801";

renumberAll(shifted);

check("shifted run: product Add to cart ref moved after the extra banner", () => {
  const baseAdd = byRes(base.screens.find((s) => s.name === "pdp"), "add_product").ref;
  const shiftedAdd = byRes(screen("pdp"), "add_product").ref;
  assert.notEqual(shiftedAdd, baseAdd);
});

check("shifted run buys Grove Floor Lamp and reads $90.00 / NL-8801", () => {
  const device = makeDevice(shifted, { loadingReads: 3 });
  assert.deepEqual(runAgent(device, { itemName: "Grove Floor Lamp", finish: "Oak" }), {
    item: "Grove Floor Lamp",
    finish: "Oak",
    orderTotal: 90,
    orderCode: "NL-8801",
  });
  assert.equal(device.transitions.at(-1), "checkout_confirmed");
});

check("price parsing: the agent does not return the crossed-out $110.00 list price", () => {
  const device = makeDevice(shifted);
  const out = runAgent(device, { itemName: "Grove Floor Lamp", finish: "Oak" });
  assert.equal(out.orderTotal, 90);
  assert.notEqual(out.orderTotal, 110);
  assert.notEqual(out.orderTotal, 29);
});

console.log(results.join("\n"));
const failed = results.filter((row) => row.startsWith("FAIL")).length;
console.log(failed ? `${failed} check(s) failed` : `All ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
