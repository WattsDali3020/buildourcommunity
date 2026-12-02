import { useQuery } from "@tanstack/react-query";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import {
  DollarSign,
  TrendingUp,
  Lock,
  Calendar,
  Building2,
  Users,
  Activity,
  ArrowUpRight,
  Clock,
  Shield,
  BarChart3,
  Heart,
} from "lucide-react";
import { Link } from "wouter";
import type { Property } from "@shared/schema";

export default function FounderDashboard() {
  const { data: properties = [] } = useQuery<Property[]>({
    queryKey: ["/api/properties"],
  });

  const { data: stats } = useQuery<{
    totalProperties: number;
    totalUsers: number;
    totalBacked: string;
    activeProposals: number;
  }>({
    queryKey: ["/api/stats"],
  });

  const totalBacked = parseFloat(stats?.totalBacked || "0");
  const totalProperties = stats?.totalProperties || properties.length || 0;
  const totalUsers = stats?.totalUsers || 0;

  const founderCutBps = 100;
  const founderCutPercent = founderCutBps / 100;
  const totalTreasuryOutflows = totalBacked * 0.7;
  const founderEarningsToDate = totalTreasuryOutflows * (founderCutPercent / 100);

  const vestingStartDate = new Date("2025-12-01");
  const vestingCliffDate = new Date(vestingStartDate.getTime() + 90 * 24 * 60 * 60 * 1000);
  const vestingEndDate = new Date(vestingStartDate.getTime() + 730 * 24 * 60 * 60 * 1000);
  const now = new Date();
  const vestingElapsed = Math.max(0, now.getTime() - vestingStartDate.getTime());
  const vestingTotal = vestingEndDate.getTime() - vestingStartDate.getTime();
  const vestingPercent = Math.min(100, Math.round((vestingElapsed / vestingTotal) * 100));
  const pastCliff = now >= vestingCliffDate;
  const claimablePercent = pastCliff ? vestingPercent : 0;

  const projections = [
    { tvl: 1000000, label: "$1M", founderRev: 7000 },
    { tvl: 5000000, label: "$5M", founderRev: 35000 },
    { tvl: 10000000, label: "$10M", founderRev: 70000 },
    { tvl: 50000000, label: "$50M", founderRev: 350000 },
    { tvl: 100000000, label: "$100M", founderRev: 700000 },
  ];

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <div className="mx-auto max-w-7xl px-4 py-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
            <div>
              <div className="flex items-center gap-3 mb-2">
                <Shield className="h-8 w-8 text-primary" />
                <h1 className="text-3xl font-semibold" data-testid="text-founder-title">
                  Founder Dashboard
                </h1>
              </div>
              <p className="text-muted-foreground">
                Build Our Community, LLC — Platform sustainability metrics
              </p>
            </div>
            <Link href="/demand">
              <Button variant="outline" data-testid="link-demand-dashboard">
                <BarChart3 className="h-4 w-4 mr-2" />
                Community Control Panel
              </Button>
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-8">
            <Card>
              <CardContent className="p-4 flex items-center gap-4">
                <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                  <DollarSign className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Founder Earnings</p>
                  <p className="text-xl font-semibold" data-testid="text-founder-earnings">
                    ${founderEarningsToDate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 flex items-center gap-4">
                <div className="h-10 w-10 rounded-full bg-chart-2/10 flex items-center justify-center">
                  <TrendingUp className="h-5 w-5 text-chart-2" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Platform TVL</p>
                  <p className="text-xl font-semibold" data-testid="text-platform-tvl">
                    ${totalBacked.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                  </p>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 flex items-center gap-4">
                <div className="h-10 w-10 rounded-full bg-chart-3/10 flex items-center justify-center">
                  <Building2 className="h-5 w-5 text-chart-3" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Properties</p>
                  <p className="text-xl font-semibold" data-testid="text-properties-count">
                    {totalProperties}
                  </p>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4 flex items-center gap-4">
                <div className="h-10 w-10 rounded-full bg-chart-4/10 flex items-center justify-center">
                  <Users className="h-5 w-5 text-chart-4" />
                </div>
                <div>
                  <p className="text-sm text-muted-foreground">Community Members</p>
                  <p className="text-xl font-semibold" data-testid="text-community-members">
                    {totalUsers}
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-3 space-y-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Activity className="h-5 w-5" />
                    Growth Metrics
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm text-muted-foreground">Properties Tokenized</span>
                      <span className="text-sm font-semibold">{totalProperties}</span>
                    </div>
                    <Progress value={Math.min((totalProperties / 100) * 100, 100)} className="h-2" />
                    <p className="text-xs text-muted-foreground">Target: 100 properties</p>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm text-muted-foreground">Community Members</span>
                      <span className="text-sm font-semibold">{totalUsers}</span>
                    </div>
                    <Progress value={Math.min((totalUsers / 1000) * 100, 100)} className="h-2" />
                    <p className="text-xs text-muted-foreground">Target: 1,000 members</p>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm text-muted-foreground">TVL Growth</span>
                      <span className="text-sm font-semibold">
                        ${totalBacked.toLocaleString()}
                      </span>
                    </div>
                    <Progress value={Math.min((totalBacked / 10000000) * 100, 100)} className="h-2" />
                    <p className="text-xs text-muted-foreground">Target: $10M TVL</p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Heart className="h-5 w-5" />
                    Alignment Model
                  </CardTitle>
                  <CardDescription>
                    Why 1% works for everyone
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <div className="flex items-start gap-2">
                    <Badge variant="outline" className="mt-0.5 shrink-0">1%</Badge>
                    <p className="text-muted-foreground">
                      Founder cut on treasury outflows. No upfront token allocation, no pre-mine.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <Badge variant="outline" className="mt-0.5 shrink-0">0%</Badge>
                    <p className="text-muted-foreground">
                      If a project does not go forward, the proposed design includes a way to request a refund, and the founder earns nothing. Educational. Proposed design, not live, not an offer.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <Badge variant="outline" className="mt-0.5 shrink-0">24mo</Badge>
                    <p className="text-muted-foreground">
                      Vesting schedule with 90-day cliff ensures long-term commitment.
                    </p>
                  </div>
                  <div className="flex items-start gap-2">
                    <Badge variant="outline" className="mt-0.5 shrink-0">DAO</Badge>
                    <p className="text-muted-foreground">
                      All treasury outflows are DAO-approved. Transparent and auditable via Chainlink.
                    </p>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Contact</CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground space-y-1">
                  <p className="font-medium text-foreground">Build Our Community, LLC</p>
                  <p>Daniel Emery, Founder</p>
                  <p>DEmery@buildourcommunity.co</p>
                  <p>Cherokee County, GA</p>
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
