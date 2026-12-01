export type RevitaScoreComingSoonResponse = {
  status: "coming_soon";
  message: "Score coming soon";
};

/** Public RevitaScore payload: no placeholder score or projectedAnnualROI. */
export function getRevitaScorePublicResponse(): RevitaScoreComingSoonResponse {
  return {
    status: "coming_soon",
    message: "Score coming soon",
  };
}
