import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculateEstimate,
  prototypeRates,
  validateOfficialFares,
  validateProfiles,
  validateSnapshot,
  type CostDataResponse,
  type FareCatalog,
} from "../shared/fare-model.ts";
import { computeOperatingCosts, type CostBasis } from "../shared/operating-costs.ts";
import { validateResearchSettings } from "../shared/research.ts";

function recentDate(daysAgo = 0): string {
  return new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function makeBasis(overrides: Partial<CostBasis> = {}): CostBasis {
  const today = recentDate(0);
  return {
    location: "Kochi, Kerala",
    fuelPrice: 106,
    kmPerLitre: 25,
    efficiencySourceUrl: "https://example.com/efficiency",
    serviceCost: 2400,
    serviceIntervalKm: 4000,
    tyreSetCost: 4500,
    tyreLifeKm: 30000,
    annualInsurance: 6000,
    annualTax: 1200,
    annualKm: 36000,
    purchasePrice: 280000,
    residualValue: 80000,
    usefulLifeKm: 200000,
    monthlyDriverEarnings: 24000,
    monthlyKm: 3000,
    fareUnits: 1,
    evidence: {
      fuel: { sourceUrl: "https://example.com/fuel", effectiveDate: today, note: "IOCL Kochi retail price" },
      maintenance: { sourceUrl: "https://example.com/service", effectiveDate: today, note: "Authorized service schedule" },
      tyres: { sourceUrl: "https://example.com/tyres", effectiveDate: today, note: "3-tyre commercial set" },
      insuranceTax: { sourceUrl: "https://example.com/insurance", effectiveDate: today, note: "Annual third-party + Kerala tax" },
      depreciation: { sourceUrl: "https://example.com/vehicle", effectiveDate: today, note: "Straight-line over 200k km" },
      driverEarnings: { sourceUrl: "https://example.com/wages", effectiveDate: today, note: "Reviewed monthly target" },
    },
    ...overrides,
  };
}

describe("computeOperatingCosts", () => {
  it("computes all six per-km components and allocates by fareUnits", () => {
    const basis = makeBasis({ fareUnits: 20 });
    const result = computeOperatingCosts(basis);

    assert.equal(result.breakdown.fuel, 106 / 25 / 20);
    assert.equal(result.breakdown.maintenance, 2400 / 4000 / 20);
    assert.equal(result.breakdown.tyres, 4500 / 30000 / 20);
    assert.equal(result.breakdown.insuranceTax, 7200 / 36000 / 20);
    assert.equal(result.breakdown.depreciation, 200000 / 200000 / 20);
    assert.equal(result.breakdown.driverEarnings, 24000 / 3000 / 20);
    assert.ok(Math.abs(result.totalPerKm - (result.fuelPerKm + result.maintenancePerKm + result.otherPerKm)) < 1e-9);
  });

  it("rejects residual value exceeding purchase price and stale fuel evidence", () => {
    assert.throws(() => computeOperatingCosts(makeBasis({ residualValue: 300000 })), /Residual value/);

    const staleBasis = makeBasis();
    staleBasis.evidence.fuel.effectiveDate = recentDate(5);
    assert.throws(() => computeOperatingCosts(staleBasis, true), /48 hours/);
    assert.doesNotThrow(() => computeOperatingCosts(staleBasis, false));
  });
});

describe("fare-model validation and calculation", () => {
  const catalog: FareCatalog = {
    profiles: prototypeRates,
    official: [],
    modelStatus: "prototype",
    updatedAt: null,
  };

  it("falls back to prototype costRate when no verified snapshot exists", () => {
    const costs: CostDataResponse = { snapshot: null, status: "unconfigured" };
    const estimate = calculateEstimate("auto", 10, catalog, costs);

    assert.equal(estimate.operatingRate, prototypeRates.auto.costRate);
    assert.equal(estimate.total, Math.round(40 + 10 * (14.4 + 2)));
    assert.equal(estimate.costStatus, "unconfigured");
    assert.equal(estimate.operatingBreakdown, undefined);
  });

  it("uses verified six-component breakdown and marks stale fuel evidence", () => {
    const computed = computeOperatingCosts(makeBasis());
    const observedAt = new Date().toISOString();
    const snapshot = validateSnapshot({
      observedAt,
      location: "Kochi, Kerala",
      vehicles: {
        auto: {
          observedAt,
          fuelPerKm: computed.fuelPerKm,
          maintenancePerKm: computed.maintenancePerKm,
          otherPerKm: computed.otherPerKm,
          breakdown: computed.breakdown,
          basis: computed.basis,
          sourceUrls: computed.sourceUrls,
        },
      },
    });

    const estimate = calculateEstimate("auto", 10, catalog, { snapshot, status: "current" });
    assert.equal(estimate.costStatus, "current");
    assert.ok(estimate.operatingBreakdown);
    assert.ok(Math.abs(estimate.operatingBreakdown.fuel - computed.breakdown.fuel * 10) < 1e-9);
    assert.equal(estimate.total, Math.round(40 + 10 * (14.4 + computed.totalPerKm)));
  });

  it("rejects mismatched breakdown totals and invalid official fares", () => {
    const computed = computeOperatingCosts(makeBasis());
    const observedAt = new Date().toISOString();
    assert.throws(
      () =>
        validateSnapshot({
          observedAt,
          location: "Kochi, Kerala",
          vehicles: {
            auto: {
              observedAt,
              fuelPerKm: computed.fuelPerKm + 1,
              maintenancePerKm: computed.maintenancePerKm,
              otherPerKm: computed.otherPerKm,
              breakdown: computed.breakdown,
              sourceUrls: computed.sourceUrls,
            },
          },
        }),
      /Six-component breakdown/,
    );

    assert.throws(
      () =>
        validateOfficialFares([
          {
            vehicleId: "auto",
            minimumFare: 30,
            includedKm: 1.5,
            perKm: 15,
            effectiveFrom: "2025-02-30",
            sourceUrl: "https://mvd.kerala.gov.in/",
          },
        ]),
      /effective date/,
    );

    const validOfficial = validateOfficialFares([
      {
        vehicleId: "auto",
        minimumFare: 30,
        includedKm: 1.5,
        perKm: 15,
        effectiveFrom: "2025-05-01",
        sourceUrl: "https://mvd.kerala.gov.in/",
      },
    ]);
    assert.equal(validOfficial.length, 1);
    assert.deepEqual(validateProfiles(prototypeRates), prototypeRates);
  });
});

describe("validateResearchSettings", () => {
  it("enforces fareUnits === 1 for non-bus vehicles and HTTPS URLs", () => {
    assert.throws(
      () =>
        validateResearchSettings({
          enabled: true,
          location: "Thiruvananthapuram, Kerala",
          profiles: {
            auto: { fuel: "Petrol", kmPerLitre: 25, fareUnits: 2, sourceUrl: "https://example.com/spec" },
          },
        }),
      /one fare unit/,
    );

    const valid = validateResearchSettings({
      enabled: true,
      location: "Thiruvananthapuram, Kerala",
      profiles: {
        bus: { fuel: "Diesel", kmPerLitre: 4.5, fareUnits: 35, sourceUrl: "https://example.com/bus-spec" },
      },
    });
    assert.equal(valid.profiles.bus?.fareUnits, 35);
  });
});
