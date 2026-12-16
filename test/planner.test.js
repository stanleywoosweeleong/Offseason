import { test } from "node:test";
import assert from "node:assert/strict";
import { pbzMix, tankMix, planFromHarvest, planFromSpray, isoDate, rainRisk, DEFAULT_STAGES, productMeasure, readNumber, strengthAlarm, amountUnit, flowRate, farmerMix } from "../src/planner.js";

test("pbzMix reproduces the Wiangsamut 2022 recipe (750 ppm, 20 L, 25% WP → 60 g)", () => {
  const r = pbzMix({ ppm: 750, litres: 20, aiPercent: 25 });
  assert.equal(r.gramsAI, 15);
  assert.equal(r.gramsProduct, 60);
  assert.equal(r.status, "low");
});

test("pbzMix reproduces Kozai 2024 dose (1,000 ppm × 20 L = 20 g a.i.)", () => {
  const r = pbzMix({ ppm: 1000, litres: 20, aiPercent: 10 });
  assert.equal(r.gramsAI, 20);
  assert.equal(r.gramsProduct, 200);
  assert.equal(r.status, "ok");
});

test("pbzMix flags above-recommendation rates", () => {
  assert.equal(pbzMix({ ppm: 1816, litres: 7, aiPercent: 15 }).status, "high");
});

test("pbzMix rejects bad input", () => {
  assert.throws(() => pbzMix({ ppm: 0, litres: 20, aiPercent: 25 }));
  assert.throws(() => pbzMix({ ppm: 1000, litres: 20, aiPercent: 120 }));
});

test("planFromSpray matches Kozai 2024 anthesis (15 Aug → 15 Dec at max)", () => {
  const r = planFromSpray("2007-08-15");
  assert.equal(isoDate(r.anthesis.latest), "2007-12-15");
});

test("planFromHarvest and planFromSpray are inverse on typical values", () => {
  const plan = planFromHarvest("2027-06-15");
  const back = planFromSpray(plan.spray.typical);
  assert.equal(isoDate(back.harvest.typical), "2027-06-15");
  assert.ok(plan.spray.earliest < plan.spray.typical && plan.spray.typical < plan.spray.latest);
});

test("planFromHarvest gives a December spray window for a June harvest (consistent with Wiangsamut 2022)", () => {
  const { spray } = planFromHarvest("2023-06-10", DEFAULT_STAGES);
  // 5 Dec 2022 must sit inside the window
  assert.ok(isoDate(spray.earliest) <= "2022-12-05" && "2022-12-05" <= isoDate(spray.latest));
});

test("rainRisk", () => {
  assert.equal(rainRisk("2026-09-01", [8, 9]), true);
  assert.equal(rainRisk("2026-01-01", [8, 9]), false);
});

test("typical spray-to-harvest sits inside Tri et al. 2011 observed 191–212 days", () => {
  const { pbzToAnthesis: p, anthesisToHarvest: a } = DEFAULT_STAGES;
  const total = p.typ + a.typ;
  assert.ok(total >= 191 && total <= 212, `got ${total}`);
});

test("pbzMix reproduces Tri et al. 2011 (1,400 ppm × 20 L = 28 g a.i. = 280 g of 10% WP)", () => {
  const r = pbzMix({ ppm: 1400, litres: 20, aiPercent: 10 });
  assert.equal(r.gramsAI, 28);
  assert.equal(r.gramsProduct, 280);
});

test("cultivar presets are valid and Ri6 harvests sooner than Monthong", async () => {
  const { CULTIVAR_PRESETS } = await import("../src/planner.js");
  const spray = "2026-06-15";
  const h = (k) => planFromSpray(spray, { ...DEFAULT_STAGES, anthesisToHarvest: CULTIVAR_PRESETS[k].anthesisToHarvest }).harvest.typical;
  assert.equal(CULTIVAR_PRESETS.ri6.anthesisToHarvest.typ, 97);
  assert.ok(h("ri6") < h("monthong"));
});

test("Musang King preset is ~90 days and timeline includes the fruit-care window", async () => {
  const { CULTIVAR_PRESETS, buildTimeline } = await import("../src/planner.js");
  assert.equal(CULTIVAR_PRESETS.musangking.anthesisToHarvest.typ, 90);
  const tl = buildTimeline("2026-06-01");
  const fc = tl.find((t) => t.id === "fruitcare");
  const an = tl.find((t) => t.id === "anthesis");
  assert.equal((fc.date - an.date) / 86400000, 30);
});

