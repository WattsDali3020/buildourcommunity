import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Lock, Users, MapPin, Globe, Flag, CheckCircle, AlertCircle } from "lucide-react";

export interface Phase {
  id: string;
  phase: "county" | "state" | "national" | "international";
  phaseName: string;
  description: string;
  basePrice: number;
  currentPrice: number;
  priceMultiplier: number;
  tokenAllocation: number;
  tokensSold: number;
  maxTokensPerPerson: number;
  eligibilityCounty?: string;
  eligibilityState?: string;
  isActive: boolean;
  isCompleted: boolean;
  isLocked: boolean;
  userEligible: boolean;
  userTokensPurchased: number;
}

interface PhaseOfferingCardProps {
  phase: Phase;
  propertyName: string;
  onPurchase?: (phaseId: string, tokenCount: number) => void;
}

const phaseIcons = {
  county: MapPin,
  state: Flag,
  national: Users,
  international: Globe,
};

const phaseColors = {
  county: "bg-chart-3 text-white",
  state: "bg-chart-1 text-white",
  national: "bg-chart-4 text-white",
  international: "bg-chart-5 text-white",
};

export function PhaseOfferingCard({ phase }: PhaseOfferingCardProps) {
  const Icon = phaseIcons[phase.phase];
  const tokensRemaining = phase.tokenAllocation - phase.tokensSold;
  const percentSold = Math.round((phase.tokensSold / phase.tokenAllocation) * 100);

  const getStatusBadge = () => {
    if (phase.isCompleted) {
      return <Badge className="bg-muted text-muted-foreground">Completed</Badge>;
    }
    if (phase.isActive) {
      return <Badge className={phaseColors[phase.phase]}>Active Now</Badge>;
    }
    if (phase.isLocked) {
      return <Badge variant="outline">Upcoming</Badge>;
    }
    return null;
  };

  return (
    <Card className={`relative overflow-hidden ${phase.isActive ? "ring-2 ring-primary" : ""} ${phase.isLocked ? "opacity-75" : ""}`}>
      {phase.isLocked && (
        <div className="absolute inset-0 bg-background/50 backdrop-blur-sm z-10 flex items-center justify-center">
          <div className="text-center p-4">
            <Lock className="h-8 w-8 mx-auto mb-2 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Opens after previous phase</p>
          </div>
        </div>
      )}
      
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className={`h-10 w-10 rounded-full flex items-center justify-center ${phase.isActive ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-lg">{phase.phaseName}</CardTitle>
              <p className="text-sm text-muted-foreground">{phase.description}</p>
            </div>
          </div>
          {getStatusBadge()}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="p-3 rounded-md bg-muted/50">
          <p className="text-sm text-muted-foreground" data-testid={`text-phase-price-${phase.phase}`}>
            In the proposed design, this is a community-first phase. Educational. Proposed design, not live, not an offer. No token price is shown.
          </p>
        </div>

        <div>
          <div className="flex justify-between text-sm mb-2">
            <span>Phase Progress</span>
            <span className="font-medium">{phase.tokensSold.toLocaleString()} / {phase.tokenAllocation.toLocaleString()}</span>
          </div>
          <Progress value={percentSold} className="h-2" />
          <p className="text-xs text-muted-foreground mt-1">
            {tokensRemaining.toLocaleString()} tokens remaining
          </p>
        </div>

        {phase.eligibilityCounty && (
          <div className="flex items-center gap-2 text-sm p-2 rounded-md bg-muted/30">
            <MapPin className="h-4 w-4 text-muted-foreground" />
            <span>Restricted to {phase.eligibilityCounty} County, {phase.eligibilityState}</span>
          </div>
        )}
        {phase.eligibilityState && !phase.eligibilityCounty && (
          <div className="flex items-center gap-2 text-sm p-2 rounded-md bg-muted/30">
            <Flag className="h-4 w-4 text-muted-foreground" />
            <span>Restricted to {phase.eligibilityState} residents</span>
          </div>
        )}

        {phase.isActive && phase.userEligible && !phase.isCompleted && (
          <div className="space-y-3 pt-2 border-t">
            <p className="text-sm text-muted-foreground">
              Residents can help fund or back a proposed project. Educational. Proposed design, not live, not an offer.
            </p>
          </div>
        )}

        {phase.isActive && !phase.userEligible && !phase.isCompleted && (
          <div className="flex items-center gap-2 text-sm p-3 rounded-md bg-destructive/10 text-destructive">
            <AlertCircle className="h-4 w-4" />
            <span>You are not eligible for this phase based on your location</span>
          </div>
        )}

        {phase.isCompleted && (
          <div className="flex items-center gap-2 text-sm p-3 rounded-md bg-muted">
            <CheckCircle className="h-4 w-4 text-chart-3" />
            <span>This phase has completed. {phase.tokensSold.toLocaleString()} tokens sold.</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
