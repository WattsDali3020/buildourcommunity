import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export function ROICalculator() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Help fund a project</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground">
          Educational. Proposed design, not live, not an offer.
        </p>
      </CardContent>
    </Card>
  );
}
