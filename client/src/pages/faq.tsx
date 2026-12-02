import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const faqItems = [
  { question: "Who built the model?", answer: "I did, Daniel. It is my adaptation of Jay Forrester's 1969 book, Urban Dynamics (MIT Press). Forrester did not make these bars and has not reviewed them. The weights inside each bar, and the split between shops-and-offices and factories-warehouses-transport, are my choices." },
  { question: "What do the bars mean?", answer: "There are three: homes, shops and offices, and factories, warehouses and transport. A bar is a ranking, not an amount. Uses this county's own public data, compared with all US counties. Each bar shows how this county ranks against all US counties; it is not a count or dollar amount of demand. A bar in the middle means a typical US county on that reading. A high bar does not mean a particular lot should be built on, and a low bar does not mean nothing is needed.\nWhen you zoom into a census tract, the comparison group is tracts in this county.\nIf there is not enough data, the bar says \"Not scorable: not enough data.\"" },
  { question: "Why county data?", answer: "County is where free public data lines up best across the whole country, so the same method can be run anywhere. Tracts come second, inside a county. It also keeps the comparison honest: each county uses its own data, and nobody's gap is filled with another county's numbers. The data are the American Community Survey (2020 to 2024) and County Business Patterns (2023), both from the US Census Bureau. County figures are survey estimates with margins of error, and small areas have large ones." },
  { question: "What is Housing group A, B and C?", answer: "They are the three parts of the homes bar. Model housing group based on home costs and area-level resident measures (job types, unemployment and poverty rates). It describes the area as a whole, not any person, household or home.\nThe labels are plain on purpose. They are groupings in a model, not labels for people." },
  { question: "What could be wrong with this?", answer: "Plenty. A ranking against other counties is not a measure of need, and a 1969 model with my own weights borrows more authority than it has earned. I haven't seen a test of these county bars against later building or permits. The bars also say nothing about floodplains, sewer lines or a plant about to close. Treat them as a question to bring to a table, not an answer that ends the discussion." },
  { question: "Is this only for Cherokee County, Georgia?", answer: "No. The idea started there, and the plan is for any county in the US." },
  { question: "Where do homes, shops and jobs fit in?", answer: "They come first. The bars are about homes, storefronts and local shops, and factories, warehouses and the jobs that come with them." },
];

export default function FAQ() {
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main className="flex-1">
        <div className="bg-muted/30 py-16">
          <div className="mx-auto max-w-4xl px-4 text-center">
            <h1 className="text-4xl font-bold mb-4" data-testid="faq-title">
              Questions and answers
            </h1>
            <p className="text-sm font-medium" data-testid="text-disclaimer">
              Educational. Proposed design, not live, not an offer.
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-4xl px-4 py-12">
          <Accordion type="single" collapsible className="w-full">
            {faqItems.map((item, idx) => (
              <AccordionItem key={idx} value={`faq-${idx}`} data-testid={`faq-item-${idx}`}>
                <AccordionTrigger className="text-left">{item.question}</AccordionTrigger>
                <AccordionContent className="text-muted-foreground whitespace-pre-line">
                  {item.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </main>
      <Footer />
    </div>
  );
}