test("Kho Qua Xanh preset reproduces book Table 5.2 (spray ≈31 Aug → harvest mid-Feb)", async () => {
  const { CULTIVAR_PRESETS } = await import("../src/planner.js");
  const stages = { ...DEFAULT_STAGES, pbzToAnthesis: { min: 60, typ: 69, max: 122 }, anthesisToHarvest: CULTIVAR_PRESETS.khoquaxanh.anthesisToHarvest };
  // Table 5.2: buds 19/09 at 19 days ⇒ spray ≈ 31/08; flowering 08/11 (69 days); harvest 14–16/02
  const r = planFromSpray("2000-08-31", stages);
  assert.equal(isoDate(r.anthesis.typical), "2000-11-08");
  assert.ok(isoDate(r.harvest.typical) >= "2001-02-13" && isoDate(r.harvest.typical) <= "2001-02-17", isoDate(r.harvest.typical));
});

test("timeline is in date order with bud-flush milestone before anthesis", async () => {
  const { buildTimeline } = await import("../src/planner.js");
  const dated = buildTimeline("2026-06-01").filter((t) => t.date);
  for (let i = 1; i < dated.length; i++) assert.ok(dated[i].date >= dated[i - 1].date, dated[i].id);
  assert.ok(dated.find((t) => t.id === "budflush"));
});

test("book protocol (Table 9.2) becomes dated tasks in order, with cultivar-specific rows", async () => {
  const { buildProtocol, CULTIVAR_PRESETS } = await import("../src/planner.js");
  const { PROTOCOL } = await import("../src/guide.js");
  const st = (k) => ({ ...DEFAULT_STAGES, anthesisToHarvest: CULTIVAR_PRESETS[k].anthesisToHarvest });
  const ri6 = buildProtocol("2026-08-24", PROTOCOL, st("ri6"));
  const mt = buildProtocol("2026-08-24", PROTOCOL, st("monthong"));
  const dated = ri6.filter((r) => r.start);
  for (let i = 1; i < dated.length; i++) assert.ok(dated[i].start >= dated[i - 1].start, dated[i].title);
  assert.ok(ri6.some((r) => r.early) && !ri6.some((r) => r.late));
  assert.ok(mt.some((r) => r.late) && !mt.some((r) => r.early));
  assert.equal(isoDate(ri6.find((r) => r.anchor === "spray" && r.from === 0).start), "2026-08-24");
});

test("tankMix: 16 L knapsack, 25% WP, 1,000 ppm → 64 g per tank", () => {
  const r = tankMix({ ppm: 1000, tankLitres: 16, aiPercent: 25, litresPerTree: 12, trees: 1 });
  assert.equal(r.productPerTank, 64);
  assert.equal(r.aiPerTank, 16);
  assert.equal(r.tanks, 1);
  assert.equal(r.leftoverLitres, 4);
});

test("tankMix: 50 trees × 12 L from 200 L drums of 10% product", () => {
  const r = tankMix({ ppm: 1000, tankLitres: 200, aiPercent: 10, litresPerTree: 12, trees: 50 });
  assert.equal(r.productPerTank, 2000); // 200 g a.i. = 2 kg of 10% product per drum
  assert.equal(r.totalLitres, 600);
  assert.equal(r.tanks, 3);
  assert.equal(r.leftoverLitres, 0);
  assert.equal(r.productTotal, 6000);
});

test("tankMix rejects a zero tank", () => {
  assert.throws(() => tankMix({ ppm: 1000, tankLitres: 0, aiPercent: 25, litresPerTree: 12 }));
});

test("rainInWindow flags a rainy month in the middle of the spray window, not just at its ends", async () => {
  const { rainInWindow } = await import("../src/planner.js");
  // Review repro: window 31 Jan → 10 Apr 2027 with only February marked rainy
  assert.equal(rainInWindow("2027-01-31", "2027-04-10", [1]), true);
  assert.equal(rainInWindow("2027-01-31", "2027-04-10", [5, 6]), false);
  assert.equal(rainInWindow("2027-11-20", "2028-01-05", [11]), true); // across a year end
  assert.equal(rainInWindow("2027-01-31", "2027-04-10", []), false);
});

test("dates: half-typed years are rejected instead of becoming 19xx", async () => {
  const { isoDate } = await import("../src/planner.js");
  assert.throws(() => isoDate("0002-03-01"), /complete date/);
  assert.throws(() => isoDate("0099-03-01"), /complete date/);
  assert.equal(isoDate("2027-03-01"), "2027-03-01");
});

test("tankMix keeps fractional tank sizes exact (1.5 L tank, 25% product, 1,000 ppm)", () => {
  const r = tankMix({ ppm: 1000, tankLitres: 1.5, aiPercent: 25, litresPerTree: 12, trees: 1 });
  assert.equal(r.productPerTank, 6); // 1.5 g a.i. in 1.5 L = 6 mL of 25%
  assert.equal(r.tanks, 8);
});

