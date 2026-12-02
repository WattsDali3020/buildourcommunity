import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle } from "lucide-react";

// Legal option (b) clause R-1 from contracts_revenue.md (sha 0ac5f96b), used verbatim.
// R-1 is marked COUNSEL by Legal. NOT APPROVED by Daniel or counsel.
export default function RiskDisclosure() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1 py-12">
        <div className="mx-auto max-w-3xl px-4">
          <div className="text-center mb-10">
            <div className="h-14 w-14 rounded-md bg-destructive/10 flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="h-7 w-7 text-destructive" />
            </div>
            <h1 className="text-3xl font-bold mb-3" data-testid="text-risk-title">Risks of using this map</h1>
            <Badge variant="outline" data-testid="badge-draft-notice">
              <AlertTriangle className="h-3 w-3 mr-1" />
              Draft — pending review by legal counsel
            </Badge>
            <p className="text-sm text-muted-foreground mt-3" data-testid="text-date-line">
              Last reviewed: [date set at publication]
            </p>
          </div>

          <Card>
            <CardContent className="p-6">
              <p className="text-sm text-muted-foreground leading-relaxed" data-testid="text-risk-body">
                Model estimates can be wrong. Public data can be old, incomplete or mismatched to your area. Bars show how a county ranks against all US counties; they are not a count or dollar amount of demand. The map is not an appraisal, valuation, or advice. Nothing here is a promise of any result.
              </p>
            </CardContent>
          </Card>

          <p className="mt-8 text-center text-sm font-medium" data-testid="text-disclaimer">
            Educational. Proposed design, not live, not an offer.
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
