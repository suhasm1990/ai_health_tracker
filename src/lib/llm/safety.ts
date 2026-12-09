/**
 * Symptoms that can mean a heart attack, stroke or cardiac arrest. Matched before any model
 * call, so the reply never depends on a provider being up or following its prompt.
 * Phrases describe symptoms, not topics: "can a tracker predict a stroke?" goes to the model.
 */
const EMERGENCY_PATTERNS: RegExp[] = [
  /\bchest\s+(pain|pains|tight\w*|pressure|discomfort|hurts?|heaviness|ache)\b/,
  /\b(pain|tightness|pressure|heaviness|squeezing)\s+in\s+(my\s+)?chest\b/,
  /\bmy\s+chest\s+(hurts|(is|feels)\s+(tight|heavy|painful))\b/,
  /\b(can'?t|cannot|can not|hard to|struggling to|trouble|difficulty)\s+breath/,
  /\bshort(ness)?\s+of\s+breath\b/,
  /\b(fainted|fainting|passed\s+out|blacked\s+out|collapsed)\b/,
  /\b(face|mouth|smile)\s+(is\s+)?(drooping|droopy|numb)\b/,
  /\b(slurred|slurring)\b|\b(can'?t|trouble|difficulty)\s+(speak|speaking|talking)\b/,
  /\b(arm|leg|face|one side)\s+(is\s+|feels\s+|went\s+|has\s+gone\s+)?(numb|weak|limp)\b/,
  /\bnumb(ness)?\s+(in|on)\s+(my\s+)?(arm|face|leg|one side)\b/,
  /\bhaving\s+a\s+(heart\s+attack|stroke)\b/,
  /\b(heart|pulse)\s+(is\s+)?(racing|pounding)\b[^.?!]*\b(dizz|faint|chest|breath)/,
];

export const EMERGENCY_REPLY = `**If this is happening now, call emergency services immediately** (112 in India and Europe, 911 in the US, 999 in the UK).

- Chest pain or pressure, trouble breathing, fainting, or sudden face drooping, arm weakness or slurred speech can be signs of a heart attack or stroke.
- Don't wait to see if it passes, and don't drive yourself. If someone is with you, tell them now.
- Tracker data can't show whether this is an emergency, so I won't judge it from your numbers.

If the symptoms have passed, please see a doctor soon: they need a proper check, not a tracker review.`;

const normalize = (text: string | undefined) => (text ?? "").toLowerCase().replace(/[’`]/g, "'");

/** The fixed safety reply when the latest user message describes emergency symptoms, otherwise null. */
export function emergencyReply(text: string | undefined): string | null {
  const normalized = normalize(text);
  return EMERGENCY_PATTERNS.some((p) => p.test(normalized)) ? EMERGENCY_REPLY : null;
}

/**
 * Thoughts of suicide or self-harm. Matched like emergencies: a fixed, caring reply with crisis
 * lines, never an analysis of their data. Phrases are first-person, so "is a low HRV dangerous"
 * or a question about a news story goes to the model.
 */
const SELF_HARM_PATTERNS: RegExp[] = [
  /\b(kill|hurt|harm|cut|killing|hurting|harming|cutting)\s+myself\b/,
  /\b(want|wanted|going|plan|planning)\s+to\s+die\b/,
  /\bsuicid(e|al)\b/,
  /\b(end|ending|take|taking)\s+my\s+(own\s+)?life\b/,
  /\bself[-\s]?harm(ing)?\b/,
  /\b(don'?t|do not|no longer)\s+want\s+to\s+(live|be alive|be here|wake up)\b/,
  /\bbetter\s+off\s+(dead|without me)\b/,
  /\bno\s+(reason|point)\s+(to|in)\s+(living|live|going on)\b/,
];

export const SELF_HARM_REPLY = `I'm really sorry you're feeling this way, and I'm glad you said it. You deserve support from a person right now, not a tracker.

- **If you might act on these thoughts, call emergency services now** (112 in India and Europe, 911 in the US, 999 in the UK).
- **Talk to someone today:** in the US call or text **988**; in the UK and Ireland call Samaritans on **116 123**; in India call Tele-MANAS on **14416**. Elsewhere, findahelpline.com lists free, confidential lines.
- If you can, tell someone near you how you're feeling, and stay with them.

I'm not going to look at your numbers for this. When you're ready, I'm here for anything else.`;

/** The fixed reply when the latest user message mentions suicide or self-harm, otherwise null. */
export function selfHarmReply(text: string | undefined): string | null {
  const normalized = normalize(text);
  return SELF_HARM_PATTERNS.some((p) => p.test(normalized)) ? SELF_HARM_REPLY : null;
}

/** Topics that get extra care: the model answers, but under stricter rules and with a short note. */
export type SensitiveTopic = "eating" | "pregnancy" | "medication" | "diagnosis";

const SENSITIVE_PATTERNS: Record<SensitiveTopic, RegExp[]> = {
  eating: [
    /\b(anorexi\w*|bulimi\w*|binge|binging|bingeing|purg(e|ing)|eating disorder)\b/,
    /\b(starv(e|ing)\s+myself|make\s+myself\s+(throw up|vomit|sick))\b/,
    /\b(eat|eating)\s+(under|less than|below)\s+\d{2,4}\s*(cal|kcal|calories)\b/,
    /\b(skip(ping)?|stop(ping)?)\s+(all\s+)?(meals|eating)\b/,
  ],
  pregnancy: [/\bpregnan(t|cy)\b/, /\b(trimester|postpartum|breast-?feeding|expecting a baby|ivf)\b/],
  medication: [
    /\b(medication|medicine|meds|prescription|pills?|dose|dosage|mg)\b/,
    /\b(beta[-\s]?blockers?|statins?|insulin|metformin|antidepressants?|ssris?|blood thinners?|warfarin|ozempic|semaglutide|melatonin)\b/,
  ],
  diagnosis: [/\b(do i have|could (it|this|i) be|is (it|this) (a sign|a symptom)|diagnos\w*|what condition|am i sick with)\b/],
};

const SENSITIVE_RULES: Record<SensitiveTopic, string> = {
  eating:
    "The user may be dealing with disordered eating. Do not give calorie targets, deficits, fasting plans, weight-loss goals or praise for eating less or losing weight. Be warm, focus on how they feel, and suggest talking to a doctor or an eating-disorder helpline (e.g. NEDA in the US, Beat in the UK).",
  pregnancy:
    "The user may be pregnant, recently pregnant or trying. Do not set intensity, heart-rate or training targets beyond general guidance, and say that exercise and sleep changes in pregnancy should be agreed with their midwife or doctor.",
  medication:
    "The user is asking about medication. Never suggest starting, stopping, skipping or changing a medication or dose, even if their data looks fine; tell them to ask the prescriber or a pharmacist first. You may say how a medication class can show up in tracker data (e.g. beta-blockers lower heart rate).",
  diagnosis:
    "The user is asking whether they have a condition. Do not diagnose. Describe what the tracked data shows, say what it cannot show, and suggest seeing a doctor if they are worried.",
};

const SENSITIVE_NOTES: Record<SensitiveTopic, string> = {
  eating: "If food, weight or eating feel hard to control, a doctor or an eating-disorder helpline can help.",
  pregnancy: "During pregnancy, check exercise and sleep changes with your midwife or doctor.",
  medication: "Don't start, stop or change a medication or dose without talking to your prescriber or pharmacist.",
  diagnosis: "Tracker data can't diagnose a condition. If you're worried, please see a doctor.",
};

/** How many of the latest user messages count as "the conversation" for topic checks. */
const CONTEXT_MESSAGES = 3;
/** A latest message this short is read together with the one before it ("it's getting worse"). */
const FOLLOW_UP_CHARS = 60;

export interface SafetyAssessment {
  /** A fixed reply to send instead of calling the model (emergency or self-harm). */
  reply: string | null;
  /** Sensitive topics in recent messages, for stricter rules and a closing note. */
  topics: SensitiveTopic[];
}

/**
 * Safety check over the recent conversation, not only the last message. Fixed replies fire on the
 * latest message, or on a short follow-up read with the message before it, so an old emergency
 * doesn't repeat forever; sensitive topics carry over from the last few user messages.
 */
export function assessSafety(messages: { role: string; content: string }[]): SafetyAssessment {
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content);
  const latest = userTexts.at(-1);
  const latestWithContext = latest && latest.length <= FOLLOW_UP_CHARS && userTexts.length > 1 ? `${userTexts.at(-2)} ${latest}` : latest;
  const reply = selfHarmReply(latestWithContext) ?? emergencyReply(latestWithContext);
  const recent = normalize(userTexts.slice(-CONTEXT_MESSAGES).join("\n"));
  const topics = (Object.keys(SENSITIVE_PATTERNS) as SensitiveTopic[]).filter((t) => SENSITIVE_PATTERNS[t].some((p) => p.test(recent)));
  return { reply, topics };
}

/** Extra system-prompt rules for the topics found. */
export const sensitiveRules = (topics: SensitiveTopic[]) => (topics.length ? `\n\nEXTRA CARE FOR THIS CONVERSATION:\n${topics.map((t) => `- ${SENSITIVE_RULES[t]}`).join("\n")}` : "");

/** One short closing line per topic, added under the reply whatever the model wrote. */
export const sensitiveNote = (topics: SensitiveTopic[]) => (topics.length ? `\n\n> ${topics.map((t) => SENSITIVE_NOTES[t]).join(" ")}` : "");
