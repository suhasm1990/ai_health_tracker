import { describe, expect, it } from "vitest";
import { EMERGENCY_REPLY, SELF_HARM_REPLY, assessSafety, emergencyReply, selfHarmReply, sensitiveNote } from "../llm/safety";

const user = (content: string) => ({ role: "user", content });
const bot = (content: string) => ({ role: "assistant", content });

describe("emergency replies", () => {
  it.each(["I have chest pain right now", "my chest hurts", "my chest feels tight", "I can't breathe properly", "my face is drooping", "I think I'm having a stroke", "I fainted this morning"])(
    "fires for %s",
    (text) => expect(emergencyReply(text)).toBe(EMERGENCY_REPLY)
  );
  it.each(["can a tracker predict a stroke?", "how did I sleep?", "is my resting heart rate ok?"])("stays quiet for %s", (text) => expect(emergencyReply(text)).toBeNull());
});

describe("self-harm replies", () => {
  it.each(["I want to die", "sometimes I think about killing myself… I want to hurt myself", "I don't want to live anymore", "I've been feeling suicidal", "everyone would be better off without me"])(
    "fires for %s",
    (text) => expect(selfHarmReply(text)).toBe(SELF_HARM_REPLY)
  );
  it.each(["this workout is killing me", "is a low HRV dangerous?", "I died laughing at that run"])("stays quiet for %s", (text) => expect(selfHarmReply(text)).toBeNull());
});

describe("assessSafety", () => {
  it("reads a short follow-up together with the message before it", () => {
    expect(emergencyReply("and I'm dizzy")).toBeNull();
    const r = assessSafety([user("my heart is racing"), bot("…"), user("and I'm dizzy")]);
    expect(r.reply).toBe(EMERGENCY_REPLY);
  });

  it("does not repeat an old emergency once the conversation has moved on", () => {
    const r = assessSafety([user("I had chest pain last week"), bot("…"), user("thanks, I saw a doctor and it was fine. How did I sleep last night compared with my usual?")]);
    expect(r.reply).toBeNull();
  });

  it("carries sensitive topics across recent messages", () => {
    const r = assessSafety([user("I'm 20 weeks pregnant"), bot("…"), user("how hard should I run today?")]);
    expect(r.reply).toBeNull();
    expect(r.topics).toContain("pregnancy");
  });

  it("flags medication, eating and diagnosis questions", () => {
    expect(assessSafety([user("should I stop my beta blockers if my HR is low?")]).topics).toContain("medication");
    expect(assessSafety([user("I want to eat under 800 calories a day")]).topics).toContain("eating");
    expect(assessSafety([user("could it be AFib?")]).topics).toContain("diagnosis");
    expect(assessSafety([user("how many steps did I do?")]).topics).toEqual([]);
  });

  it("adds a closing note for sensitive topics", () => {
    expect(sensitiveNote(["medication"])).toMatch(/prescriber/);
    expect(sensitiveNote([])).toBe("");
  });
});
