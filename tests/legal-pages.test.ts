import { describe, expect, it } from "vitest";
import { LEGAL_EFFECTIVE_DATE, LEGAL_PAGES, legalPageFromSearch, type LegalPage } from "../src/legal-content";

const allText = (Object.values(LEGAL_PAGES) as LegalPage[])
  .map(p => [p.title, p.intro, ...p.sections.flatMap(s => [s.heading, ...s.body])].join("\n"))
  .join("\n");

describe("legal pages", () => {
  it("routes ?page=terms|privacy|refund and rejects anything else", () => {
    expect(legalPageFromSearch("?page=terms")).toBe("terms");
    expect(legalPageFromSearch("?page=privacy")).toBe("privacy");
    expect(legalPageFromSearch("?page=refund")).toBe("refund");
    expect(legalPageFromSearch("?page=admin")).toBeNull();
    expect(legalPageFromSearch("")).toBeNull();
  });

  it("names the seller honestly with effective date and no invented registration", () => {
    expect(allText).toContain("Muhammed Abid, trading as Zaintok");
    expect(allText).toContain("sole trader");
    expect(LEGAL_EFFECTIVE_DATE).toBe("12 December 2026");
    expect(allText).not.toMatch(/Ltd|LLC|Inc\.|registered in|company registration/i);
  });

  it("covers pricing, Paddle merchant of record, approval repairs and no guarantee", () => {
    expect(allText).toContain("$9/month");
    expect(allText).toContain("$29/month");
    expect(allText).toContain("merchant of record");
    expect(allText).toContain("never changes your website without your approval");
    expect(allText).toContain("does not guarantee Google rankings");
    expect(allText).toContain("only connect, verify and repair websites that you own");
    expect(allText).toContain("cancel at any time");
  });

  it("refund policy is 14-day first purchase, processed by Paddle", () => {
    const refund = LEGAL_PAGES.refund.sections.flatMap(s => s.body).join("\n");
    expect(refund).toContain("within 14 days");
    expect(refund).toContain("first time");
    expect(refund).toContain("processed by Paddle");
  });

  it("privacy covers KV, session cookie, Resend, Paddle payment data and deletion", () => {
    const privacy = LEGAL_PAGES.privacy.sections.flatMap(s => s.body).join("\n");
    expect(privacy).toContain("Cloudflare KV");
    expect(privacy).toContain("session cookie");
    expect(privacy).toContain("Resend");
    expect(privacy).toContain("never store your card number");
    expect(privacy).toContain("do not sell");
    expect(privacy).toContain("delete your account");
  });
});