test("rainyMonthsInWindow names each rainy month with its year when a window crosses the new year", async () => {
  const { rainyMonthsInWindow } = await import("../src/planner.js");
  // Sarawak-style season Dec–Feb, spray window 20 Nov 2026 → 15 Jan 2027
  assert.deepEqual(rainyMonthsInWindow("2026-11-20", "2027-01-15", [11, 0, 1]), [{ year: 2026, month: 11 }, { year: 2027, month: 0 }]);
});

test("regions: presets are sensible and seasons can cross the year end", async () => {
  const { REGIONS, wetMonths, monthRuns } = await import("../src/regions.js");
  for (const r of REGIONS) {
    assert.equal(r.mm.length, 12, r.id);
    assert.ok(r.mm.every((v) => Number.isFinite(v) && v >= 0), r.id);
  }
  const by = (id) => REGIONS.find((r) => r.id === id);
  assert.deepEqual(monthRuns(wetMonths(by("my-sarawak"))), [[11, 1]]); // Dec–Feb, into the next year
  assert.deepEqual(monthRuns(wetMonths(by("my-pahang"))), [[9, 11]]); // Oct–Dec
  assert.deepEqual(monthRuns(wetMonths(by("vn-mekong"))), [[4, 9]]); // May–Oct
  assert.deepEqual(monthRuns([0, 1, 11]), [[11, 1]]);
  assert.deepEqual(monthRuns([]), []);
});

test("stage lengths shorter than 60 days from spray to flowering are rejected (buds would come before the spray)", async () => {
  const { planFromSpray } = await import("../src/planner.js");
  const short = { pbzToAnthesis: { min: 30, typ: 40, max: 50 }, anthesisToHarvest: { min: 120, typ: 124, max: 127 } };
  assert.throws(() => planFromSpray("2027-01-01", short), /at least 60 days/);
  const ok = { pbzToAnthesis: { min: 60, typ: 78, max: 122 }, anthesisToHarvest: { min: 120, typ: 124, max: 127 } };
  const r = planFromSpray("2027-01-01", ok);
  const buds = r.timeline.find((t) => t.id === "budflush");
  assert.ok(buds.date >= r.spray, "buds must not be placed before the spray date");
});

test("productMeasure: a liquid is measured in mL only when its label allows it", async () => {
  const { productMeasure } = await import("../src/planner.js");
  // 250 g/L and 25% w/v both carry 25 g of PBZ in 100 mL: 1,000 ppm in 20 L = 80 mL.
  const gl = productMeasure({ form: "sc", labelUnit: "gl", strength: 250 });
  assert.deepEqual([gl.aiPercent, gl.unit], [25, "mL"]);
  assert.equal(tankMix({ ppm: 1000, tankLitres: 20, aiPercent: gl.aiPercent, litresPerTree: 10 }).productPerTank, 80);
  assert.deepEqual(productMeasure({ form: "sc", labelUnit: "wv", strength: 25 }).unit, "mL");
  // % w/w (or a plain %) is by weight: weigh it in grams, unless the label also gives the density.
  const ww = productMeasure({ form: "sc", labelUnit: "ww", strength: 25 });
  assert.deepEqual([ww.aiPercent, ww.unit, ww.liquid], [25, "g", true]);
  const wwd = productMeasure({ form: "sc", labelUnit: "ww", strength: 25, density: 1.1 });
  assert.equal(wwd.unit, "mL");
  assert.ok(Math.abs(wwd.aiPercent - 27.5) < 1e-9);
  assert.equal(productMeasure({ form: "wp", strength: 15 }).unit, "g");
  // No guessing: a liquid with no label unit, no form, or an impossible density gives no answer.
  assert.throws(() => productMeasure({ form: "sc", strength: 25 }));
  assert.throws(() => productMeasure({ labelUnit: "gl", strength: 250 }));
  assert.throws(() => productMeasure({ form: "sc", labelUnit: "ww", strength: 25, density: 5 }));
  assert.throws(() => productMeasure({ form: "sc", labelUnit: "gl", strength: 1200 }));
});

test("readNumber: dot decimals, comma thousands, full-width digits; anything else is unreadable", () => {
  assert.equal(readNumber("2.5"), 2.5);
  assert.equal(readNumber("1,250"), 1250);
  assert.equal(readNumber("1,250.5"), 1250.5);
  assert.equal(readNumber("１６"), 16);
  assert.equal(readNumber(" 200 "), 200);
  assert.ok(Number.isNaN(readNumber("2,5")));
  assert.ok(Number.isNaN(readNumber("abc")));
  assert.ok(Number.isNaN(readNumber("")));
  assert.ok(Number.isNaN(readNumber("-3")));
});

