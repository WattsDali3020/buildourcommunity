import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Link } from "wouter";
import { ArrowRight, Home as HomeIcon, Store, Factory } from "lucide-react";

const cards = [
  {
    icon: HomeIcon,
    title: "Homes",
    body: "Housing for the people who live here: houses, apartments, a street that needs filling in.",
    testId: "card-homes",
  },
  {
    icon: Store,
    title: "Storefronts and local shops",
    body: "A business on Main Street, a corner store, a place where neighbors spend time and money close to home.",
    testId: "card-storefronts",
  },
  {
    icon: Factory,
    title: "Jobs and industrial sites",
    body: "Workplaces: factories, warehouses, transport and the land they sit on, so people can work near where they live.",
    testId: "card-jobs",
  },
];

export default function Home() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <section className="py-16 lg:py-24 border-b">
          <div className="mx-auto max-w-4xl px-4 text-center">
            <h1 className="font-serif text-4xl sm:text-5xl lg:text-6xl tracking-tight mb-6" data-testid="text-hero-title">
              What could your county use first: homes, shops, or jobs?
            </h1>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto" data-testid="text-hero-subtitle">
              Build Our Community is a proposed way for people to see what their county is short on, and to have a say in what gets built nearby.
            </p>
          </div>
        </section>

        <section className="py-12 lg:py-16 border-b">
          <div className="mx-auto max-w-5xl px-4 grid grid-cols-1 md:grid-cols-3 gap-6">
            {cards.map((card) => (
              <Card key={card.title} data-testid={card.testId}>
                <CardContent className="p-6">
                  <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center mb-4">
                    <card.icon className="h-6 w-6 text-primary" />
                  </div>
                  <h2 className="font-semibold text-lg mb-2">{card.title}</h2>
                  <p className="text-sm text-muted-foreground">{card.body}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        <section className="py-12 lg:py-16 border-b">
          <div className="mx-auto max-w-3xl px-4">
            <h2 className="font-serif text-3xl mb-4 tracking-tight">See your county first</h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              I'm building this around one question: before anyone argues about a project, what does the county look like it is short on? The idea is to pick any county in the US and see three demand bars, one for homes, one for shops and offices, and one for factories, warehouses and transport. Then you could zoom into census tracts in that county.
            </p>
            <p className="text-muted-foreground leading-relaxed mb-4">
              A bar is a ranking, not an amount. Uses this county's own public data, compared with all US counties. Each bar shows how this county ranks against all US counties; it is not a count or dollar amount of demand.
            </p>
            <p className="text-muted-foreground leading-relaxed mb-4">
              The bars come from a model I adapted from Jay Forrester's 1969 book, Urban Dynamics, and free public data from the Census Bureau. They are a question to bring to a table, not an answer.
            </p>
            <Link href="/about" className="text-primary hover:underline" data-testid="link-how-bars-work">
              How the bars work<ArrowRight className="ml-1 inline h-4 w-4" />
            </Link>
          </div>
        </section>

        <section className="py-12 lg:py-16 border-b">
          <div className="mx-auto max-w-3xl px-4">
            <h2 className="font-serif text-3xl mb-4 tracking-tight">Help fund and back what gets built nearby</h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              The idea is that people who live in a county could help fund and back homes, storefronts and jobs near them, and have a say in what gets built. What that would look like is still a design on paper.
            </p>
            <p className="text-sm font-medium" data-testid="text-disclaimer">
              Educational. Proposed design, not live, not an offer.
            </p>
          </div>
        </section>

        <section className="py-12 lg:py-16 border-b">
          <div className="mx-auto max-w-3xl px-4">
            <h2 className="font-serif text-3xl mb-4 tracking-tight">Started in Cherokee County, Georgia. Meant for everywhere.</h2>
            <p className="text-muted-foreground leading-relaxed">
              The idea began in Cherokee County, Georgia. The plan is for any county in the US to work the same way.
            </p>
          </div>
        </section>

        <section className="py-12 lg:py-16">
          <div className="mx-auto max-w-3xl px-4 text-center">
            <h2 className="font-serif text-3xl mb-4 tracking-tight">Questions?</h2>
            <p className="text-muted-foreground mb-6">Common questions are answered on the FAQ page.</p>
            <Button asChild variant="outline" data-testid="button-read-faq">
              <Link href="/faq">Read the FAQ<ArrowRight className="ml-2 h-4 w-4" /></Link>
            </Button>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
