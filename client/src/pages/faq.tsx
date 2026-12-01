import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Link } from "wouter";
import {
  HelpCircle,
  DollarSign,
  Vote,
  Shield,
  Building2,
  Wallet,
  FileText,
  Scale,
  RefreshCw,
  Users,
  ArrowRight,
  Mail,
} from "lucide-react";

interface FAQItem {
  question: string;
  answer: string;
}

interface FAQCategory {
  title: string;
  icon: React.ReactNode;
  items: FAQItem[];
}

const faqCategories: FAQCategory[] = [
  {
    title: "Getting Started",
    icon: <Building2 className="h-5 w-5" />,
    items: [
      {
        question: "What is RevitaHub?",
        answer: "Build Our Community is a proposed platform where residents choose what gets built and can help fund or back neighboring-community projects. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "How do I get started?",
        answer: "You can explore proposed projects, vote on what gets built, and help fund or back a project if you choose. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "What types of properties can I help fund?",
        answer: "Proposed projects may include vacant land, historic buildings, shops, homes, and mixed-use places. Each place would go through a nomination and community review. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "Do I need cryptocurrency experience?",
        answer: "No! While RevitaHub uses blockchain technology, we've designed the platform to be accessible to everyone. You can pay with credit/debit card via Stripe or with cryptocurrency. Your tokens are stored securely, and you can participate in governance voting through our simple web interface.",
      },
    ],
  },
  {
    title: "Helping fund a project",
    icon: <DollarSign className="h-5 w-5" />,
    items: [
      {
        question: "How can residents take part?",
        answer: "The proposed design lets county residents help fund or back a project first, then a wider group. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "How do the community-first phases work?",
        answer: "The proposed design starts with county residents, then may widen to state, national, and a broader group. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "Why would participation be limited per person?",
        answer: "The proposed design aims to give more residents a chance to take part, starting with people who live in the county. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "Are returns or dividends offered?",
        answer: "No. This site is educational. Proposed design, not live, not an offer. It does not promise returns, dividends, or a price.",
      },
      {
        question: "What payment methods are accepted?",
        answer: "We accept: Credit/debit cards via Stripe (Visa, Mastercard, American Express), USDC cryptocurrency, and other major cryptocurrencies through our wallet integration. All payments are converted to USDC for the escrow.",
      },
    ],
  },
  {
    title: "Voting & Governance",
    icon: <Vote className="h-5 w-5" />,
    items: [
      {
        question: "How does voting work?",
        answer: "Token holders vote on property decisions through our DAO governance system. Each token gives you voting power, but the power is weighted by when you purchased: County Phase buyers get 1.5x voting power, State Phase 1.25x, National 1.0x, and International 0.75x. This ensures local community voices are prioritized.",
      },
      {
        question: "What decisions can I vote on?",
        answer: "Token holders vote on: property development plans (housing vs. commercial vs. green space), contractor selection, community benefit allocations, community benefit choices, property sale decisions, and major operational changes. All votes are recorded on-chain for transparency.",
      },
      {
        question: "How long do voting periods last?",
        answer: "Standard proposals have a 7-day voting period. Emergency proposals may have shorter windows. You'll receive email notifications when new proposals are created and reminders before voting ends.",
      },
      {
        question: "Can I create proposals?",
        answer: "Yes! Any token holder can create proposals for their properties. Proposals require a description of the change, expected costs/benefits, and an implementation timeline. Other token holders then vote to approve or reject.",
      },
      {
        question: "What happens if I don't vote?",
        answer: "Your tokens still count toward quorum requirements, but abstaining means your voice isn't heard on that decision. We encourage active participation - it's your property and your community!",
      },
    ],
  },
  {
    title: "If a project does not go forward",
    icon: <Shield className="h-5 w-5" />,
    items: [
      {
        question: "What if a property doesn't reach its funding goal?",
        answer: "The proposed design includes a way to request a refund if a project does not go forward. Educational. Proposed design, not live, not an offer. This is not a promise of a return.",
      },
      {
        question: "Is there a guaranteed return or APR?",
        answer: "No. Public pages on this site do not promise a return, APR, or dividend. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "Can I leave a project early?",
        answer: "The proposed design may allow moving a holding to another resident or project. Educational. Proposed design, not live, not an offer. This is not a promise that a holding can be sold or recovered at a set price.",
      },
      {
        question: "What happens if the platform shuts down?",
        answer: "All property tokens and ownership records are stored on the blockchain, not on our servers. The smart contracts are designed to operate independently. Even if RevitaHub ceased operations, you would retain ownership and governance rights through direct blockchain interaction.",
      },
      {
        question: "Are my funds insured?",
        answer: "This is a proposed design, not a live product, and it is not a guaranteed or insured return. Educational. Proposed design, not live, not an offer.",
      },
    ],
  },
  {
    title: "Legal & Compliance",
    icon: <Scale className="h-5 w-5" />,
    items: [
      {
        question: "Is this legal?",
        answer: "Any live offering would have to follow the law. This page is educational and is not an offer. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "Why do I need to verify my identity (KYC)?",
        answer: "Identity checks may be required before someone can take part. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "Are the tokens securities?",
        answer: "How any live offering would be classified is a legal question for counsel. This page is educational and is not an offer.",
      },
      {
        question: "What tax documentation will I receive?",
        answer: "Tax paperwork for any future live product would depend on the legal structure counsel sets. Educational. Proposed design, not live, not an offer.",
      },
      {
        question: "Can people outside the county take part?",
        answer: "The proposed design starts with county residents and may later widen. Educational. Proposed design, not live, not an offer.",
      },
    ],
  },
  {
    title: "Technical Questions",
    icon: <Wallet className="h-5 w-5" />,
    items: [
      {
        question: "Which blockchain does RevitaHub use?",
        answer: "RevitaHub is deployed on Base, an Ethereum Layer 2 network backed by Coinbase. This provides low transaction costs, fast confirmations, and strong security while maintaining compatibility with Ethereum wallets and tools.",
      },
      {
        question: "What wallets are supported?",
        answer: "We support all major Ethereum-compatible wallets including: MetaMask, Coinbase Wallet, WalletConnect-compatible wallets, Rainbow Wallet, and hardware wallets like Ledger and Trezor.",
      },
      {
        question: "How does Chainlink integration work?",
        answer: "Chainlink provides critical infrastructure: Price Feeds for property valuations, Proof of Reserve for asset verification, Automation for reporting, and CCIP for cross-chain functionality. This creates a trustless bridge between real-world assets and blockchain tokens.",
      },
      {
        question: "What happens if I lose access to my wallet?",
        answer: "Your tokens are tied to your wallet address on the blockchain. If you lose access, you should use your wallet's recovery phrase. We cannot recover tokens for you, but you can contact support to update your KYC information if you create a new wallet.",
      },
      {
        question: "Are the smart contracts audited?",
        answer: "Yes, all RevitaHub smart contracts undergo security audits by reputable third-party firms before deployment. Audit reports are publicly available in our documentation.",
      },
    ],
  },
];

