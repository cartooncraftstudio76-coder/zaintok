export const PRICING_PLANS = [
  { id: 'free', name: 'Free', price: 0, tagline: 'Try Zaintok on your first website', features: ['1 website', '10 crawls / month', '50 pages per crawl', 'SEO · GEO · AEO scores', 'Repair pack preview'] },
  { id: 'pro', name: 'Pro', price: 9, tagline: 'For growing websites that need regular fixes', features: ['5 websites', '100 crawls / month', 'Approval-based WordPress repair', 'Repaired HTML download', 'Repair history & rollback'], popular: true },
  { id: 'business', name: 'Business', price: 29, tagline: 'For agencies and multi-site owners', features: ['20 websites', '500 crawls / month', 'Everything in Pro', 'Priority repair workflow', 'Crawl reports history'] },
] as const
