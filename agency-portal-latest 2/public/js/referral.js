// Referral bonus maths shared by the admin console and the recruiter portal.

// Lifetime Referral Bonus chart (Oxymoron poster). Editable per agency in "Bonus rules".
export const DEFAULT_RULES = {
  minDays: 0, minHours: 0,
  individual: [{ min: 31500, bonus: 300 }, { min: 60000, bonus: 500 }, { min: 90000, bonus: 750 }, { min: 120000, bonus: 1000 }, { min: 180000, bonus: 1500 }],
  overall: [{ min: 45000, bonus: 100 }, { min: 90000, bonus: 250 }, { min: 300000, bonus: 2000 }, { min: 750000, bonus: 5500 }, { min: 1500000, bonus: 16000 }, { min: 3000000, bonus: 40000 }, { min: 6000000, bonus: 100000 }],
};
export const NO_RECRUITER = "NO RECRUITER";

export const rulesFrom = (rulesDoc, agency) => (rulesDoc && rulesDoc[agency]) || DEFAULT_RULES;
export const tier = (tiers, value) => [...(tiers || [])].sort((a, b) => a.min - b.min).reduce((t, x) => (Number(value) >= x.min ? x.bonus : t), 0);
export const slug = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "NONE";
export const payoutId = (agency, month, recruiter) => `${agency || "none"}_${month}_${slug(recruiter)}`;

/** Individual bonus one host's report earns for their recruiter. */
export function hostBonus(report, rules) {
  const qualified = (Number(report.days) || 0) >= rules.minDays && (Number(report.hours) || 0) >= rules.minHours;
  const auto = qualified ? tier(rules.individual, report.coins) : 0;
  const overridden = typeof report.referralOverride === "number";
  return { qualified, auto, overridden, bonus: overridden ? report.referralOverride : auto };
}

/** Overall bonus + total for one recruiter in one agency and month. */
export function recruiterTotals({ coins, individual, rules, payout }) {
  const autoOverall = tier(rules.overall, coins);
  const overall = typeof payout?.overallOverride === "number" ? payout.overallOverride : autoOverall;
  return { autoOverall, overall, total: individual + overall, released: payout?.status === "released" };
}
