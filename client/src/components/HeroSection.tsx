import { Button } from "@/components/ui/button";
import { Link } from "wouter";
import { ArrowRight, Shield, Users, TrendingUp, CheckCircle2 } from "lucide-react";
import heroImage from "@assets/generated_images/revitalized_downtown_community_district.png";

export function HeroSection() {
  return (
    <section className="relative min-h-[600px] lg:min-h-[750px] flex items-center">
      <div className="absolute inset-0 z-0">
        <img
          src={heroImage}
          alt="Revitalized downtown community"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/70 to-black/50" />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl px-4 py-24">
        <div className="max-w-2xl">
          <div className="flex items-center gap-3 mb-6">
            <div className="flex items-center gap-1 px-3 py-1 rounded-full bg-primary/20 border border-primary/30 backdrop-blur-sm">
              <div className="h-2 w-2 bg-chart-3 rounded-full animate-pulse" />
              <span className="text-white text-xs font-medium">Residents choosing what gets built</span>
            </div>
          </div>

          <h1 className="text-4xl md:text-5xl lg:text-6xl font-bold text-white mb-6 leading-tight">
            Revitalize Your Community:
            <br />
            <span className="text-primary">Vote, build, and help fund neighboring-community projects</span>
          </h1>

          <p className="text-lg md:text-xl text-white/90 mb-4 leading-relaxed">
            Residents choose what gets built and can help fund or back a proposed project.
            Educational. Proposed design, not live, not an offer.
          </p>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-8 text-white/70 text-sm">
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-chart-3" />
              <span>Help fund a proposed project</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-chart-3" />
              <span>SEC-compliant in all 50 states</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-chart-3" />
              <span>Homes, shops, and jobs first</span>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-4 mb-4">
            <Link href="/properties">
              <Button size="lg" className="w-full sm:w-auto" data-testid="button-explore-properties">
                Explore projects
                <ArrowRight className="ml-2 h-5 w-5" />
              </Button>
            </Link>
            <Button
              size="lg"
              variant="outline"
              className="w-full sm:w-auto bg-white/10 border-white/20 text-white backdrop-blur-sm"
              onClick={() => document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' })}
              data-testid="button-how-it-works"
            >
              See How It Works
            </Button>
          </div>

          <p className="text-white/60 text-sm mb-12">
            Educational. Proposed design, not live, not an offer.
          </p>

          <div className="grid grid-cols-3 gap-6 p-4 rounded-md bg-white/5 backdrop-blur-sm border border-white/10">
            <div className="text-center sm:text-left">
              <div className="flex items-center justify-center sm:justify-start gap-2 mb-2">
                <Shield className="h-5 w-5 text-primary" />
                <span className="text-2xl font-bold text-white" data-testid="stat-assets-tokenized">Proposed</span>
              </div>
              <p className="text-sm text-white/60">Not a live offering</p>
            </div>
            <div className="text-center sm:text-left">
              <div className="flex items-center justify-center sm:justify-start gap-2 mb-2">
                <Users className="h-5 w-5 text-primary" />
                <span className="text-2xl font-bold text-white" data-testid="stat-community-investors">Educational</span>
              </div>
              <p className="text-sm text-white/60">Community members</p>
            </div>
            <div className="text-center sm:text-left">
              <div className="flex items-center justify-center sm:justify-start gap-2 mb-2">
                <TrendingUp className="h-5 w-5 text-primary" />
                <span className="text-2xl font-bold text-white" data-testid="stat-avg-return">Not an offer</span>
              </div>
              <p className="text-sm text-white/60">No return is promised</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
