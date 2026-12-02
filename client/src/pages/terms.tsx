import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { FileText, AlertTriangle } from "lucide-react";

// Legal Option 1 (minimal) Exact Text from legal/site_cleanup_legal_edits_20261202/terms.md (sha 8e7f97fd).
// NOT APPROVED by Daniel or counsel.
// The "What this site is not" section (Nothing here is for sale. This site does not take money.) is
// intentionally NOT included: POST /api/purchases, the Stripe webhook and the purchase modal are still
// reachable on this branch, so the sentence is unverified. See the PR body.
const sections = [
  {
    title: "What this site is",
    body: "Build Our Community publishes an educational county map and research pages. The map shows model estimates that compare a county with all US counties. It is not an appraisal, a valuation, or advice.",
    disclaimer: true,
  },
  {
    title: "Using the site",
    body: "You may use the free map and read our pages.",
    disclaimer: false,
  },
];

export default function Terms() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 py-12">
        <div className="mx-auto max-w-3xl px-4">
          <div className="text-center mb-10">
            <div className="h-14 w-14 rounded-md bg-primary/10 flex items-center justify-center mx-auto mb-4">
              <FileText className="h-7 w-7 text-primary" />
            </div>
            <h1 className="text-3xl font-bold mb-3" data-testid="text-terms-title">Terms of use</h1>
            <Badge variant="outline" className="mb-4" data-testid="badge-draft-notice">
              <AlertTriangle className="h-3 w-3 mr-1" />
              Draft — pending review by legal counsel
            </Badge>
            <p className="text-sm text-muted-foreground" data-testid="text-date-line">
              Last reviewed: [date set at publication]
            </p>
          </div>

          <div className="space-y-8">
            {sections.map((section) => (
              <Card key={section.title} data-testid={`section-${section.title.toLowerCase().replace(/\s+/g, "-")}`}>
                <CardContent className="p-6">
                  <h2 className="text-xl font-semibold mb-3">{section.title}</h2>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {section.body}
                  </p>
                  {section.disclaimer && (
                    <p className="text-sm text-muted-foreground leading-relaxed mt-3">
                      <strong className="text-foreground" data-testid="text-disclaimer">
                        Educational. Proposed design, not live, not an offer.
                      </strong>
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
