import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function StateComplianceTable() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Legal structure under review</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground" data-testid="text-legal-structure-under-review">
          Educational. Proposed design, not live, not an offer. This is not a state-by-state approval, exemption, or compliance claim.
        </p>
      </CardContent>
    </Card>
  );
}
