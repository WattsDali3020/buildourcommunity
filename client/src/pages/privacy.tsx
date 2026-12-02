import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Shield, AlertTriangle } from "lucide-react";

// Legal Option 1 (minimal) Exact Text from legal/site_cleanup_legal_edits_20261202/privacy.md (sha 60e7fd7f).
// NOT APPROVED by Daniel or counsel. The Charter/Fact Hold sentences in that file are deliberately not used.
const sections = [
  {
    title: "What the map uses",
    body: "The county bars use public Census Bureau data about counties and census tracts, not data about you.",
  },
  {
    title: "If that changes",
    body: "Before we ask you for anything, we will update this page first and say what, why and for how long.",
  },
];

export default function Privacy() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 py-12">
        <div className="mx-auto max-w-3xl px-4">
          <div className="text-center mb-10">
            <div className="h-14 w-14 rounded-md bg-primary/10 flex items-center justify-center mx-auto mb-4">
              <Shield className="h-7 w-7 text-primary" />
            </div>
            <h1 className="text-3xl font-bold mb-3" data-testid="text-privacy-title">Privacy</h1>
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
                </CardContent>
              </Card>
            ))}
          </div>

          <p className="mt-8 text-center text-sm font-medium" data-testid="text-disclaimer">
            Educational. Proposed design, not live, not an offer.
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
