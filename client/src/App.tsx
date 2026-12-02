import { Switch, Route, Redirect, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/components/ThemeProvider";
import { WalletProvider } from "@/components/WalletProvider";
import { BetaBanner } from "@/components/BetaBanner";
import Properties from "@/pages/properties";
import PropertyDetail from "@/pages/property-detail";
import Governance from "@/pages/governance";
import Community from "@/pages/community";
import Participate from "@/pages/participate";
import Invest from "@/pages/invest";
import Learn from "@/pages/learn";
import Dashboard from "@/pages/dashboard";
import About from "@/pages/about";
import Submit from "@/pages/submit";
import Tokenize from "@/pages/tokenize";
import Nominate from "@/pages/nominate";
import OwnerResponse from "@/pages/owner-response";
import AdminPanel from "@/pages/admin";
import FAQ from "@/pages/faq";
import AIInsights from "@/pages/ai-insights";
import BusinessLayer from "@/pages/business-layer";
import Grants from "@/pages/grants";
import DemandDashboard from "@/pages/demand-dashboard";
import FounderDashboard from "@/pages/founder-dashboard";
import Treasury from "@/pages/treasury";
import Transfers from "@/pages/transfers";
import Terms from "@/pages/terms";
import Privacy from "@/pages/privacy";
import RiskDisclosure from "@/pages/risk-disclosure";
import Professionals from "@/pages/professionals";
import ProfessionalApply from "@/pages/professional-apply";
import ProfessionalDashboard from "@/pages/professional-dashboard";
import RevitaScore from "@/pages/revitascore";
import CountyMapPage from "@/pages/county-map";
import Litepaper from "@/pages/litepaper";
import CherokeeCommandPage from "@/pages/cherokee-command";
import NotFound from "@/pages/not-found";

function Router() {
  return (
    <Switch>
      <Route path="/" component={CountyMapPage} />
      <Route path="/explore" component={Properties} />
      <Route path="/properties" component={Properties} />
      <Route path="/properties/:id" component={PropertyDetail} />
      <Route path="/governance" component={Governance} />
      <Route path="/community" component={Community} />
      <Route path="/participate" component={Participate} />
      <Route path="/invest" component={Invest} />
      <Route path="/nominate" component={Nominate} />
      <Route path="/learn" component={Learn} />
      <Route path="/dashboard" component={Dashboard} />
      <Route path="/about" component={About} />
      <Route path="/submit" component={Submit} />
      <Route path="/tokenize" component={Tokenize} />
      <Route path="/owner-response/:token" component={OwnerResponse} />
      <Route path="/admin" component={AdminPanel} />
      <Route path="/faq" component={FAQ} />
      <Route path="/ai-insights" component={AIInsights} />
      <Route path="/business" component={BusinessLayer} />
      <Route path="/grants" component={Grants} />
      <Route path="/demand" component={DemandDashboard} />
      <Route path="/command" component={CherokeeCommandPage} />
      <Route path="/founder" component={FounderDashboard} />
      <Route path="/treasury" component={Treasury} />
      <Route path="/transfers" component={Transfers} />
      <Route path="/terms" component={Terms} />
      <Route path="/privacy" component={Privacy} />
      <Route path="/risk-disclosure" component={RiskDisclosure} />
      <Route path="/professionals" component={Professionals} />
      <Route path="/professionals/apply" component={ProfessionalApply} />
      <Route path="/dashboard/professional" component={ProfessionalDashboard} />
      <Route path="/revitascore" component={RevitaScore} />
      <Route path="/map" component={CountyMapPage} />

      <Route path="/wishlist"><Redirect to="/community#wishlist" /></Route>
      <Route path="/impact"><Redirect to="/community#gdp-simulator" /></Route>
      <Route path="/services"><Redirect to="/participate#directories" /></Route>
      <Route path="/league"><Redirect to="/participate#revitaleague" /></Route>
      <Route path="/litepaper" component={Litepaper} />
      <Route path="/how-it-works"><Redirect to="/learn#process-guide" /></Route>

      <Route component={NotFound} />
    </Switch>
  );
}

// The site-wide Beta/waitlist banner is not shown on the educational county map (Auditor R2-1, hub pick Dec 1, 2026),
// at /map and at / (which renders the same map page on this branch; Hub 11:50 AM ET Dec 2, 2026).
export const BANNER_HIDDEN_PATHS = ["/map", "/"];
export function bannerHiddenFor(path: string): boolean {
  const p = path.split(/[?#]/)[0].replace(/\/+$/, "") || "/";
  return BANNER_HIDDEN_PATHS.some((h) => p === h || p.startsWith(h + "/"));
}
function SiteBanner() {
  const [loc] = useLocation();
  return bannerHiddenFor(loc) ? null : <BetaBanner />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <WalletProvider>
          <TooltipProvider>
            <SiteBanner />
            <Toaster />
            <Router />
          </TooltipProvider>
        </WalletProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
