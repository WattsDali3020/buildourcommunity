import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";

export default function About() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <section className="py-16 lg:py-20 bg-muted/30 border-b">
          <div className="mx-auto max-w-3xl px-4">
            <h1 className="text-4xl md:text-5xl font-semibold mb-6" data-testid="text-about-title">
              About Build Our Community
            </h1>
            <p className="text-lg text-muted-foreground leading-relaxed">
              I'm Daniel. I think a county should be able to see what it's short on, homes, shops or jobs, before anyone argues about a project. Build Our Community is my proposal for how that could work, and for how neighbors could have a say in what gets built near them.
            </p>
          </div>
        </section>

        <div className="mx-auto max-w-3xl px-4 py-12 space-y-10">
          <section data-testid="section-what-this-is">
            <h2 className="text-2xl font-semibold mb-3">What this is</h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              Right now this is a proposal on paper. It is a design I'm working out in the open and asking questions about. The pieces are:
            </p>
            <ol className="list-decimal pl-6 space-y-2 text-muted-foreground leading-relaxed mb-4">
              <li>A county view. You could pick any county in the US and see three demand bars: homes, shops and offices, and factories, warehouses and transport.</li>
              <li>A closer look. Zoom into census tracts in that county.</li>
              <li>A say. People who live nearby could weigh in on what they'd like to see built.</li>
              <li>A way to back it. Neighbors could help fund homes, storefronts and jobs near where they live.</li>
            </ol>
            <p className="text-muted-foreground leading-relaxed">
              Homes, storefronts and local shops, and jobs come first.
            </p>
          </section>

          <section data-testid="section-where-bars-come-from">
            <h2 className="text-2xl font-semibold mb-3">Where the bars come from</h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              In 1969, Jay Forrester of MIT published Urban Dynamics. His idea was that a city's housing, its businesses and its jobs are not three separate piles. They pull on each other. The bars are my adaptation of those loops, pointed at free public data from the Census Bureau (the American Community Survey, 2020 to 2024, and County Business Patterns, 2023).
            </p>
            <p className="text-muted-foreground leading-relaxed">
              They are not Forrester's equations run as he wrote them. The weights inside each bar are my choices, not his. Splitting business space into shops-and-offices versus factories-warehouses-transport is also mine; Forrester sorted businesses by age.
            </p>
          </section>

          <section data-testid="section-how-to-read">
            <h2 className="text-2xl font-semibold mb-3">How to read a bar</h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              A bar is a ranking, not an amount. Uses this county's own public data, compared with all US counties. Each bar shows how this county ranks against all US counties; it is not a count or dollar amount of demand.
            </p>
            <p className="text-muted-foreground leading-relaxed mb-4">
              Once you zoom into a census tract, the comparison changes. Comparison group: tracts in this county.
            </p>
            <p className="text-muted-foreground leading-relaxed mb-4">
              Where there isn't enough data, the bar says "Not scorable: not enough data." It does not guess and it does not borrow numbers from another county.
            </p>
            <p className="text-muted-foreground leading-relaxed">
              The homes bar has three parts, called Housing group A, Housing group B and Housing group C. Each one: Model housing group based on home costs and area-level resident measures (job types, unemployment and poverty rates). It describes the area as a whole, not any person, household or home.
            </p>
          </section>

          <section data-testid="section-cant-tell">
            <h2 className="text-2xl font-semibold mb-3">What the bars can't tell you</h2>
            <ul className="list-disc pl-6 space-y-2 text-muted-foreground leading-relaxed">
              <li>They use survey estimates, and small areas have large margins of error.</li>
              <li>Jobs data leaves out government, self-employed people and farms.</li>
              <li>Some useful things, like local commercial tax rates, are not free nationwide, so they are left out.</li>
              <li>They say nothing about floodplains, sewer lines, a plant about to close, or what your neighbors already know.</li>
              <li>They are not an appraisal, a valuation, a score for any project, or advice.</li>
              <li>Forrester built a stylized 1969 model of a city. It is a way of asking questions, not a forecast.</li>
            </ul>
          </section>

          <section data-testid="section-strongest-objection">
            <h2 className="text-2xl font-semibold mb-3">The strongest objection</h2>
            <p className="text-muted-foreground leading-relaxed">
              A ranking against other counties is not a measure of need, and a 1969 model with my own weights on top borrows more authority than it has earned. I haven't seen a test of these county bars against later building or permits. So treat the bars as a question to bring to a table, not an answer that ends the discussion.
            </p>
          </section>

          <section data-testid="section-say-could-work">
            <h2 className="text-2xl font-semibold mb-3">How a say could work (proposed)</h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              In the proposed design, votes would carry different weight: 1.5 for verified county residents, 1.0 for other people in the same state, and 0.75 for other people in the US. That is a proposal, not something the site does today.
            </p>
            <p className="text-sm font-medium" data-testid="text-disclaimer">
              Educational. Proposed design, not live, not an offer.
            </p>
          </section>

          <section data-testid="section-where-started">
            <h2 className="text-2xl font-semibold mb-3">Where it started</h2>
            <p className="text-muted-foreground leading-relaxed">
              The idea began in Cherokee County, Georgia. The plan is for any county in the US.
            </p>
          </section>

          <section data-testid="section-questions">
            <h2 className="text-2xl font-semibold mb-3">Questions</h2>
            <p className="text-muted-foreground leading-relaxed">Read the FAQ for short answers.</p>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
