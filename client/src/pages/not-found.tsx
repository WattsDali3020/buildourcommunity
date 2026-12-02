import { Card, CardContent } from "@/components/ui/card";
import { Link } from "wouter";

export default function NotFound() {
  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <h1 className="text-2xl font-semibold mb-4" data-testid="text-not-found">
            We couldn't find that page.
          </h1>
          <Link href="/" className="text-primary hover:underline" data-testid="link-not-found-home">
            Go to the home page
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
