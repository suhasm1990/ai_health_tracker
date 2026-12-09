import { describe, expect, it } from "vitest";
import { parseGoalRequest } from "../goals/parse";

const TODAY = "2026-12-09";

describe("parseGoalRequest", () => {
  it("reads a race plan with a date and goal time", () => {
    const r = parseGoalRequest("Train me for a half marathon on April 12, 2027 with a goal time of 1:55:00", TODAY, "km");
    expect(r).toMatchObject({ tool: "create_training_plan", args: { distance: "half", raceDate: "2027-04-12", goalTime: "1:55:00" } });
  });

  it("asks for the date when a race has none", () => {
    expect(parseGoalRequest("train me for a marathon", TODAY, "km")).toHaveProperty("ask");
  });

  it("rolls a date without a year to the next occurrence", () => {
    const r = parseGoalRequest("train me for a 10k on March 3", TODAY, "km");
    expect(r).toMatchObject({ args: { raceDate: "2027-03-03", distance: "10k" } });
  });

  it("reads a monthly step total", () => {
    const r = parseGoalRequest("Create a January goal of 300k steps", TODAY, "km");
    expect(r).toMatchObject({ tool: "create_activity_goal", args: { metric: "steps", target: 300000, startDate: "2027-01-01", endDate: "2027-01-31" } });
  });

  it("reads running distance in miles", () => {
    const r = parseGoalRequest("I want to run 50 miles this month", TODAY, "km");
    expect(r).toMatchObject({ tool: "create_activity_goal", args: { metric: "run_distance", target: 50, unit: "mi" } });
  });

  it("ignores questions that aren't requests", () => {
    expect(parseGoalRequest("how am I tracking on my goals?", TODAY, "km")).toBeNull();
  });
});
