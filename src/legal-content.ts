export type LegalPageId = 'terms' | 'privacy' | 'refund'

export const LEGAL_EFFECTIVE_DATE = '12 December 2026'
export const LEGAL_SELLER = 'Muhammed Abid, trading as Zaintok'

export interface LegalSection { heading: string; body: string[] }
export interface LegalPage { id: LegalPageId; title: string; intro: string; sections: LegalSection[] }

export const LEGAL_PAGES: Record<LegalPageId, LegalPage> = {
  terms: {
    id: 'terms',
    title: 'Terms of Service',
    intro: `These terms govern your use of Zaintok, an AI SEO audit and auto-repair tool provided by ${LEGAL_SELLER} (an individual / sole trader). By creating an account or using Zaintok, you agree to these terms.`,
    sections: [
      { heading: '1. The service', body: [
        'Zaintok crawls websites and reports technical SEO findings and SEO, GEO (generative engine optimization) and AEO (answer engine optimization) readiness scores. It generates repair packs (for example structured data, social tags and llms.txt) and, for supported platforms, can apply approved repairs such as WordPress title and description changes, or provide repaired HTML files for you to deploy.',
        'Features may change as the product develops. We will not remove a paid feature you are actively using without reasonable notice.',
      ]},
      { heading: '2. Plans and pricing', body: [
        'Zaintok offers a Free plan ($0/month, 1 website, 10 crawls per month), a Pro plan ($9/month, 5 websites, 100 crawls per month) and a Business plan ($29/month, 20 websites, 500 crawls per month). Prices are in US dollars.',
        'Paid plans are monthly subscriptions that renew automatically until cancelled. You can cancel at any time from the billing portal; cancellation takes effect at the end of the current paid period, and you keep access until then.',
      ]},
      { heading: '3. Payments — Paddle is the merchant of record', body: [
        'Payments are processed by Paddle, which acts as the merchant of record for Zaintok subscriptions. This means Paddle is the legal seller for the transaction: Paddle handles checkout, payment processing, sales tax / VAT calculation and collection, invoices and receipts. Your payment contract for the purchase is with Paddle, and Paddle\'s buyer terms also apply.',
        'We never see or store your full card details. Refunds, when approved under our Refund Policy, are processed by Paddle back to your original payment method.',
      ]},
      { heading: '4. Approval-based repairs', body: [
        'Zaintok never changes your website without your approval. Repairs follow an audit → preview → approval → repair → verify flow: you review the exact proposed change and approve it before anything is applied. Applied repairs keep a backup and are read back to verify the result, and a rollback preview is available from repair history.',
        'You are responsible for reviewing previews before approving them and for keeping your own backups of your website. For downloaded repaired HTML files, deploying them to your hosting is your step.',
      ]},
      { heading: '5. No ranking or AI citation guarantee', body: [
        'SEO, GEO and AEO scores are transparent readiness signals based on crawl evidence. They help you find and fix real issues, but Zaintok does not guarantee Google rankings, traffic, rich results, or inclusion/citation in AI search answers. Search engines and AI systems make their own decisions.',
        'Zaintok does not invent facts about your business. Where your own information is needed (for example author names, dates, contact details or FAQ answers), Zaintok leaves a clear TODO or draft for your approval instead of fabricating content.',
      ]},
      { heading: '6. Your websites and acceptable use', body: [
        'You may only connect, verify and repair websites that you own or are authorized to manage. Ownership verification is required before repair actions are available for a website.',
        'You agree not to misuse Zaintok: no attempting to access other users\' accounts or websites, no abusing crawl or API limits, no using the service to attack, overload or scrape websites you do not own, and no unlawful use. We may suspend accounts that break these rules.',
        'You are responsible for keeping your account password and any website plugin secrets private. Do not share them with anyone, including us — we will never ask for them.',
      ]},
      { heading: '7. Availability and liability', body: [
        'Zaintok is provided "as is". We work to keep it available and accurate, but we do not promise uninterrupted service or error-free audits. Crawl results depend on what your hosting returns to our crawler at that moment.',
        'To the maximum extent permitted by law, our total liability arising from the service is limited to the amount you paid for Zaintok in the 12 months before the claim. Nothing in these terms limits liability that cannot legally be limited, or your statutory consumer rights.',
      ]},
      { heading: '8. Changes and contact', body: [
        'We may update these terms as the product or the law changes. Material changes will be announced on this website, and the effective date below will be updated. Continuing to use Zaintok after a change means you accept the updated terms.',
        'Questions about these terms: contact us through the Zaintok website. For billing questions, you can also use the contact details on your Paddle invoice or receipt.',
      ]},
    ],
  },
  privacy: {
    id: 'privacy',
    title: 'Privacy Policy',
    intro: `This policy explains what data Zaintok collects and why. Zaintok is provided by ${LEGAL_SELLER} (an individual / sole trader). We collect the minimum data needed to run the tool, and we do not sell your data.`,
    sections: [
      { heading: '1. Data we collect', body: [
        'Account data: your name, email address and a securely hashed password (we never store your plain password).',
        'Website data: the website URLs you add, ownership verification tokens, crawl results and scores, repair previews, approvals, repair history and backups of changed metadata.',
        'Usage data: plan, crawl counts per month, and basic technical logs needed to operate and secure the service.',
      ]},
      { heading: '2. How we use it', body: [
        'To provide the service: sign-in, crawling, scoring, repair previews and approved repairs, repair history, plan limits and support.',
        'To send account emails such as email verification and password reset, when email sending is configured. These are sent through Resend, our email delivery provider, which processes your email address only to deliver those messages.',
        'We do not sell your personal data, and we do not use your website content to train public AI models.',
      ]},
      { heading: '3. Payments', body: [
        'Payments are handled by Paddle as merchant of record. Paddle collects and processes your payment details, billing address and tax information under its own privacy policy. We receive only subscription status information (for example plan, customer and subscription identifiers) needed to activate your plan. We never store your card number.',
      ]},
      { heading: '4. Storage and cookies', body: [
        'Account, website, crawl-history and repair data is stored in Cloudflare KV (key-value storage) as part of our Cloudflare-hosted infrastructure.',
        'Zaintok uses a single essential session cookie to keep you signed in. We do not use advertising or cross-site tracking cookies.',
      ]},
      { heading: '5. Security', body: [
        'Passwords are hashed with PBKDF2; session and verification tokens are stored only as hashes; website plugin connections use per-website signed secrets; repairs require your explicit approval of an exact preview. No system is perfectly secure, but we design for least access: you can only see and repair your own verified websites.',
      ]},
      { heading: '6. Your rights and deletion', body: [
        'You can ask us to access, correct or delete your account data at any time by contacting us through the Zaintok website. On a verified deletion request we will delete your account, websites, crawl history and repair records, except records we must keep for legal or tax reasons (Paddle keeps its own transaction records as merchant of record).',
        'Removing a website from your account deletes its record from your workspace. Cancelling a paid plan stops future billing; it does not by itself delete your account.',
      ]},
      { heading: '7. Changes and contact', body: [
        'We may update this policy as the product changes; the effective date below will be updated and material changes announced on this website.',
        'Privacy questions or requests: contact us through the Zaintok website.',
      ]},
    ],
  },
  refund: {
    id: 'refund',
    title: 'Refund Policy',
    intro: 'We want Zaintok to actually be used and to work as described. This policy explains when refunds are available for paid plans (Pro $9/month and Business $29/month). The Free plan costs nothing, so no refund applies to it.',
    sections: [
      { heading: '1. 14-day money-back guarantee', body: [
        'If you buy a paid plan for the first time and Zaintok does not work as described for your website, contact us within 14 days of the purchase and we will refund that first payment in full.',
        'Examples of "does not work as described" include: the crawl or repair features you paid for do not function for your verified website, and we cannot fix the problem within a reasonable time.',
      ]},
      { heading: '2. What is not refundable', body: [
        'Renewal payments after the first purchase, where the service was available and working, are generally not refundable — instead, cancel anytime from the billing portal and you keep access until the end of the paid period with no further charges.',
        'Refunds are not available because rankings, traffic or AI citations did not change: as stated in our Terms of Service, Zaintok provides readiness scores and approved repairs, and does not guarantee search or AI outcomes.',
        'This policy does not limit any refund rights you have under applicable consumer law, and Paddle\'s buyer terms may also provide additional rights.',
      ]},
      { heading: '3. How to request a refund', body: [
        'Contact support through the Zaintok website within the 14-day window, using the email address on your account, and briefly describe what did not work. You can also contact Paddle using the details on your invoice or receipt.',
        'Approved refunds are processed by Paddle, our merchant of record, back to your original payment method. Timing depends on Paddle and your bank or card provider. When a subscription is refunded, the paid plan ends.',
      ]},
      { heading: '4. Cancellation', body: [
        'You can cancel your subscription at any time from the billing portal in your account. Cancellation stops future renewals; your plan stays active until the end of the period you already paid for. There are no cancellation fees.',
      ]},
    ],
  },
}

export function legalPageFromSearch(search: string): LegalPageId | null {
  try {
    const page = new URLSearchParams(search).get('page')
    return page === 'terms' || page === 'privacy' || page === 'refund' ? page : null
  } catch { return null }
}