test("strengthAlarm: nothing at or under 1,500 ppm; above it, how far over and the most product for 1,500", () => {
  assert.equal(strengthAlarm(1500, 600), null);
  const a = strengthAlarm(2000, 800);
  assert.equal(a.over, 500);
  assert.ok(Math.abs(a.pct - 33.33) < 0.01);
  assert.equal(a.maxPerTank, 600);
  assert.equal(a.survey, true); // above the 1,816 ppm survey mean (Pham et al. 2022)
  assert.equal(strengthAlarm(1700, 10).survey, false);
});

test("amountUnit and flowRate", () => {
  assert.equal(amountUnit("l", "sc"), "l");
  assert.equal(amountUnit(undefined, "wp"), "g");
  assert.equal(amountUnit(undefined, "sc"), "ml");
  assert.equal(amountUnit(undefined, undefined), "ml");
  assert.equal(flowRate(10, 30), 1 / 3);
  assert.equal(flowRate(10, 0), 0);
});

test("farmerMix by mL: 800 mL of a 25% w/v liquid in 100 L is 2,000 ppm, with a red alarm and 600 mL as the limit", () => {
  const measure = productMeasure({ form: "sc", labelUnit: "wv", strength: 25 });
  const r = farmerMix({ mode: "ml", tankLitres: 100, form: "sc", measure, amount: 800, unitPicked: "ml" });
  assert.equal(r.ppm, 2000);
  assert.equal(r.unit, "mL");
  assert.equal(r.perL, 8);
  assert.equal(r.aiPerTank, 200);
  assert.equal(r.status, "high");
  assert.equal(r.alarm.maxPerTank, 600);
  assert.equal(r.impossible, false);
});

test("farmerMix by mL: litres convert to mL; no ppm without a product or when the unit doesn't fit the label", () => {
  const liquid = productMeasure({ form: "sc", labelUnit: "gl", strength: 250 });
  assert.equal(farmerMix({ mode: "ml", tankLitres: 1000, form: "sc", measure: liquid, amount: 4, unitPicked: "l" }).ppm, 1000);
  const noProd = farmerMix({ mode: "ml", tankLitres: 16, form: "", measure: null, amount: 64, unitPicked: "ml" });
  assert.equal(noProd.why, "noprod");
  assert.equal(noProd.ppm, undefined);
  assert.equal(noProd.perTank, 64);
  const powder = productMeasure({ form: "wp", strength: 15 });
  assert.equal(farmerMix({ mode: "ml", tankLitres: 16, form: "wp", measure: powder, amount: 50, unitPicked: "ml" }).why, "unit");
  // With no unit picked, a powder is weighed in grams.
  const g = farmerMix({ mode: "ml", tankLitres: 16, form: "wp", measure: powder, amount: 128 });
  assert.equal(g.unit, "g");
  assert.equal(g.ppm, 1200);
  assert.equal(farmerMix({ mode: "ml", tankLitres: 16, form: "sc", measure: liquid })?.ppm, undefined);
});

test("farmerMix by ppm, orchard lines and the spray-gun test", () => {
  const measure = productMeasure({ form: "sc", labelUnit: "wv", strength: 25 });
  const r = farmerMix({ mode: "ppm", tankLitres: 200, form: "sc", measure, ppm: 1000, litresPerTree: 10, trees: 45, flowLitres: 10, flowSeconds: 30 });
  assert.equal(r.perTank, 800);
  assert.equal(r.status, "ok");
  assert.equal(r.alarm, null);
  assert.equal(r.prodPerTree, 40);
  assert.equal(r.aiPerTree, 10);
  assert.equal(r.treesPerTank, 20);
  assert.equal(r.tanks, 3);
  assert.equal(r.productTotal, 2400);
  assert.equal(r.leftoverLitres, 150);
  assert.equal(r.tankSec, 600);
  assert.equal(r.secPerTree, 30);
  // No litres per tree: worked out from the seconds one tree takes.
  const t = farmerMix({ mode: "ppm", tankLitres: 200, form: "sc", measure, ppm: 1000, flowLitres: 10, flowSeconds: 30, treeSeconds: 36 });
  assert.equal(t.lpt, 12);
  assert.equal(t.lptFromTest, true);
  assert.equal(farmerMix({ mode: "ppm", tankLitres: 200, form: "sc", measure: null, ppm: 1000 }), null);
});

test("farmerMix: more product than the water in the tank is impossible", () => {
  assert.equal(farmerMix({ mode: "ml", tankLitres: 16, form: "sc", amount: 20, unitPicked: "l" }).impossible, true);
  assert.equal(farmerMix({ mode: "ml", tankLitres: 16, form: "sc", amount: 200, unitPicked: "ml" }).impossible, false);
});