export default function FAQ() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <div className="bg-muted/30 py-16">
          <div className="mx-auto max-w-4xl px-4 text-center">
            <HelpCircle className="h-12 w-12 text-primary mx-auto mb-4" />
            <h1 className="text-4xl font-bold mb-4" data-testid="faq-title">
              Frequently Asked Questions
            </h1>
            <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
              Questions about the proposed design. Educational. Proposed design, not live, not an offer.
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-4xl px-4 py-12">
          <div className="flex flex-wrap gap-2 mb-8">
            {faqCategories.map((category) => (
              <a
                key={category.title}
                href={`#${category.title.toLowerCase().replace(/\s+/g, "-")}`}
                className="inline-flex"
                data-testid={`link-faq-category-${category.title.toLowerCase().replace(/\s+/g, "-")}`}
              >
                <Badge variant="outline" className="hover-elevate cursor-pointer">
                  {category.icon}
                  <span className="ml-2">{category.title}</span>
                </Badge>
              </a>
            ))}
          </div>

          {faqCategories.map((category) => (
            <div
              key={category.title}
              id={category.title.toLowerCase().replace(/\s+/g, "-")}
              className="mb-12 scroll-mt-24"
            >
              <div className="flex items-center gap-3 mb-6">
                <div className="h-10 w-10 rounded-md bg-primary/10 flex items-center justify-center text-primary">
                  {category.icon}
                </div>
                <h2 className="text-2xl font-semibold">{category.title}</h2>
              </div>

              <Accordion type="single" collapsible className="w-full">
                {category.items.map((item, idx) => (
                  <AccordionItem
                    key={idx}
                    value={`${category.title}-${idx}`}
                    data-testid={`faq-item-${category.title.toLowerCase().replace(/\s+/g, "-")}-${idx}`}
                  >
                    <AccordionTrigger className="text-left">
                      {item.question}
                    </AccordionTrigger>
                    <AccordionContent className="text-muted-foreground">
                      {item.answer}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </div>
          ))}

          <Card className="bg-primary/5 border-primary/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Mail className="h-5 w-5 text-primary" />
                Still Have Questions?
              </CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground mb-4">
                Can't find the answer you're looking for? Our team is here to help.
              </p>
              <div className="flex flex-wrap gap-4">
                <Button asChild data-testid="button-faq-contact-support">
                  <a href="mailto:DEmery@buildourcommunity.co" data-testid="link-faq-email-support">
                    Contact Support
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </a>
                </Button>
                <Link href="/litepaper">
                  <Button variant="outline" data-testid="button-faq-read-litepaper">
                    <FileText className="mr-2 h-4 w-4" />
                    Read the Litepaper
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}
